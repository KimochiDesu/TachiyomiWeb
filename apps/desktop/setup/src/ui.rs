//! Setup's window, its quiet mode, and how uninstall gets out of the folder it deletes.

use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::{json, Value};
use shared::win;
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::WindowBuilder;
use wry::{WebContext, WebViewBuilder};

use crate::steps::{self, InstallOptions, UninstallOptions};
use shared::payload::{self, Payload};

const PAGE: &str = include_str!("setup.html");

struct Args {
    quiet: bool,
    uninstall: bool,
    from_temp: bool,
    dir: Option<PathBuf>,
    /// The setup file whose payload to install (given by the bootstrap).
    payload: Option<PathBuf>,
    desktop: bool,
    launch: bool,
    delete_data: bool,
    keep_firewall: bool,
}

fn args() -> Args {
    let all: Vec<String> = std::env::args().skip(1).collect();
    let has = |f: &str| all.iter().any(|a| a.eq_ignore_ascii_case(f) || (f == "--quiet" && (a == "/S" || a == "/quiet")));
    let value = |f: &str| all.iter().position(|a| a == f).and_then(|i| all.get(i + 1)).map(PathBuf::from);
    let dir = value("--dir");
    let payload = value("--payload");
    Args {
        quiet: has("--quiet"),
        uninstall: has("--uninstall"),
        from_temp: has("--from-temp"),
        dir,
        payload,
        desktop: !has("--no-desktop"),
        launch: has("--launch"),
        delete_data: has("--delete-data"),
        keep_firewall: has("--keep-firewall"),
    }
}

fn log(line: &str) {
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(std::env::temp_dir().join("TachiyomiWebServer-setup.log"))
    {
        let _ = writeln!(f, "{line}");
    }
}

enum Mode {
    /// The setup file and its payload.
    Install(PathBuf, Payload),
    Uninstall(PathBuf),
}

pub fn main() {
    let a = args();
    let exe = std::env::current_exe().unwrap_or_default();
    let found = a.payload.as_ref().and_then(|f| payload::find(f).map(|p| (f.clone(), p)));
    let mode = match found {
        Some((file, p)) if !a.uninstall => Mode::Install(file, p),
        _ => {
            let is_uninstaller = a.uninstall || exe.file_name().is_some_and(|n| n.eq_ignore_ascii_case(shared::UNINSTALL_EXE));
            if !is_uninstaller {
                win::message_box(shared::SERVER_APP_NAME, "This setup file is incomplete. Download it again.", win::Icon::Error);
                std::process::exit(1);
            }
            let dir = a.dir.clone().or_else(|| exe.parent().map(Path::to_path_buf)).unwrap_or_default();
            if !a.from_temp {
                // a program can't delete itself: run a copy from the temp folder, which deletes itself after
                relaunch_from_temp(&exe, &dir, &a);
                return;
            }
            Mode::Uninstall(dir)
        }
    };
    if a.quiet {
        std::process::exit(quiet(mode, &a));
    }
    window(mode, a);
}

fn relaunch_from_temp(exe: &Path, dir: &Path, a: &Args) {
    let folder = std::env::temp_dir().join(format!("TachiyomiWebServer-uninstall-{}", std::process::id()));
    let temp = folder.join(shared::UNINSTALL_EXE);
    let copied = std::fs::create_dir_all(&folder).and_then(|_| std::fs::copy(exe, &temp)).and_then(|_| {
        let loader = exe.with_file_name(shared::WEBVIEW2_LOADER);
        if loader.is_file() {
            std::fs::copy(loader, folder.join(shared::WEBVIEW2_LOADER))?;
        }
        Ok(0)
    });
    if let Err(e) = copied {
        win::message_box(shared::SERVER_APP_NAME, &format!("Could not start uninstalling: {e}"), win::Icon::Error);
        std::process::exit(1);
    }
    let mut cmd = Command::new(&temp);
    cmd.arg("--uninstall").arg("--from-temp").arg("--dir").arg(dir);
    for (on, flag) in [(a.quiet, "--quiet"), (a.delete_data, "--delete-data"), (a.keep_firewall, "--keep-firewall")] {
        if on {
            cmd.arg(flag);
        }
    }
    // the folder being deleted must not be the copy's working folder
    cmd.current_dir(std::env::temp_dir());
    if a.quiet {
        // quiet callers wait for the result
        let code = cmd.status().ok().and_then(|s| s.code()).unwrap_or(1);
        std::process::exit(code);
    }
    let _ = cmd.spawn();
}

