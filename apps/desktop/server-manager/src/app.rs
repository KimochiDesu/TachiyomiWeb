//! The manager's window, tray icon and the page's requests.

use std::net::IpAddr;
use std::path::Path;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use shared::win;
use tao::dpi::LogicalSize;
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Window, WindowBuilder};
use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder};

use crate::accounts;
use crate::config::{Config, Paths};
use crate::server::{Output, Server, Status};

const PAGE: &str = include_str!("ui.html");

enum UserEvent {
    /// A request from the page (JSON).
    Ipc(String),
    Server(Output),
    /// Script to run in the page (a reply from work done on another thread).
    Js(String),
    /// Something that changes what the page shows finished on another thread.
    Refresh,
    Show,
    Quit,
    Tray(TrayIconEvent),
    Menu(MenuEvent),
}

struct Tray {
    _icon: TrayIcon,
    open: MenuItem,
    browser: MenuItem,
    toggle: MenuItem,
    quit: MenuItem,
}

struct App {
    config: Config,
    paths: Paths,
    server: Server,
    window: Window,
    webview: WebView,
    tray: Option<Tray>,
    proxy: EventLoopProxy<UserEvent>,
    /// Log lines not yet sent to the page.
    pending_log: Vec<String>,
    page_ready: bool,
    awake: bool,
    firewall: Option<bool>,
}

