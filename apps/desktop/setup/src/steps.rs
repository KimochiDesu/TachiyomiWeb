//! What installing and uninstalling do.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use shared::win;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

use shared::payload::{self, Payload};

pub struct InstallOptions {
    pub dir: PathBuf,
    pub desktop: bool,
}

/// The folder to install into when the user picked `chosen`: a folder of its own inside it, unless it
/// already is one (so uninstalling never touches other files).
pub fn install_dir_for(chosen: &Path) -> PathBuf {
    let own =
        chosen.file_name().is_some_and(|n| n.eq_ignore_ascii_case(shared::SERVER_APP_NAME)) || chosen.join(shared::MANAGER_EXE).is_file();
    if own {
        chosen.to_path_buf()
    } else {
        chosen.join(shared::SERVER_APP_NAME)
    }
}

/// Where an earlier install is, from Apps & features.
pub fn existing_install() -> Option<PathBuf> {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(shared::UNINSTALL_KEY).ok()?;
    let dir: String = key.get_value("InstallLocation").ok()?;
    let dir = PathBuf::from(dir);
    dir.join(shared::MANAGER_EXE).is_file().then_some(dir)
}

/// Asks a running server manager to stop the server and quit, and waits for it.
pub fn close_manager() -> Result<(), String> {
    if !win::lock_held(shared::MANAGER_MUTEX) {
        return Ok(());
    }
    win::signal_event(shared::QUIT_EVENT);
    let start = Instant::now();
    while win::lock_held(shared::MANAGER_MUTEX) {
        if start.elapsed() > Duration::from_secs(20) {
            return Err("TachiyomiWeb Server is still running. Quit it from its tray icon, then try again.".into());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    // give Windows a moment to release the files of the stopped server
    std::thread::sleep(Duration::from_millis(500));
    Ok(())
}

/// Deletes a file or folder, trying again for a few seconds while something still has it open.
fn remove(path: &Path) -> Result<(), String> {
    let start = Instant::now();
    loop {
        let r = if path.is_dir() { std::fs::remove_dir_all(path) } else { std::fs::remove_file(path) };
        match r {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) if start.elapsed() > Duration::from_secs(8) => return Err(format!("Could not delete {}: {e}", path.display())),
            Err(_) => std::thread::sleep(Duration::from_millis(300)),
        }
    }
}

/// Deletes `files`, and then `dir` if it is empty, a few seconds after this program exits.
fn remove_later(files: &[PathBuf], dir: &Path) {
    use std::os::windows::process::CommandExt;
    let del: String = files.iter().map(|f| format!("del /f /q \"{}\" & ", f.display())).collect();
    let cmd = std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into());
    let _ = std::process::Command::new(cmd)
        .raw_arg(format!("/c ping 127.0.0.1 -n 6 >nul & {del}rd \"{}\"", dir.display()))
        .current_dir(std::env::temp_dir())
        .creation_flags(win::CREATE_NO_WINDOW)
        .spawn();
}

/// Installs from the setup file `setup_file` (its payload `payload`).
pub fn install(setup_file: &Path, payload: Payload, opts: &InstallOptions, progress: &dyn Fn(f64, &str)) -> Result<(), String> {
    let dir = &opts.dir;
    progress(0.0, "Closing TachiyomiWeb Server if it's running…");
    close_manager()?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;

    progress(0.02, "Removing the old version…");
    for item in shared::INSTALLED_ITEMS {
        remove(&dir.join(item))?;
    }

    progress(0.04, "Copying files…");
    let not_setup = |p: &Path| !p.starts_with(shared::SETUP_FOLDER);
    payload::extract(setup_file, payload, dir, &not_setup, &|share| progress(0.04 + share * 0.9, "Copying files…"))?;
    if !dir.join(shared::MANAGER_EXE).is_file() {
        return Err("The setup file is incomplete. Download it again.".into());
    }

    progress(0.95, "Adding shortcuts…");
    // the uninstaller is this program (it needs the WebView2 loader next to it on GNU builds, which the
    // payload put in the install folder for the server manager)
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    std::fs::copy(&me, dir.join(shared::UNINSTALL_EXE)).map_err(|e| format!("Could not write the uninstaller: {e}"))?;

    let manager = dir.join(shared::MANAGER_EXE);
    shortcut(&start_menu_shortcut(), &manager, dir)?;
    let desktop = desktop_shortcut();
    if opts.desktop {
        if let Some(d) = &desktop {
            shortcut(d, &manager, dir)?;
        }
    } else if let Some(d) = &desktop {
        let _ = std::fs::remove_file(d);
    }

    progress(0.98, "Registering…");
    register(dir).map_err(|e| format!("Could not add TachiyomiWeb Server to Apps & features: {e}"))?;
    progress(1.0, "Done");
    Ok(())
}

fn register(dir: &Path) -> std::io::Result<()> {
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(shared::UNINSTALL_KEY)?;
    let uninstall = dir.join(shared::UNINSTALL_EXE);
    key.set_value("DisplayName", &shared::SERVER_APP_NAME)?;
    key.set_value("DisplayVersion", &shared::VERSION)?;
    key.set_value("Publisher", &"Tachiyomi Web")?;
    key.set_value("URLInfoAbout", &"https://github.com/KimochiDesu/TachiyomiWeb")?;
    key.set_value("DisplayIcon", &dir.join(shared::MANAGER_EXE).display().to_string())?;
    key.set_value("InstallLocation", &dir.display().to_string())?;
    key.set_value("UninstallString", &format!("\"{}\"", uninstall.display()))?;
    key.set_value("QuietUninstallString", &format!("\"{}\" --quiet", uninstall.display()))?;
    key.set_value("NoModify", &1u32)?;
    key.set_value("NoRepair", &1u32)?;
    key.set_value("EstimatedSize", &u32::try_from(folder_size(dir) / 1024).unwrap_or(u32::MAX))?;
    Ok(())
}

