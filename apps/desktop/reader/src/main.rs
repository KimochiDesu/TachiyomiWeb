//! Tachiyomi Web for the desktop: your Tachiyomi Web server in its own window.
//! A tao window around the system's web view (WebView2 on Windows, WebKit on macOS and Linux).
//! It replaces the C# Windows app and keeps its settings, so an update stays signed in.
//!
//! F5 reloads, F11 is full screen. On Windows the window menu (Alt+Space or right-click the title bar)
//! also has Open in browser and Change server; elsewhere those are Ctrl+Shift+O and Ctrl+Shift+S.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod settings;
#[cfg(windows)]
mod sysmenu;

use std::sync::{Arc, Mutex};
#[cfg(not(windows))]
use std::time::Duration;

use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Fullscreen, Window, WindowBuilder};
use url::Url;
use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder};

const APP: &str = "Tachiyomi Web";
/// Shown greyed out in the empty server box; the app has no built-in server.
const EXAMPLE_SERVER: &str = "https://manga.example.com";

#[derive(Debug)]
pub enum UserEvent {
    /// From the page: "retry", "server", "fs:1", "fs:0", "key:F5"…, or "set:<address>" from the server page.
    Ipc(String),
    Title(String),
    /// The server didn't answer (why).
    Offline(String),
    /// A link to another site: open it in the normal browser.
    External(String),
    /// A link to the server opened as a new window: load it here.
    Navigate(String),
    Menu(MenuCommand),
    /// The window came to the front (true) or left it (Windows only).
    Active(bool),
    /// A page finished loading: it's told whether the window is in front.
    Loaded,
}

#[derive(Debug, Clone, Copy)]
pub enum MenuCommand {
    Reload,
    Fullscreen,
    Browser,
    Server,
}

/// Keys the page passes on (the web view has the keyboard), and HTML full screen (a playing video).
const INIT_SCRIPT: &str = r#"
(() => {
  if (window.__twDesktop) return;
  window.__twDesktop = true;
  const send = (m) => window.ipc && window.ipc.postMessage(m);
  addEventListener('keydown', (e) => {
    let k = null;
    if (e.key === 'F11') k = 'F11';
    else if (e.key === 'F5') k = 'F5';
    else if (e.key === 'Escape' && !document.fullscreenElement) k = 'Escape';
    else if (e.ctrlKey && e.shiftKey && (e.key === 'S' || e.key === 's')) k = 'server';
    else if (e.ctrlKey && e.shiftKey && (e.key === 'O' || e.key === 'o')) k = 'browser';
    if (!k) return;
    if (k !== 'Escape') e.preventDefault();
    send('key:' + k);
  }, true);
  document.addEventListener('fullscreenchange', () => send(document.fullscreenElement ? 'fs:1' : 'fs:0'));
})();
"#;

/// The server's address, shared with the web view's link filter.
type Server = Arc<Mutex<Option<Url>>>;

struct App {
    window: Window,
    webview: WebView,
    server: Server,
    fullscreen: bool,
    /// Full screen because a page element asked (a video), not F11.
    element_fullscreen: bool,
    /// The window is in front (Windows tells; elsewhere assumed).
    active: bool,
}