pub fn main() {
    let background = std::env::args().any(|a| a == "--background");
    let Some(_lock) = win::single_instance(shared::MANAGER_MUTEX) else {
        // already running: show that one
        win::signal_event(shared::SHOW_EVENT);
        return;
    };

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    {
        let p = proxy.clone();
        win::watch_events(vec![win::create_event(shared::SHOW_EVENT), win::create_event(shared::QUIT_EVENT)], move |i| {
            let _ = p.send_event(if i == 0 { UserEvent::Show } else { UserEvent::Quit });
        });
        let p = proxy.clone();
        TrayIconEvent::set_event_handler(Some(move |e| {
            let _ = p.send_event(UserEvent::Tray(e));
        }));
        let p = std::sync::Mutex::new(proxy.clone());
        MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |e| {
            if let Ok(p) = p.lock() {
                let _ = p.send_event(UserEvent::Menu(e));
            }
        })));
    }

    let window = WindowBuilder::new()
        .with_title(shared::SERVER_APP_NAME)
        .with_inner_size(LogicalSize::new(1040.0, 720.0))
        .with_min_inner_size(LogicalSize::new(760.0, 560.0))
        .with_window_icon(window_icon())
        .with_visible(false)
        .build(&event_loop)
        .expect("window");

    let mut context = WebContext::new(Some(shared::server_home().join("WebView2")));
    let page = PAGE.replace("/*CSS*/", shared::CSS).replace("{{ICON}}", &shared::icon_data_url());
    let p = proxy.clone();
    let webview = WebViewBuilder::new_with_web_context(&mut context)
        .with_html(page)
        .with_background_color((0x1b, 0x1b, 0x1f, 0xff))
        .with_devtools(cfg!(debug_assertions))
        .with_ipc_handler(move |req| {
            let _ = p.send_event(UserEvent::Ipc(req.body().clone()));
        })
        // links in the page open in the normal browser
        .with_navigation_handler(|url| {
            if url.starts_with("http://") || url.starts_with("https://") {
                win::shell_open(&url);
                return false;
            }
            true
        })
        .with_new_window_req_handler(|url, _| {
            if url.starts_with("http://") || url.starts_with("https://") {
                win::shell_open(&url);
            }
            NewWindowResponse::Deny
        })
        .build(&window);
    let webview = match webview {
        Ok(w) => w,
        Err(e) => {
            if win::ask_yes_no(
                shared::SERVER_APP_NAME,
                &format!("TachiyomiWeb Server needs the Microsoft Edge WebView2 Runtime, which is missing or broken on this PC ({e}).\n\nOpen the download page?"),
            ) {
                win::shell_open("https://developer.microsoft.com/microsoft-edge/webview2/");
            }
            return;
        }
    };

    let config = Config::load();
    let mut app = App {
        config,
        paths: Paths::find(),
        server: Server::new(),
        window,
        webview,
        tray: None,
        proxy: proxy.clone(),
        pending_log: Vec::new(),
        page_ready: false,
        awake: false,
        firewall: None,
    };
    app.check_firewall();
    if !background {
        app.show();
    }
    let has_accounts = !accounts::list(&app.paths).is_empty();
    if background || (app.config.start_on_open && has_accounts) {
        app.start_server();
    }

    let mut next_tick = Instant::now();
    event_loop.run(move |event, _, flow| {
        let _ = &context; // the WebView2 profile lives as long as the window
        match event {
            Event::NewEvents(StartCause::Init) => app.make_tray(),
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                if app.config.close_to_tray && app.tray.is_some() {
                    app.window.set_visible(false);
                } else {
                    app.quit(flow);
                    return;
                }
            }
            Event::UserEvent(e) => match e {
                UserEvent::Ipc(body) => app.ipc(&body, flow),
                UserEvent::Server(out) => {
                    if let Output::Line { line, .. } = &out {
                        app.pending_log.push(line.clone());
                    }
                    if app.server.handle(out) {
                        app.changed();
                    }
                }
                UserEvent::Js(js) => app.js(&js),
                UserEvent::Refresh => {
                    app.check_firewall();
                    app.send_state();
                }
                UserEvent::Show => app.show(),
                UserEvent::Quit => {
                    app.quit(flow);
                    return;
                }
                UserEvent::Tray(TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) => app.show(),
                UserEvent::Tray(_) => {}
                UserEvent::Menu(m) => {
                    let Some(t) = &app.tray else { return };
                    if m.id == *t.open.id() {
                        app.show();
                    } else if m.id == *t.browser.id() {
                        app.open_browser();
                    } else if m.id == *t.toggle.id() {
                        if app.server.status.is_active() {
                            app.server.stop();
                        } else {
                            app.start_server();
                        }
                        app.changed();
                    } else if m.id == *t.quit.id() {
                        app.quit(flow);
                        return;
                    }
                }
            },
            _ => {}
        }
        // send log lines in batches, and look at the runner every few seconds
        if !app.pending_log.is_empty() {
            let lines = std::mem::take(&mut app.pending_log);
            app.js(&format!("host({})", json!({ "type": "log", "lines": lines })));
        }
        if Instant::now() >= next_tick {
            next_tick = Instant::now() + Duration::from_secs(3);
            if app.server.tick() {
                app.changed();
            }
        }
        *flow = ControlFlow::WaitUntil(next_tick);
    });
}

fn window_icon() -> Option<tao::window::Icon> {
    let (px, w, h) = shared::icon_rgba(shared::ICON_64)?;
    tao::window::Icon::from_rgba(px, w, h).ok()
}

impl App {
    fn make_tray(&mut self) {
        let open = MenuItem::new("Open TachiyomiWeb Server", true, None);
        let browser = MenuItem::new("Open Tachiyomi Web in the browser", true, None);
        let toggle = MenuItem::new("Start the server", true, None);
        let quit = MenuItem::new("Quit (stops the server)", true, None);
        let menu = Menu::new();
        let _ = menu.append_items(&[&open, &browser, &PredefinedMenuItem::separator(), &toggle, &PredefinedMenuItem::separator(), &quit]);
        let icon = shared::icon_rgba(shared::ICON_32).and_then(|(px, w, h)| tray_icon::Icon::from_rgba(px, w, h).ok());
        let mut b = TrayIconBuilder::new().with_menu(Box::new(menu)).with_menu_on_left_click(false).with_tooltip(shared::SERVER_APP_NAME);
        if let Some(i) = icon {
            b = b.with_icon(i);
        }
        if let Ok(icon) = b.build() {
            self.tray = Some(Tray { _icon: icon, open, browser, toggle, quit });
        }
        self.changed();
    }