fn folder_size(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .map(|d| {
            d.flatten()
                .map(|e| match e.metadata() {
                    Ok(m) if m.is_dir() => folder_size(&e.path()),
                    Ok(m) => m.len(),
                    Err(_) => 0,
                })
                .sum()
        })
        .unwrap_or(0)
}

fn shortcut(lnk: &Path, target: &Path, dir: &Path) -> Result<(), String> {
    if let Some(parent) = lnk.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut s = mslnk::ShellLink::new(target).map_err(|e| format!("Could not make a shortcut: {e:?}"))?;
    s.set_working_dir(Some(dir.display().to_string()));
    s.set_icon_location(Some(target.display().to_string()));
    s.set_name(Some("Run your Tachiyomi Web server".into()));
    s.create_lnk(lnk).map_err(|e| format!("Could not make the shortcut {}: {e:?}", lnk.display()))
}

pub fn start_menu_shortcut() -> PathBuf {
    let roaming = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_default();
    roaming.join(r"Microsoft\Windows\Start Menu\Programs").join(format!("{}.lnk", shared::SERVER_APP_NAME))
}

/// The user's desktop (which may be in OneDrive), from Windows.
pub fn desktop_shortcut() -> Option<PathBuf> {
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::UI::Shell::{FOLDERID_Desktop, SHGetKnownFolderPath};
    let mut p: *mut u16 = std::ptr::null_mut();
    // SAFETY: on success Windows gives a NUL-terminated string that must be freed with CoTaskMemFree,
    // which happens below after it is copied; on failure p stays null (and is freed as null, a no-op).
    unsafe {
        let ok = SHGetKnownFolderPath(&FOLDERID_Desktop, 0, std::ptr::null_mut(), &mut p) == 0;
        let path = if ok && !p.is_null() {
            let len = (0..).take_while(|&i| *p.add(i) != 0).count();
            Some(PathBuf::from(String::from_utf16_lossy(std::slice::from_raw_parts(p, len))))
        } else {
            None
        };
        CoTaskMemFree(p as _);
        path.map(|d| d.join(format!("{}.lnk", shared::SERVER_APP_NAME)))
    }
}

pub struct UninstallOptions {
    pub dir: PathBuf,
    pub delete_data: bool,
    pub remove_firewall: bool,
}

pub fn uninstall(opts: &UninstallOptions, progress: &dyn Fn(f64, &str)) -> Result<Vec<String>, String> {
    let mut notes = Vec::new();
    progress(0.05, "Stopping TachiyomiWeb Server…");
    close_manager()?;
    // start at sign-in: only an entry that starts this install
    if win::autostart_command().is_some_and(|c| c.to_lowercase().contains(&opts.dir.display().to_string().to_lowercase())) {
        let _ = win::set_autostart(None);
    }
    if opts.remove_firewall && win::firewall_rule_exists() {
        progress(0.15, "Removing the firewall rule…");
        if !matches!(win::firewall_remove(), Ok(true)) {
            notes.push(format!("The Windows Firewall rule \"{}\" is still there: Windows didn't get permission.", shared::FIREWALL_RULE));
        }
    }

    progress(0.3, "Removing files…");
    for lnk in [Some(start_menu_shortcut()), desktop_shortcut()].into_iter().flatten() {
        let _ = std::fs::remove_file(lnk);
    }
    let mut in_use = Vec::new();
    for item in shared::INSTALLED_ITEMS {
        let path = opts.dir.join(item);
        // a quiet uninstall's caller waits on the uninstall.exe it started (this one runs from a copy in
        // the temp folder): that file goes once the caller has exited
        let callers = [shared::UNINSTALL_EXE, shared::WEBVIEW2_LOADER];
        if callers.contains(item) && path.is_file() && std::fs::remove_file(&path).is_err() {
            in_use.push(path);
            continue;
        }
        remove(&path)?;
    }
    if !in_use.is_empty() {
        remove_later(&in_use, &opts.dir);
    }
    // the folder itself, if nothing else is in it
    let _ = std::fs::remove_dir(&opts.dir);
    let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(shared::UNINSTALL_KEY);

    if opts.delete_data {
        progress(0.7, "Deleting your data…");
        remove(&shared::server_home())?;
    } else {
        notes.push(format!("Your data is still in {}.", shared::server_home().display()));
    }
    progress(1.0, "Done");
    Ok(notes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_into_a_folder_of_its_own() {
        assert_eq!(install_dir_for(Path::new(r"C:\Apps")), PathBuf::from(r"C:\Apps\TachiyomiWeb Server"));
        assert_eq!(install_dir_for(Path::new(r"C:\Apps\TachiyomiWeb Server")), PathBuf::from(r"C:\Apps\TachiyomiWeb Server"));
        assert_eq!(install_dir_for(Path::new(r"C:\Apps\tachiyomiweb server")), PathBuf::from(r"C:\Apps\tachiyomiweb server"));
    }
}
