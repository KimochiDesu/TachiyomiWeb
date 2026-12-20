//! Windows: Reload, Full screen, Open in browser and Change server in the window menu (Alt+Space or
//! right-click the title bar), like the C# app had. Also tells the app when its window comes to the front or
//! leaves it (WM_ACTIVATE: tao's focus events don't come while the web view has the keyboard).

use std::sync::OnceLock;

use tao::event_loop::EventLoopProxy;
use tao::platform::windows::WindowExtWindows;
use tao::window::Window;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::{AppendMenuW, GetSystemMenu, MF_SEPARATOR, MF_STRING, WM_ACTIVATE, WM_SYSCOMMAND};

use crate::{MenuCommand, UserEvent};

const CMD_RELOAD: usize = 0x1010;
const CMD_FULLSCREEN: usize = 0x1020;
const CMD_BROWSER: usize = 0x1030;
const CMD_SERVER: usize = 0x1040;

static PROXY: OnceLock<std::sync::Mutex<EventLoopProxy<UserEvent>>> = OnceLock::new();

pub fn install(window: &Window, proxy: EventLoopProxy<UserEvent>) {
    let _ = PROXY.set(std::sync::Mutex::new(proxy));
    let hwnd = window.hwnd() as HWND;
    // SAFETY: hwnd is the live top-level window; the menu strings are NUL-terminated and copied by Windows;
    // the subclass procedure is a plain function that lives for the whole program.
    unsafe {
        let menu = GetSystemMenu(hwnd, 0);
        AppendMenuW(menu, MF_SEPARATOR, 0, std::ptr::null());
        for (id, text) in [
            (CMD_RELOAD, "Reload\tF5"),
            (CMD_FULLSCREEN, "Full screen\tF11"),
            (CMD_BROWSER, "Open in browser"),
            (CMD_SERVER, "Change server…"),
        ] {
            AppendMenuW(menu, MF_STRING, id, shared::win::wide(text).as_ptr());
        }
        SetWindowSubclass(hwnd, Some(subclass), 1, 0);
    }
}

unsafe extern "system" fn subclass(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, _data: usize) -> LRESULT {
    if msg == WM_ACTIVATE {
        // low word: 0 = deactivated; high word: minimized
        let active = (wparam & 0xFFFF) != 0 && (wparam >> 16) & 0xFFFF == 0;
        if let Some(Ok(p)) = PROXY.get().map(|p| p.lock()) {
            let _ = p.send_event(UserEvent::Active(active));
        }
    }
    if msg == WM_SYSCOMMAND {
        // the low four bits of a system command are Windows' own
        let cmd = match wparam & !0xF {
            CMD_RELOAD => Some(MenuCommand::Reload),
            CMD_FULLSCREEN => Some(MenuCommand::Fullscreen),
            CMD_BROWSER => Some(MenuCommand::Browser),
            CMD_SERVER => Some(MenuCommand::Server),
            _ => None,
        };
        if let Some(c) = cmd {
            if let Some(Ok(p)) = PROXY.get().map(|p| p.lock()) {
                let _ = p.send_event(UserEvent::Menu(c));
            }
            return 0;
        }
    }
    // SAFETY: passes every other message on to the window's own procedure, as subclassing requires.
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}