    fn show(&mut self) {
        self.window.set_visible(true);
        self.window.set_minimized(false);
        self.window.set_focus();
    }

    fn quit(&mut self, flow: &mut ControlFlow) {
        self.server.stop();
        self.set_awake(false);
        self.tray = None;
        *flow = ControlFlow::Exit;
    }

    fn start_server(&mut self) {
        let p = self.proxy.clone();
        self.server.start(&self.config, &self.paths, move |out| {
            let _ = p.send_event(UserEvent::Server(out));
        });
        self.changed();
    }

    /// After the server's status changed: tray, keep-awake and the page.
    fn changed(&mut self) {
        let active = self.server.status.is_active();
        if let Some(t) = &self.tray {
            t.toggle.set_text(if active { "Stop the server" } else { "Start the server" });
            let tip = match &self.server.status {
                Status::Running => format!("TachiyomiWeb Server: running on port {}", self.server.port),
                Status::Starting => "TachiyomiWeb Server: starting".into(),
                Status::Failed(_) => "TachiyomiWeb Server: stopped with an error".into(),
                _ => "TachiyomiWeb Server: stopped".into(),
            };
            let _ = t._icon.set_tooltip(Some(tip));
        }
        self.set_awake(active && self.config.keep_awake);
        self.send_state();
    }

    fn set_awake(&mut self, on: bool) {
        if on == self.awake {
            return;
        }
        self.awake = on;
        // SAFETY: only changes this thread's power request; the event loop thread lives as long as the app.
        unsafe { SetThreadExecutionState(if on { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS }) };
    }

    fn open_browser(&self) {
        win::shell_open(&format!("http://localhost:{}/", self.config.port));
    }

    fn check_firewall(&mut self) {
        self.firewall = Some(win::firewall_rule_exists());
    }

    fn js(&self, script: &str) {
        if self.page_ready {
            let _ = self.webview.evaluate_script(script);
        }
    }

    fn send_state(&self) {
        let (status, error) = match &self.server.status {
            Status::Failed(e) => ("failed", e.clone()),
            s => (s.name(), String::new()),
        };
        let port = self.config.port;
        let lan: Vec<String> = lan_addresses().iter().map(|ip| format!("http://{ip}:{port}")).collect();
        let state = json!({
            "type": "state",
            "version": shared::VERSION,
            "status": status,
            "error": error,
            "port": port,
            "runningPort": self.server.port,
            "local": format!("http://localhost:{port}"),
            "lan": lan,
            "runner": self.server.runner,
            "extensions": extension_count(&self.paths.data),
            "uptime": self.server.started.map(|t| t.elapsed().as_secs()),
            "config": self.config,
            "autostart": win::autostart_command().is_some(),
            "firewall": self.firewall,
            "needsSetup": accounts::list(&self.paths).is_empty(),
            "dataDir": self.paths.data.display().to_string(),
            "javaBundled": self.paths.java.is_file(),
        });
        self.js(&format!("host({state})"));
    }

    fn reply(&self, id: &Value, result: Result<String, String>) {
        let msg = match result {
            Ok(m) => json!({ "type": "result", "id": id, "ok": true, "message": m }),
            Err(m) => json!({ "type": "result", "id": id, "ok": false, "message": m }),
        };
        self.js(&format!("host({msg})"));
    }

    /// Runs `work` on another thread and replies to the page's request `id` with its result.
    fn background(&self, id: Value, work: impl FnOnce() -> Result<String, String> + Send + 'static) {
        let p = self.proxy.clone();
        std::thread::spawn(move || {
            let r = work();
            let msg = match r {
                Ok(m) => json!({ "type": "result", "id": id, "ok": true, "message": m }),
                Err(m) => json!({ "type": "result", "id": id, "ok": false, "message": m }),
            };
            let _ = p.send_event(UserEvent::Js(format!("host({msg})")));
            let _ = p.send_event(UserEvent::Refresh);
        });
    }