fn main() {
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let saved = settings::get("server").and_then(|s| Url::parse(&s).ok()).filter(|u| u.host_str().is_some());
    let server: Server = Arc::new(Mutex::new(saved));

    let (bounds, maximized) = settings::bounds();
    let mut wb = WindowBuilder::new()
        .with_title(APP)
        .with_min_inner_size(LogicalSize::new(420.0, 480.0))
        .with_window_icon(window_icon())
        .with_visible(false);
    // the saved place, if it is still on a screen; otherwise centred (tao centres new windows)
    let on_screen = |b: &settings::Bounds| {
        event_loop.available_monitors().any(|m| {
            let s = m.scale_factor();
            let (mx, my) = (m.position().x as f64 / s, m.position().y as f64 / s);
            let (mw, mh) = (m.size().width as f64 / s, m.size().height as f64 / s);
            b.x < mx + mw && b.x + b.w > mx && b.y < my + mh && b.y + b.h > my
        })
    };
    match bounds.filter(on_screen) {
        Some(b) => wb = wb.with_position(LogicalPosition::new(b.x, b.y)).with_inner_size(LogicalSize::new(b.w, b.h)),
        None => {
            let (sw, sh) = event_loop
                .primary_monitor()
                .map(|m| (m.size().width as f64 / m.scale_factor(), m.size().height as f64 / m.scale_factor()))
                .unwrap_or((1366.0, 900.0));
            wb = wb.with_inner_size(LogicalSize::new(1280f64.min(sw - 80.0), 860f64.min(sh - 80.0)));
        }
    }
    let window = wb.with_maximized(maximized).build(&event_loop).expect("window");

    let mut context = WebContext::new(Some(settings::dir().join("WebView2")));
    let webview = match build_webview(&window, &mut context, &proxy, server.clone()) {
        Ok(w) => w,
        Err(e) => {
            missing_webview(&e.to_string());
            return;
        }
    };
    #[cfg(windows)]
    {
        sysmenu::install(&window, proxy.clone());
        watch_navigation_errors(&webview, proxy.clone());
        allow_notifications(&webview, server.clone());
    }

    let mut app = App { window, webview, server, fullscreen: false, element_fullscreen: false, active: cfg!(not(windows)) };
    match app.server() {
        Some(u) => app.go(&u),
        None => app.ask_server(""),
    }
    app.window.set_visible(true);

    event_loop.run(move |event, _, flow| {
        let _ = &context; // the web view's profile lives as long as the window
        *flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                app.save_bounds();
                *flow = ControlFlow::Exit;
            }
            Event::UserEvent(e) => app.handle(e),
            _ => {}
        }
    });
}

fn window_icon() -> Option<tao::window::Icon> {
    let (px, w, h) = shared::icon_rgba(shared::ICON_64)?;
    tao::window::Icon::from_rgba(px, w, h).ok()
}

fn build_webview(window: &Window, context: &mut WebContext, proxy: &EventLoopProxy<UserEvent>, server: Server) -> wry::Result<WebView> {
    let (p1, p2, p3, p4, p5) = (proxy.clone(), proxy.clone(), proxy.clone(), proxy.clone(), proxy.clone());
    let own = server.clone();
    let own2 = server;
    let current = |s: &Server| s.lock().ok().and_then(|g| g.clone());
    #[allow(unused_mut)]
    let mut builder = WebViewBuilder::new_with_web_context(context);
    // debug builds: TW_DEVTOOLS_PORT opens the web view to automated tests (wry's own arguments kept)
    #[cfg(all(windows, debug_assertions))]
    if let Some(port) = std::env::var("TW_DEVTOOLS_PORT").ok().filter(|p| p.parse::<u16>().is_ok()) {
        use wry::WebViewBuilderExtWindows;
        builder = builder.with_additional_browser_args(format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"));
    }
    builder
        .with_background_color((0x1b, 0x1b, 0x1f, 0xff))
        .with_initialization_script(INIT_SCRIPT)
        .with_devtools(cfg!(debug_assertions))
        .with_hotkeys_zoom(true)
        .with_ipc_handler(move |req| {
            let _ = p1.send_event(UserEvent::Ipc(req.body().clone()));
        })
        .with_on_page_load_handler(move |e, _| {
            if matches!(e, wry::PageLoadEvent::Finished) {
                let _ = p5.send_event(UserEvent::Loaded);
            }
        })
        .with_document_title_changed_handler(move |t| {
            let _ = p2.send_event(UserEvent::Title(t));
        })
        // links to other sites open in the normal browser
        .with_navigation_handler(move |url| {
            if url.starts_with("data:") || url.starts_with("about:") || is_own(current(&own).as_ref(), &url) {
                return true;
            }
            let _ = p3.send_event(UserEvent::External(url));
            false
        })
        .with_new_window_req_handler(move |url, _| {
            let _ = p4.send_event(if is_own(current(&own2).as_ref(), &url) { UserEvent::Navigate(url) } else { UserEvent::External(url) });
            NewWindowResponse::Deny
        })
        .build(window)
}

/// Lets the server's pages show notifications (Social and new chapters, sent over its live connection while the
/// app runs, since web push doesn't reach an app's web view). Asked once by the page; other sites are left alone.
#[cfg(windows)]
fn allow_notifications(webview: &WebView, server: Server) {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{take_pwstr, PermissionRequestedEventHandler};
    use windows_core::PWSTR;
    use wry::WebViewExtWindows;

    let core = webview.webview();
    let handler = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
        let mut uri = PWSTR::null();
        // SAFETY: args is a live COM object for the duration of this callback; the out pointers are locals, and
        // take_pwstr frees the string WebView2 allocated.
        unsafe {
            args.PermissionKind(&mut kind)?;
            args.Uri(&mut uri)?;
        }
        let uri = take_pwstr(uri);
        let own = server.lock().ok().and_then(|g| g.clone());
        if kind == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS && is_own(own.as_ref(), &uri) {
            // SAFETY: as above.
            unsafe { args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)? };
        }
        Ok(())
    }));
    let mut token = 0i64;
    // SAFETY: core is the window's live ICoreWebView2; the handler is reference-counted by WebView2.
    let _ = unsafe { core.add_PermissionRequested(&handler, &mut token) };
}

