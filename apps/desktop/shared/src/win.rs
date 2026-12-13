//! Small Windows helpers: message boxes, one-instance locks, named events, opening links, running
//! programs hidden or as administrator, the firewall rule and the start-at-sign-in entry.

use std::ffi::OsStr;
use std::io;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE, WAIT_OBJECT_0};
use windows_sys::Win32::System::Threading::{
    CreateEventW, CreateMutexW, GetExitCodeProcess, OpenEventW, OpenMutexW, SetEvent, WaitForMultipleObjects, WaitForSingleObject,
    EVENT_MODIFY_STATE, INFINITE, SYNCHRONIZATION_SYNCHRONIZE,
};
use windows_sys::Win32::UI::Shell::{ShellExecuteExW, ShellExecuteW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    MessageBoxW, IDYES, MB_ICONERROR, MB_ICONINFORMATION, MB_ICONWARNING, MB_OK, MB_SETFOREGROUND, MB_YESNO, SW_HIDE, SW_SHOWNORMAL,
};

/// Process creation flag: no console window for console programs (node, netsh).
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(Some(0)).collect()
}

pub enum Icon {
    Info,
    Warning,
    Error,
}

pub fn message_box(title: &str, text: &str, icon: Icon) {
    let flags = MB_OK
        | MB_SETFOREGROUND
        | match icon {
            Icon::Info => MB_ICONINFORMATION,
            Icon::Warning => MB_ICONWARNING,
            Icon::Error => MB_ICONERROR,
        };
    // SAFETY: both strings are NUL-terminated UTF-16 buffers that outlive the call; no owner window.
    unsafe { MessageBoxW(std::ptr::null_mut(), wide(text).as_ptr(), wide(title).as_ptr(), flags) };
}

pub fn ask_yes_no(title: &str, text: &str) -> bool {
    // SAFETY: as in message_box.
    unsafe {
        MessageBoxW(std::ptr::null_mut(), wide(text).as_ptr(), wide(title).as_ptr(), MB_YESNO | MB_ICONWARNING | MB_SETFOREGROUND) == IDYES
    }
}

/// A named lock held for the life of the process. None if another process holds it already.
pub fn single_instance(name: &str) -> Option<HANDLE> {
    // SAFETY: the name is a NUL-terminated UTF-16 buffer; a null security descriptor means the default.
    let h = unsafe { CreateMutexW(std::ptr::null(), 0, wide(name).as_ptr()) };
    // SAFETY: reads the calling thread's last error, set by CreateMutexW just above.
    let existed = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    if h.is_null() || existed {
        if !h.is_null() {
            // SAFETY: h is a handle this function opened and nothing else uses.
            unsafe { CloseHandle(h) };
        }
        return None;
    }
    Some(h)
}

/// Whether some process holds the named lock.
pub fn lock_held(name: &str) -> bool {
    // SAFETY: the name is a NUL-terminated UTF-16 buffer.
    let h = unsafe { OpenMutexW(SYNCHRONIZATION_SYNCHRONIZE, 0, wide(name).as_ptr()) };
    if h.is_null() {
        return false;
    }
    // SAFETY: h was just opened above and is closed once.
    unsafe { CloseHandle(h) };
    true
}

/// Creates (or opens) an auto-reset named event; usize so it can move between threads.
pub fn create_event(name: &str) -> usize {
    // SAFETY: the name is a NUL-terminated UTF-16 buffer; default security; auto-reset, not signalled.
    unsafe { CreateEventW(std::ptr::null(), 0, 0, wide(name).as_ptr()) as usize }
}

/// Signals a named event another process created. False if there is none.
pub fn signal_event(name: &str) -> bool {
    // SAFETY: the name is a NUL-terminated UTF-16 buffer.
    let h = unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, wide(name).as_ptr()) };
    if h.is_null() {
        return false;
    }
    // SAFETY: h is a valid event handle opened above, closed once after use.
    unsafe {
        SetEvent(h);
        CloseHandle(h);
    }
    true
}

/// Waits on events (from create_event) on a thread of its own, calling `on_signal` with the index of each
/// one that is signalled.
pub fn watch_events(events: Vec<usize>, on_signal: impl Fn(usize) + Send + 'static) {
    std::thread::spawn(move || {
        let handles: Vec<HANDLE> = events.iter().map(|&h| h as HANDLE).collect();
        loop {
            // SAFETY: the handles stay open for the life of the process (never closed).
            let r = unsafe { WaitForMultipleObjects(handles.len() as u32, handles.as_ptr(), 0, INFINITE) };
            let i = r.wrapping_sub(WAIT_OBJECT_0) as usize;
            if i < handles.len() {
                on_signal(i);
            } else {
                return;
            }
        }
    });
}

