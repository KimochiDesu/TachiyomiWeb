//! The files setup installs travel inside the setup file itself: the build appends a zip and a footer to
//! the bootstrap program.
//!   [bootstrap.exe][zip][MAGIC (8 bytes)][zip offset (u64 LE)][zip length (u64 LE)]
//! The zip holds setup/ (setup's window program, which the bootstrap unpacks and runs) and the files to install.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

pub const MAGIC: &[u8; 8] = b"TWSETUP\x01";
pub const FOOTER: u64 = 24;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Payload {
    pub offset: u64,
    pub len: u64,
}

/// Finds the zip at the end of `exe`, if it has one.
pub fn find(exe: &Path) -> Option<Payload> {
    let mut f = File::open(exe).ok()?;
    let size = f.metadata().ok()?.len();
    if size < FOOTER {
        return None;
    }
    f.seek(SeekFrom::Start(size - FOOTER)).ok()?;
    let mut footer = [0u8; FOOTER as usize];
    f.read_exact(&mut footer).ok()?;
    parse_footer(&footer, size)
}

fn parse_footer(footer: &[u8; FOOTER as usize], file_size: u64) -> Option<Payload> {
    if &footer[..8] != MAGIC {
        return None;
    }
    let offset = u64::from_le_bytes(footer[8..16].try_into().ok()?);
    let len = u64::from_le_bytes(footer[16..24].try_into().ok()?);
    (offset.checked_add(len)?.checked_add(FOOTER)? == file_size).then_some(Payload { offset, len })
}

/// A part of a file, read as if it were the whole file (the zip reader seeks inside it).
pub struct Slice {
    file: File,
    start: u64,
    len: u64,
    pos: u64,
}

impl Slice {
    pub fn open(path: &Path, p: Payload) -> io::Result<Slice> {
        let mut file = File::open(path)?;
        file.seek(SeekFrom::Start(p.offset))?;
        Ok(Slice { file, start: p.offset, len: p.len, pos: 0 })
    }
}

impl Read for Slice {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let left = self.len.saturating_sub(self.pos);
        let n = buf.len().min(usize::try_from(left).unwrap_or(usize::MAX));
        if n == 0 {
            return Ok(0);
        }
        let n = self.file.read(&mut buf[..n])?;
        self.pos += n as u64;
        Ok(n)
    }
}

impl Seek for Slice {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let pos = match to {
            SeekFrom::Start(p) => Some(p),
            SeekFrom::End(d) => self.len.checked_add_signed(d),
            SeekFrom::Current(d) => self.pos.checked_add_signed(d),
        }
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "seek outside the payload"))?;
        self.file.seek(SeekFrom::Start(self.start + pos))?;
        self.pos = pos;
        Ok(pos)
    }
}

/// Unpacks the entries of the payload that `wanted` accepts (by their path in the zip) into `dir`,
/// calling `progress` with the share done (0..1).
pub fn extract(exe: &Path, p: Payload, dir: &Path, wanted: &dyn Fn(&Path) -> bool, progress: &dyn Fn(f64)) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(Slice::open(exe, p).map_err(|e| e.to_string())?)
        .map_err(|e| format!("The setup file is damaged: {e}. Download it again."))?;
    let total: u64 = (0..zip.len())
        .filter_map(|i| zip.by_index_raw(i).ok().filter(|f| f.enclosed_name().is_some_and(|n| wanted(&n))).map(|f| f.size()))
        .sum::<u64>()
        .max(1);
    let mut done = 0u64;
    let mut last = 0.0;
    let mut buf = vec![0u8; 1 << 16];
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| format!("The setup file is damaged: {e}. Download it again."))?;
        // a name that would leave the install folder is refused
        let Some(rel) = entry.enclosed_name() else { return Err(format!("The setup file has a bad entry: {:?}", entry.name())) };
        if !wanted(&rel) {
            continue;
        }
        let out: PathBuf = dir.join(rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| format!("{}: {e}", out.display()))?;
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
        }
        let mut f = File::create(&out).map_err(|e| format!("Could not write {}: {e}", out.display()))?;
        loop {
            let n = entry.read(&mut buf).map_err(|e| format!("The setup file is damaged: {e}. Download it again."))?;
            if n == 0 {
                break;
            }
            io::Write::write_all(&mut f, &buf[..n]).map_err(|e| format!("Could not write {}: {e}", out.display()))?;
            done += n as u64;
            let share = done as f64 / total as f64;
            if share - last > 0.005 {
                last = share;
                progress(share);
            }
        }
    }
    progress(1.0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn footer(offset: u64, len: u64) -> [u8; 24] {
        let mut f = [0u8; 24];
        f[..8].copy_from_slice(MAGIC);
        f[8..16].copy_from_slice(&offset.to_le_bytes());
        f[16..24].copy_from_slice(&len.to_le_bytes());
        f
    }

    #[test]
    fn footer_must_match_the_file() {
        assert_eq!(parse_footer(&footer(100, 50), 174), Some(Payload { offset: 100, len: 50 }));
        assert_eq!(parse_footer(&footer(100, 50), 175), None);
        assert_eq!(parse_footer(&footer(u64::MAX, 50), 175), None);
        let mut bad = footer(100, 50);
        bad[0] = b'X';
        assert_eq!(parse_footer(&bad, 174), None);
    }

    #[test]
    fn slice_reads_and_seeks_inside_its_part() {
        let dir = std::env::temp_dir().join(format!("tws-slice-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("f.bin");
        std::fs::write(&path, b"HEADERpayload!TRAILER").unwrap();
        let mut s = Slice::open(&path, Payload { offset: 6, len: 8 }).unwrap();
        let mut all = String::new();
        s.read_to_string(&mut all).unwrap();
        assert_eq!(all, "payload!");
        assert_eq!(s.seek(SeekFrom::End(-1)).unwrap(), 7);
        let mut one = [0u8; 4];
        assert_eq!(s.read(&mut one).unwrap(), 1);
        assert_eq!(one[0], b'!');
        assert!(s.seek(SeekFrom::Current(-100)).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