/// Whether `url` is on the server (same host and port), and so stays in the window.
fn is_own(server: Option<&Url>, url: &str) -> bool {
    let (Some(s), Ok(u)) = (server, Url::parse(url)) else { return false };
    u.host_str().is_some_and(|h| s.host_str().is_some_and(|sh| h.eq_ignore_ascii_case(sh)))
        && u.port_or_known_default() == s.port_or_known_default()
}

/// What the user typed as the server's address, made into one: https:// is assumed.
pub fn parse_server(text: &str) -> Result<Url, &'static str> {
    let t = text.trim();
    if t.is_empty() {
        return Err("Enter your server's address.");
    }
    let t = if t.starts_with("http://") || t.starts_with("https://") { t.to_string() } else { format!("https://{t}") };
    match Url::parse(&t) {
        Ok(u) if u.host_str().is_some_and(|h| !h.is_empty()) => Ok(u),
        _ => Err("That isn't a web address."),
    }
}

impl App {
    fn tell_active(&self) {
        let _ = self.webview.evaluate_script(&format!("window.__twFocused={};dispatchEvent(new Event('tw-focus'))", self.active));
    }

    fn server(&self) -> Option<Url> {
        self.server.lock().ok().and_then(|g| g.clone())
    }

    fn handle(&mut self, e: UserEvent) {
        match e {
            UserEvent::Title(t) => self.window.set_title(if t.trim().is_empty() || t.starts_with("data:") { APP } else { &t }),
            UserEvent::Offline(why) => self.show_offline(&why),
            UserEvent::External(url) => open_external(&url),
            UserEvent::Navigate(url) => {
                let _ = self.webview.load_url(&url);
            }
            UserEvent::Menu(c) => self.command(c),
            // the page can't tell (WebView2 says it has focus even minimized or behind other windows): the server
            // sends notifications only while the window isn't in front
            UserEvent::Active(a) => {
                self.active = a;
                self.tell_active();
            }
            UserEvent::Loaded => self.tell_active(),
            UserEvent::Ipc(m) => match m.as_str() {
                "retry" => {
                    if let Some(u) = self.server() {
                        self.go(&u);
                    }
                }
                "server" | "key:server" => self.command(MenuCommand::Server),
                // a notification was clicked: bring the window forward
                "focus" => {
                    self.window.set_minimized(false);
                    self.window.set_focus();
                }
                "key:browser" => self.command(MenuCommand::Browser),
                "key:F5" => self.command(MenuCommand::Reload),
                "key:F11" => {
                    self.element_fullscreen = false;
                    self.set_fullscreen(!self.fullscreen);
                }
                "key:Escape" if self.fullscreen && !self.element_fullscreen => self.set_fullscreen(false),
                "fs:1" => {
                    if !self.fullscreen {
                        self.element_fullscreen = true;
                        self.set_fullscreen(true);
                    }
                }
                "fs:0" => {
                    if self.element_fullscreen {
                        self.element_fullscreen = false;
                        self.set_fullscreen(false);
                    }
                }
                "cancel" => {
                    if let Some(u) = self.server() {
                        self.go(&u);
                    }
                }
                m if m.starts_with("set:") => match parse_server(&m[4..]) {
                    Ok(u) => {
                        settings::set("server", u.as_str());
                        if let Ok(mut g) = self.server.lock() {
                            *g = Some(u.clone());
                        }
                        self.go(&u);
                    }
                    Err(why) => self.ask_server_with(&m[4..], why),
                },
                _ => {}
            },
        }
    }

