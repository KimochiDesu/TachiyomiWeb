//! Puts the app icon (from PNG images) and a manifest into a Windows program, after it is built:
//!   stamp <program.exe> <manifest.xml> <icon.png>...
//! The GNU and MSVC Rust toolchains both build plain programs; this adds the resources Windows shows
//! (Explorer's icon, the taskbar) and reads (run as the user, DPI awareness), with Windows' own API.

#[cfg(windows)]
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 3 {
        eprintln!("Usage: stamp <program.exe> <manifest.xml> <icon.png>...");
        std::process::exit(2);
    }
    if let Err(e) = stamp(&args[0], &args[1], &args[2..]) {
        eprintln!("stamp: {e}");
        std::process::exit(1);
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("stamp only runs on Windows");
    std::process::exit(1);
}

/// Width and height of a PNG, from its header.
fn png_size(data: &[u8]) -> Option<(u32, u32)> {
    if data.len() < 24 || &data[..8] != b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    let w = u32::from_be_bytes(data[16..20].try_into().ok()?);
    let h = u32::from_be_bytes(data[20..24].try_into().ok()?);
    Some((w, h))
}

/// The RT_GROUP_ICON resource: a directory of the icon images, which are RT_ICON resources 1..n.
fn group_icon(sizes: &[(u32, u32, usize)]) -> Vec<u8> {
    let mut g = Vec::new();
    g.extend_from_slice(&0u16.to_le_bytes()); // reserved
    g.extend_from_slice(&1u16.to_le_bytes()); // type: icon
    g.extend_from_slice(&(sizes.len() as u16).to_le_bytes());
    for (i, &(w, h, len)) in sizes.iter().enumerate() {
        g.push(if w >= 256 { 0 } else { w as u8 });
        g.push(if h >= 256 { 0 } else { h as u8 });
        g.push(0); // colours
        g.push(0); // reserved
        g.extend_from_slice(&1u16.to_le_bytes()); // planes
        g.extend_from_slice(&32u16.to_le_bytes()); // bits per pixel
        g.extend_from_slice(&(len as u32).to_le_bytes());
        g.extend_from_slice(&(i as u16 + 1).to_le_bytes()); // RT_ICON id
    }
    g
}

#[cfg(windows)]
fn stamp(exe: &str, manifest: &str, pngs: &[String]) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::LibraryLoader::{BeginUpdateResourceW, EndUpdateResourceW, UpdateResourceW};

    let wide: Vec<u16> = std::ffi::OsStr::new(exe).encode_wide().chain(Some(0)).collect();
    let manifest = std::fs::read(manifest).map_err(|e| format!("{manifest}: {e}"))?;
    let mut images = Vec::new();
    for p in pngs {
        let data = std::fs::read(p).map_err(|e| format!("{p}: {e}"))?;
        let (w, h) = png_size(&data).ok_or_else(|| format!("{p} is not a PNG"))?;
        images.push((w, h, data));
    }
    let group = group_icon(&images.iter().map(|(w, h, d)| (*w, *h, d.len())).collect::<Vec<_>>());

    const RT_ICON: u16 = 3;
    const RT_GROUP_ICON: u16 = 14;
    const RT_MANIFEST: u16 = 24;
    const LANG_NEUTRAL: u16 = 0;
    // SAFETY: the path is NUL-terminated; every buffer passed to UpdateResourceW outlives the call, and the
    // MAKEINTRESOURCE-style type and name ids are small integers cast to pointers, as the API expects.
    unsafe {
        let h = BeginUpdateResourceW(wide.as_ptr(), 0);
        if h.is_null() {
            return Err(format!("can't open {exe}: {}", std::io::Error::last_os_error()));
        }
        let mut ok = true;
        for (i, (_, _, data)) in images.iter().enumerate() {
            ok &= UpdateResourceW(h, RT_ICON as usize as _, (i + 1) as _, LANG_NEUTRAL, data.as_ptr() as _, data.len() as u32) != 0;
        }
        ok &= UpdateResourceW(h, RT_GROUP_ICON as usize as _, 1 as _, LANG_NEUTRAL, group.as_ptr() as _, group.len() as u32) != 0;
        ok &= UpdateResourceW(h, RT_MANIFEST as usize as _, 1 as _, LANG_NEUTRAL, manifest.as_ptr() as _, manifest.len() as u32) != 0;
        if EndUpdateResourceW(h, if ok { 0 } else { 1 }) == 0 || !ok {
            return Err(format!("can't write the resources of {exe}: {}", std::io::Error::last_os_error()));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_png_size() {
        let mut d = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        d.extend_from_slice(&256u32.to_be_bytes());
        d.extend_from_slice(&48u32.to_be_bytes());
        assert_eq!(png_size(&d), Some((256, 48)));
        assert_eq!(png_size(b"GIF89a"), None);
    }

    #[test]
    fn group_icon_lists_each_image() {
        let g = group_icon(&[(16, 16, 100), (256, 256, 5000)]);
        assert_eq!(g.len(), 6 + 2 * 14);
        assert_eq!(&g[4..6], &2u16.to_le_bytes());
        assert_eq!(g[6], 16);
        assert_eq!(g[20], 0, "256 px is written as 0");
        assert_eq!(&g[18..20], &1u16.to_le_bytes());
        assert_eq!(&g[32..34], &2u16.to_le_bytes());
    }
}
