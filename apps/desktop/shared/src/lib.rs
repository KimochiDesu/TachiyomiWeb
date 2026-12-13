//! Pieces the desktop programs share: names and places of TachiyomiWeb Server, the look of their windows,
//! the app icon, and small Windows helpers.

use std::path::PathBuf;

#[cfg(windows)]
pub mod payload;
#[cfg(windows)]
pub mod win;

/// The version of Tachiyomi Web these programs were built for (package.json, passed in by the build script).
pub const VERSION: &str = match option_env!("TW_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};

/// Shown in windows, shortcuts and Apps & features.
pub const SERVER_APP_NAME: &str = "TachiyomiWeb Server";
/// The server manager's file name in the install folder.
pub const MANAGER_EXE: &str = "TachiyomiWebServer.exe";
pub const UNINSTALL_EXE: &str = "uninstall.exe";
/// What setup puts in the install folder; uninstall removes only these.
pub const INSTALLED_ITEMS: &[&str] = &["app", "node", "jre", MANAGER_EXE, UNINSTALL_EXE, WEBVIEW2_LOADER];
/// Programs built with the GNU toolchain load WebView2 through this DLL, which travels next to them
/// (MSVC builds have it built in).
pub const WEBVIEW2_LOADER: &str = "WebView2Loader.dll";
/// The payload folder holding setup's own window program, unpacked by the bootstrap and never installed.
pub const SETUP_FOLDER: &str = "setup";
/// HKCU: Apps & features entry.
pub const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\TachiyomiWebServer";
/// HKCU: programs started at sign-in.
pub const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
pub const RUN_VALUE: &str = "TachiyomiWeb Server";
/// The Windows Firewall rule the manager can add (one rule, for the port in use).
pub const FIREWALL_RULE: &str = "TachiyomiWeb Server";
/// Held by the running server manager, so only one runs.
pub const MANAGER_MUTEX: &str = "Local\\TachiyomiWebServer.Manager";
/// Set by a second start of the manager: the running one shows its window.
pub const SHOW_EVENT: &str = "Local\\TachiyomiWebServer.Show";
/// Set by setup and uninstall: the running manager stops the server and quits.
pub const QUIT_EVENT: &str = "Local\\TachiyomiWebServer.Quit";

/// Where the server manager keeps its settings, logs and the server's data:
/// %LOCALAPPDATA%\TachiyomiWeb Server (TACHIYOMIWEB_SERVER_HOME overrides it, for tests).
/// Updates and uninstall leave it alone unless the user asks uninstall to delete it.
pub fn server_home() -> PathBuf {
    if let Some(dir) = std::env::var_os("TACHIYOMIWEB_SERVER_HOME").filter(|d| !d.is_empty()) {
        return PathBuf::from(dir);
    }
    local_app_data().join(SERVER_APP_NAME)
}

/// %LOCALAPPDATA%\Programs\TachiyomiWeb Server: a per-user install, no administrator needed.
pub fn default_install_dir() -> PathBuf {
    local_app_data().join("Programs").join(SERVER_APP_NAME)
}

pub fn local_app_data() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir)
}

/// The look shared by the programs' pages (dark, like the website).
pub const CSS: &str = include_str!("ui.css");

/// The app icon as a PNG data URL, for pages.
pub fn icon_data_url() -> String {
    format!("data:image/png;base64,{}", base64(ICON_128))
}

pub const ICON_32: &[u8] = include_bytes!("../../../icons/ico32.png");
pub const ICON_64: &[u8] = include_bytes!("../../../icons/ico64.png");
pub const ICON_128: &[u8] = include_bytes!("../../../icons/ico128.png");
pub const ICON_256: &[u8] = include_bytes!("../../../icons/ico256.png");

/// Decodes one of the icon PNGs to RGBA pixels: (pixels, width, height).
pub fn icon_rgba(png_bytes: &[u8]) -> Option<(Vec<u8>, u32, u32)> {
    let mut decoder = png::Decoder::new(png_bytes);
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).ok()?;
    buf.truncate(info.buffer_size());
    let rgba = match info.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::Rgb => buf.chunks(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => buf.chunks(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        png::ColorType::Grayscale => buf.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return None,
    };
    Some((rgba, info.width, info.height))
}

pub fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// Text made safe to put inside HTML.
pub fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_known_values() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn icons_decode() {
        let (px, w, h) = icon_rgba(ICON_32).expect("icon decodes");
        assert_eq!((w, h), (32, 32));
        assert_eq!(px.len(), 32 * 32 * 4);
    }

    #[test]
    fn escapes_html() {
        assert_eq!(html_escape("<a href=\"x\">&'"), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
    }
}