    fn command(&mut self, c: MenuCommand) {
        match c {
            MenuCommand::Reload => {
                let _ = self.webview.reload();
            }
            MenuCommand::Fullscreen => self.set_fullscreen(!self.fullscreen),
            MenuCommand::Browser => {
                let url = self.webview.url().ok().filter(|u| u.starts_with("http")).or_else(|| self.server().map(|s| s.to_string()));
                if let Some(u) = url {
                    open_external(&u);
                }
            }
            MenuCommand::Server => {
                let current = self.server().map(|s| s.as_str().trim_end_matches('/').to_string()).unwrap_or_default();
                self.ask_server(&current);
            }
        }
    }

    fn go(&self, url: &Url) {
        #[cfg(not(windows))]
        if let Err(why) = reachable(url) {
            return self.show_offline(&why);
        }
        let _ = self.webview.load_url(url.as_str());
    }

    fn set_fullscreen(&mut self, on: bool) {
        if on == self.fullscreen {
            return;
        }
        self.fullscreen = on;
        self.window.set_fullscreen(on.then_some(Fullscreen::Borderless(None)));
    }

    fn ask_server(&self, current: &str) {
        self.ask_server_with(current, "");
    }

    fn ask_server_with(&self, current: &str, error: &str) {
        let cancel =
            if self.server().is_some() { r#"<button class="text" onclick="ipc.postMessage('cancel')">Cancel</button>"# } else { "" };
        let html = format!(
            r#"<!doctype html><html><head><meta charset="utf-8"><style>{css}
body{{display:grid;place-items:center;height:100vh}} .box{{width:min(440px,90vw);display:grid;gap:16px}} .buttons{{display:flex;justify-content:flex-end;gap:8px}}</style></head>
<body><form class="box fade-in" onsubmit="event.preventDefault();ipc.postMessage('set:'+document.getElementById('s').value)">
<img class="logo" src="{icon}" alt=""><h1>Your Tachiyomi Web server</h1>
<p class="muted">Enter the address you open Tachiyomi Web at in the browser.</p>
<input type="text" id="s" value="{value}" placeholder="{example}" autofocus spellcheck="false" autocomplete="url">
<p class="error small">{error}</p>
<div class="buttons">{cancel}<button type="submit">Connect</button></div></form>
<script>const s=document.getElementById('s');s.focus();s.select();</script></body></html>"#,
            css = shared::CSS,
            icon = shared::icon_data_url(),
            value = shared::html_escape(current),
            example = EXAMPLE_SERVER,
            error = shared::html_escape(error),
        );
        let _ = self.webview.load_html(&html);
        self.window.set_title(APP);
    }

    fn show_offline(&self, reason: &str) {
        let host = self.server().and_then(|s| s.host_str().map(str::to_string)).unwrap_or_default();
        let html = format!(
            r#"<!doctype html><html><head><meta charset="utf-8"><style>{css}
body{{display:grid;place-items:center;height:100vh;text-align:center}} .box{{display:grid;gap:14px;justify-items:center}}</style></head>
<body><div class="box fade-in"><img class="logo" src="{icon}" alt=""><h2>Can't reach your Tachiyomi Web server</h2><p class="muted">{host} · {reason}</p>
<div class="row"><button onclick="ipc.postMessage('retry')">Try again</button><button class="tonal" onclick="ipc.postMessage('server')">Change server</button></div></div></body></html>"#,
            css = shared::CSS,
            icon = shared::icon_data_url(),
            host = shared::html_escape(&host),
            reason = shared::html_escape(reason),
        );
        let _ = self.webview.load_html(&html);
        self.window.set_title(APP);
    }

    fn save_bounds(&self) {
        if self.fullscreen {
            return;
        }
        let maximized = self.window.is_maximized();
        if !maximized {
            let s = self.window.scale_factor();
            if let Ok(p) = self.window.outer_position() {
                let size = self.window.outer_size();
                settings::save_bounds(
                    &settings::Bounds { x: p.x as f64 / s, y: p.y as f64 / s, w: size.width as f64 / s, h: size.height as f64 / s },
                    false,
                );
                return;
            }
        }
        settings::set("maximized", if maximized { "1" } else { "0" });
    }
}

/// Before loading the server on macOS and Linux: does anything answer at its address? (On Windows the
/// web view says when a page can't load; see watch_navigation_errors.)
#[cfg(not(windows))]
fn reachable(url: &Url) -> Result<(), String> {
    use std::net::{TcpStream, ToSocketAddrs};
    let host = url.host_str().unwrap_or_default();
    let port = url.port_or_known_default().unwrap_or(443);
    let addrs: Vec<_> = (host, port).to_socket_addrs().map_err(|_| "HostNameNotResolved".to_string())?.collect();
    for a in &addrs {
        if TcpStream::connect_timeout(a, Duration::from_secs(8)).is_ok() {
            return Ok(());
        }
    }
    Err("CannotConnect".into())
}

/// Shows the offline page when the server doesn't answer: no response at all (a sign-in page with 401 is
/// still a page), as the C# app did with WebView2's NavigationCompleted.
#[cfg(windows)]
fn watch_navigation_errors(webview: &WebView, proxy: EventLoopProxy<UserEvent>) {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::NavigationCompletedEventHandler;
    use windows_core::{Interface, BOOL};
    use wry::WebViewExtWindows;

    let core = webview.webview();
    let handler = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut ok = BOOL::default();
        let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
        let mut http = 0i32;
        // SAFETY: args is a live COM object for the duration of this callback; the out pointers are locals.
        unsafe {
            args.IsSuccess(&mut ok)?;
            args.WebErrorStatus(&mut status)?;
            if let Ok(a2) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
                a2.HttpStatusCode(&mut http)?;
            }
        }
        if !ok.as_bool() && http == 0 && status != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED {
            let _ = proxy.send_event(UserEvent::Offline(error_name(status).to_string()));
        }
        Ok(())
    }));
    let mut token = 0i64;
    // SAFETY: core is the window's live ICoreWebView2; the handler is reference-counted by WebView2.
    let _ = unsafe { core.add_NavigationCompleted(&handler, &mut token) };
}