/// Opens a link or file with its usual program.
pub fn shell_open(target: &str) {
    // SAFETY: NUL-terminated UTF-16 buffers that outlive the call; no owner window.
    unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            wide("open").as_ptr(),
            wide(target).as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
    }
}

/// Runs a program as administrator (Windows asks the user) and waits for it. Err if the user said no.
pub fn run_elevated(exe: &str, args: &str) -> io::Result<u32> {
    let verb = wide("runas");
    let file = wide(exe);
    let params = wide(args);
    // SAFETY: SHELLEXECUTEINFOW is plain data; all-zero is a valid empty value that is filled in below.
    let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask = SEE_MASK_NOCLOSEPROCESS;
    info.lpVerb = verb.as_ptr();
    info.lpFile = file.as_ptr();
    info.lpParameters = params.as_ptr();
    info.nShow = SW_HIDE;
    // SAFETY: info points at buffers that live until the end of this function.
    if unsafe { ShellExecuteExW(&mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut code = 1u32;
    if !info.hProcess.is_null() {
        // SAFETY: hProcess was returned because of SEE_MASK_NOCLOSEPROCESS; waited on, read, and closed once.
        unsafe {
            WaitForSingleObject(info.hProcess, INFINITE);
            GetExitCodeProcess(info.hProcess, &mut code);
            CloseHandle(info.hProcess);
        }
    }
    Ok(code)
}

/// Runs a console program without a window; (success, output).
pub fn run_hidden(exe: &str, args: &[&str]) -> (bool, String) {
    match Command::new(exe).args(args).creation_flags(CREATE_NO_WINDOW).output() {
        Ok(o) => (o.status.success(), String::from_utf8_lossy(&o.stdout).into_owned()),
        Err(e) => (false, e.to_string()),
    }
}

fn netsh() -> String {
    std::env::var("SystemRoot").map(|r| format!(r"{r}\System32\netsh.exe")).unwrap_or_else(|_| "netsh.exe".into())
}

/// Whether the TachiyomiWeb Server firewall rule exists (reading rules needs no administrator).
pub fn firewall_rule_exists() -> bool {
    let name = format!("name={}", crate::FIREWALL_RULE);
    run_hidden(&netsh(), &["advfirewall", "firewall", "show", "rule", &name]).0
}

/// Replaces the firewall rule with one letting other devices on private networks reach `port` of `program`.
/// Asks for administrator permission. Ok(false) if netsh failed, Err if the user said no.
pub fn firewall_allow(port: u16, program: &Path) -> io::Result<bool> {
    let rule = crate::FIREWALL_RULE;
    let program = program.display();
    // cmd runs both steps under one permission prompt; the old rule may not exist, so its result is ignored
    let args = format!(
        "/c netsh advfirewall firewall delete rule name=\"{rule}\" >nul 2>&1 & netsh advfirewall firewall add rule name=\"{rule}\" dir=in action=allow protocol=TCP localport={port} program=\"{program}\" profile=private,domain description=\"Lets phones and other devices on your network open Tachiyomi Web\""
    );
    let cmd = std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into());
    Ok(run_elevated(&cmd, &args)? == 0)
}

/// Removes the firewall rule. Asks for administrator permission.
pub fn firewall_remove() -> io::Result<bool> {
    let args = format!("advfirewall firewall delete rule name=\"{}\"", crate::FIREWALL_RULE);
    Ok(run_elevated(&netsh(), &args)? == 0)
}

/// Starts the manager when the user signs in to Windows (HKCU Run entry), or stops doing so.
pub fn set_autostart(command: Option<&str>) -> io::Result<()> {
    let run = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).create_subkey(crate::RUN_KEY)?.0;
    match command {
        Some(cmd) => run.set_value(crate::RUN_VALUE, &cmd),
        None => match run.delete_value(crate::RUN_VALUE) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            r => r,
        },
    }
}

pub fn autostart_command() -> Option<String> {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(crate::RUN_KEY).ok()?.get_value::<String, _>(crate::RUN_VALUE).ok()
}