/// After uninstalling from the temp folder: delete this copy (and its folder) once it has exited.
fn delete_self_later() {
    let Some(folder) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) else { return };
    if !folder.file_name().is_some_and(|n| n.to_string_lossy().starts_with("TachiyomiWebServer-uninstall-")) {
        return;
    }
    let cmd = std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into());
    let _ = Command::new(cmd)
        .raw_arg(format!("/c ping 127.0.0.1 -n 6 >nul & rd /s /q \"{}\"", folder.display()))
        .current_dir(std::env::temp_dir())
        .creation_flags(win::CREATE_NO_WINDOW)
        .spawn();
}

fn quiet(mode: Mode, a: &Args) -> i32 {
    // the steps repeat while files are copied: write each one once
    let last = std::cell::RefCell::new(String::new());
    let progress = |_: f64, step: &str| {
        if *last.borrow() != step {
            log(step);
            *last.borrow_mut() = step.to_string();
        }
    };
    let result = match mode {
        Mode::Install(file, p) => {
            let dir = a
                .dir
                .clone()
                .map(|d| steps::install_dir_for(&d))
                .or_else(steps::existing_install)
                .unwrap_or_else(shared::default_install_dir);
            log(&format!("Installing TachiyomiWeb Server {} into {}", shared::VERSION, dir.display()));
            let r = steps::install(&file, p, &InstallOptions { dir: dir.clone(), desktop: a.desktop }, &progress);
            if r.is_ok() && a.launch {
                let _ = Command::new(dir.join(shared::MANAGER_EXE)).current_dir(&dir).spawn();
            }
            r.map(|_| Vec::new())
        }
        Mode::Uninstall(dir) => {
            log(&format!("Uninstalling TachiyomiWeb Server from {}", dir.display()));
            let r = steps::uninstall(&UninstallOptions { dir, delete_data: a.delete_data, remove_firewall: !a.keep_firewall }, &progress);
            delete_self_later();
            r
        }
    };
    match result {
        Ok(notes) => {
            notes.iter().for_each(|n| log(n));
            log("Finished");
            0
        }
        Err(e) => {
            log(&format!("Failed: {e}"));
            1
        }
    }
}

enum UserEvent {
    Ipc(String),
    Js(String),
}