#[cfg(windows)]
fn error_name(s: webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_ERROR_STATUS) -> &'static str {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    match s {
        COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT => "CannotConnect",
        COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED => "HostNameNotResolved",
        COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED => "Disconnected",
        COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT => "Timeout",
        COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET => "ConnectionReset",
        COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED => "ConnectionAborted",
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID => "CertificateIsInvalid",
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED => "CertificateExpired",
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT => "CertificateCommonNameIsIncorrect",
        _ => "Unknown",
    }
}

fn open_external(url: &str) {
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:")) {
        return;
    }
    #[cfg(windows)]
    shared::win::shell_open(url);
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = std::process::Command::new("xdg-open").arg(url).spawn();
}

fn missing_webview(err: &str) {
    #[cfg(windows)]
    if shared::win::ask_yes_no(
        APP,
        &format!(
            "Tachiyomi Web needs the Microsoft Edge WebView2 Runtime, which is missing on this PC ({err}).\n\nOpen the download page?"
        ),
    ) {
        shared::win::shell_open("https://developer.microsoft.com/microsoft-edge/webview2/");
    }
    #[cfg(not(windows))]
    eprintln!("Tachiyomi Web could not open its web view ({err}). On Linux it needs WebKitGTK (libwebkit2gtk-4.1).");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_address_gets_https_and_must_have_a_host() {
        assert_eq!(parse_server("manga.example.com").unwrap().as_str(), "https://manga.example.com/");
        assert_eq!(parse_server(" http://192.168.1.5:8080 ").unwrap().as_str(), "http://192.168.1.5:8080/");
        assert_eq!(parse_server(""), Err("Enter your server's address."));
        assert_eq!(parse_server("http://"), Err("That isn't a web address."));
    }

    #[test]
    fn own_links_are_same_host_and_port() {
        let s = Url::parse("http://192.168.1.5:8080/").ok();
        assert!(is_own(s.as_ref(), "http://192.168.1.5:8080/library"));
        assert!(!is_own(s.as_ref(), "http://192.168.1.5:9090/"));
        assert!(!is_own(s.as_ref(), "https://anilist.co/"));
        let https = Url::parse("https://manga.example.com").ok();
        assert!(is_own(https.as_ref(), "https://MANGA.example.com:443/x"));
        assert!(!is_own(None, "https://manga.example.com"));
    }
}
