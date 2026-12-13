//! The TachiyomiWeb Server setup file. It carries everything as a zip at its end (shared::payload):
//! setup's window program in setup/ and the files to install. It unpacks setup/ into a temp folder, runs
//! it with `--payload <this file>` and the arguments it got, waits, and cleans up.
//! Setup is a separate program because GNU builds load WebView2 through a DLL that has to sit next to the
//! program using it, which a single file can't do.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
fn main() {
    use std::path::Path;
    use std::process::Command;

    use shared::{payload, win};

    let fail = |msg: &str| -> ! {
        win::message_box(shared::SERVER_APP_NAME, msg, win::Icon::Error);
        std::process::exit(1);
    };
    let me = std::env::current_exe().unwrap_or_default();
    let Some(p) = payload::find(&me) else { fail("This setup file is incomplete. Download it again.") };
    let folder = std::env::temp_dir().join(format!("TachiyomiWebServer-setup-{}", std::process::id()));
    let only_setup = |path: &Path| path.starts_with(shared::SETUP_FOLDER);
    if let Err(e) = payload::extract(&me, p, &folder, &only_setup, &|_| {}) {
        let _ = std::fs::remove_dir_all(&folder);
        fail(&e);
    }
    let setup = folder.join(shared::SETUP_FOLDER).join("setup.exe");
    let code = Command::new(&setup)
        .arg("--payload")
        .arg(&me)
        .args(std::env::args_os().skip(1))
        .current_dir(&folder)
        .status()
        .map(|s| s.code().unwrap_or(1))
        .unwrap_or_else(|e| fail(&format!("Could not start setup: {e}")));
    // setup has exited; its files may stay locked for a moment
    for _ in 0..20 {
        if std::fs::remove_dir_all(&folder).is_ok() || !folder.exists() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    std::process::exit(code);
}

#[cfg(not(windows))]
fn main() {
    eprintln!("This is the Windows setup of TachiyomiWeb Server.");
    std::process::exit(1);
}