fn window(mode: Mode, a: Args) {
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let installing = matches!(mode, Mode::Install(..));
    let title = if installing { format!("TachiyomiWeb Server {} Setup", shared::VERSION) } else { "Uninstall TachiyomiWeb Server".into() };
    let icon = shared::icon_rgba(shared::ICON_64).and_then(|(px, w, h)| tao::window::Icon::from_rgba(px, w, h).ok());
    let window = WindowBuilder::new()
        .with_title(title)
        .with_inner_size(LogicalSize::new(760.0, 540.0))
        .with_resizable(false)
        .with_maximizable(false)
        .with_window_icon(icon)
        .build(&event_loop)
        .expect("window");
    // WebView2 keeps a profile folder: next to this program, in the temp folder the bootstrap (or the
    // uninstaller's relaunch) made, so it is deleted with it
    let profile = std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.join("WebView2"))).unwrap_or_else(std::env::temp_dir);
    let mut context = WebContext::new(Some(profile));
    let page = PAGE.replace("/*CSS*/", shared::CSS).replace("{{ICON}}", &shared::icon_data_url());
    let p = proxy.clone();
    let webview = WebViewBuilder::new_with_web_context(&mut context)
        .with_html(page)
        .with_background_color((0x1b, 0x1b, 0x1f, 0xff))
        .with_devtools(cfg!(debug_assertions))
        .with_ipc_handler(move |req| {
            let _ = p.send_event(UserEvent::Ipc(req.body().clone()));
        })
        .with_navigation_handler(|url| {
            if url.starts_with("http://") || url.starts_with("https://") {
                win::shell_open(&url);
                return false;
            }
            true
        })
        .build(&window);
    let webview = match webview {
        Ok(w) => w,
        Err(e) => {
            win::message_box(
                shared::SERVER_APP_NAME,
                &format!("Setup needs the Microsoft Edge WebView2 Runtime, which is missing or broken on this PC ({e}).\nGet it from https://developer.microsoft.com/microsoft-edge/webview2/ and run setup again."),
                win::Icon::Error,
            );
            return;
        }
    };

    let mut busy = false;
    let mut finished = false;
    let mut installed_dir: Option<PathBuf> = None;
    let send = |proxy: &EventLoopProxy<UserEvent>, v: Value| {
        let _ = proxy.send_event(UserEvent::Js(format!("host({v})")));
    };

    event_loop.run(move |event, _, flow| {
        let _ = &context;
        *flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                if busy {
                    return; // closing in the middle would leave half an install
                }
                if finished && !installing {
                    delete_self_later();
                }
                *flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::Js(js)) => {
                let _ = webview.evaluate_script(&js);
                if js.contains("\"type\":\"done\"") || js.contains("\"type\":\"failed\"") {
                    busy = false;
                    finished = js.contains("\"type\":\"done\"");
                }
            }
            Event::UserEvent(UserEvent::Ipc(body)) => {
                let Ok(msg) = serde_json::from_str::<Value>(&body) else { return };
                let s = |k: &str| msg.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
                let b = |k: &str| msg.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
                match msg.get("cmd").and_then(|c| c.as_str()).unwrap_or("") {
                    "ready" => {
                        let info = match &mode {
                            Mode::Install(..) => {
                                let existing = steps::existing_install();
                                let dir = a.dir.clone().map(|d| steps::install_dir_for(&d)).or(existing.clone()).unwrap_or_else(shared::default_install_dir);
                                json!({ "type": "init", "mode": "install", "version": shared::VERSION, "dir": dir.display().to_string(),
                                        "update": existing.is_some(), "desktop": a.desktop, "dataDir": shared::server_home().join("data").display().to_string() })
                            }
                            Mode::Uninstall(dir) => json!({ "type": "init", "mode": "uninstall", "version": shared::VERSION, "dir": dir.display().to_string(),
                                        "dataDir": shared::server_home().display().to_string(), "firewall": win::firewall_rule_exists() }),
                        };
                        let _ = webview.evaluate_script(&format!("host({info})"));
                    }
                    "browse" => {
                        let start = PathBuf::from(s("dir"));
                        let mut d = rfd::FileDialog::new().set_title("Install TachiyomiWeb Server in");
                        if let Some(parent) = start.parent().filter(|p| p.is_dir()) {
                            d = d.set_directory(parent);
                        }
                        if let Some(picked) = d.pick_folder() {
                            let dir = steps::install_dir_for(&picked);
                            let _ = webview.evaluate_script(&format!("host({})", json!({ "type": "dir", "dir": dir.display().to_string() })));
                        }
                    }
                    "install" => {
                        let Mode::Install(file, p) = &mode else { return };
                        if busy {
                            return;
                        }
                        busy = true;
                        let dir = PathBuf::from(s("dir"));
                        installed_dir = Some(dir.clone());
                        let opts = InstallOptions { dir, desktop: b("desktop") };
                        let (file, p, proxy) = (file.clone(), *p, proxy.clone());
                        std::thread::spawn(move || {
                            let report = |share: f64, step: &str| send(&proxy, json!({ "type": "progress", "share": share, "step": step }));
                            match steps::install(&file, p, &opts, &report) {
                                Ok(()) => send(&proxy, json!({ "type": "done" })),
                                Err(e) => send(&proxy, json!({ "type": "failed", "error": e })),
                            }
                        });
                    }
                    "uninstall" => {
                        let Mode::Uninstall(dir) = &mode else { return };
                        if busy {
                            return;
                        }
                        busy = true;
                        let opts = UninstallOptions { dir: dir.clone(), delete_data: b("deleteData"), remove_firewall: b("removeFirewall") };
                        let proxy = proxy.clone();
                        std::thread::spawn(move || {
                            let report = |share: f64, step: &str| send(&proxy, json!({ "type": "progress", "share": share, "step": step }));
                            match steps::uninstall(&opts, &report) {
                                Ok(notes) => send(&proxy, json!({ "type": "done", "notes": notes })),
                                Err(e) => send(&proxy, json!({ "type": "failed", "error": e })),
                            }
                        });
                    }
                    "finish" => {
                        if b("launch") {
                            if let Some(dir) = &installed_dir {
                                let _ = Command::new(dir.join(shared::MANAGER_EXE)).current_dir(dir).spawn();
                            }
                        }
                        if !installing {
                            delete_self_later();
                        }
                        *flow = ControlFlow::Exit;
                    }
                    "close" if !busy => {
                        if finished && !installing {
                            delete_self_later();
                        }
                        *flow = ControlFlow::Exit;
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    });
}
