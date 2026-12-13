//! Setup for TachiyomiWeb Server on Windows, and its uninstaller.
//!
//!   TachiyomiWeb-Server-Setup-v<ver>.exe [--quiet] [--dir <folder>] [--no-desktop] [--launch]
//!   uninstall.exe [--quiet] [--delete-data] [--keep-firewall]
//!
//! Setup installs for the current user (no administrator) into %LOCALAPPDATA%\Programs\TachiyomiWeb Server.
//! The setup file is the bootstrap program with a zip appended (shared::payload); the bootstrap unpacks
//! this program into a temp folder and runs it with --payload <setup file>. uninstall.exe is a copy of
//! this program. The server's data lives elsewhere (shared::server_home) and stays unless the user asks.
//! --quiet runs without a window and writes what happened to %TEMP%\TachiyomiWebServer-setup.log.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod steps;
#[cfg(windows)]
mod ui;

#[cfg(windows)]
fn main() {
    ui::main();
}

#[cfg(not(windows))]
fn main() {
    eprintln!("This is the Windows setup of TachiyomiWeb Server.");
    std::process::exit(1);
}
