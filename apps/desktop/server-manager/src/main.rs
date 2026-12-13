//! TachiyomiWeb Server for Windows: runs the Tachiyomi Web server on this PC.
//! A window (WebView2) with a first-run wizard, start/stop, status, the addresses to open from phones,
//! the server log, accounts and settings; a tray icon keeps the server running when the window is closed.
//!
//!   TachiyomiWebServer.exe                start (or show the one that is running)
//!   TachiyomiWebServer.exe --background   start in the tray and start the server (used at sign-in)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod accounts;
#[cfg(windows)]
mod app;
#[cfg(windows)]
mod config;
#[cfg(windows)]
mod server;

#[cfg(windows)]
fn main() {
    app::main();
}

#[cfg(not(windows))]
fn main() {
    eprintln!("TachiyomiWeb Server is a Windows program. On other systems run the server with Docker or Node.js: see README.md.");
    std::process::exit(1);
}
