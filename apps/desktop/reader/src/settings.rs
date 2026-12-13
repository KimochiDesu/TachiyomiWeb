//! Settings in settings.txt (key=value lines), in the same place and format as the C# Windows app used,
//! so updating keeps the server address and the web view's sign-in:
//!   Windows  %LOCALAPPDATA%\TachiyomiWeb
//!   macOS    ~/Library/Application Support/TachiyomiWeb
//!   Linux    $XDG_CONFIG_HOME/TachiyomiWeb (~/.config/TachiyomiWeb)

use std::path::PathBuf;

pub fn dir() -> PathBuf {
    #[cfg(windows)]
    let base = shared::local_app_data();
    #[cfg(target_os = "macos")]
    let base = home().join("Library").join("Application Support");
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = std::env::var_os("XDG_CONFIG_HOME").filter(|d| !d.is_empty()).map(PathBuf::from).unwrap_or_else(|| home().join(".config"));
    base.join("TachiyomiWeb")
}

#[cfg(unix)]
fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(std::env::temp_dir)
}

fn file() -> PathBuf {
    dir().join("settings.txt")
}

pub fn get(key: &str) -> Option<String> {
    parse(&std::fs::read_to_string(file()).ok()?, key)
}

fn parse(text: &str, key: &str) -> Option<String> {
    text.lines().find_map(|l| l.split_once('=').filter(|(k, _)| *k == key).map(|(_, v)| v.trim_end_matches('\r').to_string()))
}

pub fn set(key: &str, value: &str) {
    let text = std::fs::read_to_string(file()).unwrap_or_default();
    let _ = std::fs::create_dir_all(dir());
    let _ = std::fs::write(file(), update(&text, key, value));
}

fn update(text: &str, key: &str, value: &str) -> String {
    let prefix = format!("{key}=");
    let mut lines: Vec<&str> = text.lines().filter(|l| !l.starts_with(&prefix)).collect();
    let new = format!("{key}={value}");
    lines.push(&new);
    lines.join("\r\n") + "\r\n"
}

/// The window's place in logical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

pub fn bounds() -> (Option<Bounds>, bool) {
    let b = get("bounds").and_then(|b| parse_bounds(&b));
    (b, get("maximized").as_deref() == Some("1"))
}

fn parse_bounds(s: &str) -> Option<Bounds> {
    let p: Vec<f64> = s.split(',').map(|n| n.trim().parse().ok()).collect::<Option<_>>()?;
    match p[..] {
        [x, y, w, h] if w >= 200.0 && h >= 200.0 => Some(Bounds { x, y, w, h }),
        _ => None,
    }
}

pub fn save_bounds(b: &Bounds, maximized: bool) {
    set("bounds", &format!("{},{},{},{}", b.x.round(), b.y.round(), b.w.round(), b.h.round()));
    set("maximized", if maximized { "1" } else { "0" });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_c_sharp_apps_file() {
        let text = "server=https://manga.example.com/\r\nbounds=10,20,1280,860\r\nmaximized=0\r\n";
        assert_eq!(parse(text, "server").as_deref(), Some("https://manga.example.com/"));
        assert_eq!(parse(text, "bounds").and_then(|b| parse_bounds(&b)), Some(Bounds { x: 10.0, y: 20.0, w: 1280.0, h: 860.0 }));
        assert_eq!(parse(text, "missing"), None);
    }

    #[test]
    fn update_replaces_one_key() {
        let t = update("server=a\r\nmaximized=1\r\n", "server", "b");
        assert_eq!(parse(&t, "server").as_deref(), Some("b"));
        assert_eq!(parse(&t, "maximized").as_deref(), Some("1"));
        assert_eq!(t.matches("server=").count(), 1);
    }

    #[test]
    fn bad_bounds_are_ignored() {
        assert_eq!(parse_bounds("1,2,3"), None);
        assert_eq!(parse_bounds("a,b,c,d"), None);
        assert_eq!(parse_bounds("0,0,50,50"), None);
    }
}