    fn ipc(&mut self, body: &str, flow: &mut ControlFlow) {
        let Ok(msg) = serde_json::from_str::<Value>(body) else { return };
        let id = msg.get("id").cloned().unwrap_or(Value::Null);
        let s = |k: &str| msg.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let b = |k: &str| msg.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
        match msg.get("cmd").and_then(|c| c.as_str()).unwrap_or("") {
            "ready" => {
                self.page_ready = true;
                let log: Vec<&String> = self.server.log.iter().collect();
                self.js(&format!("host({})", json!({ "type": "log", "reset": true, "lines": log })));
                self.pending_log.clear();
                self.send_state();
                self.send_accounts();
            }
            "refresh" => self.send_state(),
            "start" => self.start_server(),
            "stop" => {
                self.server.stop();
                self.changed();
            }
            "restart" => self.restart(),
            "browser" => self.open_browser(),
            "open" => {
                let url = s("url");
                if url.starts_with("http://") || url.starts_with("https://") {
                    win::shell_open(&url);
                }
            }
            "openData" => {
                let _ = std::fs::create_dir_all(&self.paths.data);
                win::shell_open(&self.paths.data.display().to_string());
            }
            "openLogs" => {
                let _ = std::fs::create_dir_all(&self.paths.logs);
                win::shell_open(&self.paths.logs.display().to_string());
            }
            "hide" => self.window.set_visible(false),
            "quit" => self.quit(flow),
            "saveSettings" => {
                let Some(c) = msg.get("config").and_then(|c| serde_json::from_value::<Config>(c.clone()).ok()) else { return };
                let restart = self.server.status.is_active()
                    && (c.port != self.config.port
                        || c.runner_memory != self.config.runner_memory
                        || c.extra_env != self.config.extra_env
                        || c.backups != self.config.backups
                        || c.backup_keep != self.config.backup_keep);
                let r = self.set_config(c, b("autostart"));
                self.reply(&id, r.map(|_| if restart { "Saved. The server restarts with the new settings." } else { "Saved." }.into()));
                if restart {
                    self.restart();
                }
                self.changed();
            }
            "setup" => self.setup(id, &msg),
            "accounts" => self.send_accounts(),
            "addAccount" => {
                let (paths, name, pass, admin) = (Paths::find(), s("name").to_lowercase(), s("password"), b("admin"));
                self.background(id, move || {
                    let mut args = vec!["add", name.as_str()];
                    if admin {
                        args.push("--admin");
                    }
                    accounts::run(&paths, &args, Some(&pass))
                });
            }
            "setPassword" => {
                let (paths, name, pass) = (Paths::find(), s("name"), s("password"));
                self.background(id, move || accounts::run(&paths, &["passwd", &name], Some(&pass)));
            }
            "setAdmin" => {
                let (paths, name, on) = (Paths::find(), s("name"), b("admin"));
                self.background(id, move || accounts::run(&paths, &["admin", &name, if on { "on" } else { "off" }], None));
            }
            "removeAccount" => {
                let (paths, name) = (Paths::find(), s("name"));
                self.background(id, move || accounts::run(&paths, &["remove", &name], None));
            }
            "firewallAdd" => {
                let (port, node) = (self.config.port, self.paths.node.clone());
                self.background(id, move || firewall_add(port, &node));
            }
            "firewallRemove" => self.background(id, || match win::firewall_remove() {
                Ok(_) => Ok("Removed the firewall rule.".into()),
                Err(_) => Err("Windows didn't get permission, so the rule stays.".into()),
            }),
            _ => {}
        }
    }

    fn restart(&mut self) {
        if self.server.status.is_active() {
            // the job is killed at once; wait for the old server to let go of its port
            self.server.stop();
            let start = Instant::now();
            while start.elapsed() < Duration::from_secs(5) && std::net::TcpListener::bind(("0.0.0.0", self.config.port)).is_err() {
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        // the old server's exit arrives later and is ignored: it belongs to the earlier start
        self.server.status = Status::Stopped;
        self.start_server();
    }

    fn set_config(&mut self, c: Config, autostart: bool) -> Result<(), String> {
        self.config = c;
        self.config.save().map_err(|e| format!("Could not save the settings: {e}"))?;
        let cmd = std::env::current_exe().map(|exe| format!("\"{}\" --background", exe.display())).unwrap_or_default();
        win::set_autostart(if autostart { Some(&cmd) } else { None }).map_err(|e| format!("Could not change Start with Windows: {e}"))
    }

    fn send_accounts(&self) {
        let list = accounts::list(&self.paths);
        self.js(&format!("host({})", json!({ "type": "accounts", "list": list })));
    }

    /// The first-run wizard's last step: the admin account, the port and the options, then the server starts.
    fn setup(&mut self, id: Value, msg: &Value) {
        let name = msg.get("name").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
        let pass = msg.get("password").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let port = msg.get("port").and_then(|v| v.as_u64()).unwrap_or(8080);
        let Ok(port) = u16::try_from(port) else { return self.reply(&id, Err("Pick a port from 1024 to 65535".into())) };
        if port < 1024 {
            return self.reply(&id, Err("Pick a port from 1024 to 65535".into()));
        }
        let autostart = msg.get("autostart").and_then(|v| v.as_bool()).unwrap_or(false);
        // a port another program uses is caught here, before the account is made
        if !self.server.status.is_active() && std::net::TcpListener::bind(("0.0.0.0", port)).is_err() {
            return self.reply(&id, Err(format!("Port {port} is already in use by another program: pick another one")));
        }
        if let Err(e) = accounts::run(&self.paths, &["add", &name, "--admin"], Some(&pass)) {
            return self.reply(&id, Err(e));
        }
        let mut c = self.config.clone();
        c.port = port;
        if let Err(e) = self.set_config(c, autostart) {
            return self.reply(&id, Err(e));
        }
        self.send_accounts();
        self.reply(&id, Ok(format!("Added {name}")));
        if self.server.status.is_active() {
            self.restart();
        } else {
            self.start_server();
        }
    }
}

fn firewall_add(port: u16, node: &Path) -> Result<String, String> {
    match win::firewall_allow(port, node) {
        Ok(true) => Ok(format!("Done: devices on your network can now reach port {port}.")),
        Ok(false) => Err("Windows Firewall didn't take the rule.".into()),
        Err(_) => Err("Windows didn't get permission, so nothing changed.".into()),
    }
}

/// How many extensions the runner has installed (one .json per extension).
fn extension_count(data: &Path) -> usize {
    std::fs::read_dir(data.join("runner").join("extensions"))
        .map(|d| d.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "json")).count())
        .unwrap_or(0)
}

/// This PC's addresses on the local network, for phones on the same Wi-Fi.
fn lan_addresses() -> Vec<IpAddr> {
    let mut out: Vec<(u8, IpAddr)> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !i.is_loopback())
        .filter(|i| {
            let n = i.name.to_lowercase();
            !(n.contains("vethernet") || n.contains("virtualbox") || n.contains("vmware") || n.contains("wsl") || n.contains("hyper-v"))
        })
        .filter_map(|i| match i.ip() {
            IpAddr::V4(v4) if !v4.is_link_local() && !v4.is_unspecified() => Some((if v4.is_private() { 0 } else { 1 }, IpAddr::V4(v4))),
            _ => None,
        })
        .collect();
    out.sort();
    out.dedup();
    out.into_iter().map(|(_, ip)| ip).collect()
}
