//! Accounts on the server: read from users.json, changed with the server's own tool
//! (`node server/users.mjs`), so the rules (names, password length, admins) stay in one place.

use std::io::Write;
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::config::Paths;

#[derive(Serialize)]
pub struct Account {
    pub name: String,
    pub admin: bool,
    pub created: u64,
}

/// The accounts, sorted by name. Empty when there are none yet.
pub fn list(paths: &Paths) -> Vec<Account> {
    let Ok(text) = std::fs::read_to_string(paths.data.join("users.json")) else { return Vec::new() };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else { return Vec::new() };
    let mut out: Vec<Account> = json
        .get("users")
        .and_then(|u| u.as_object())
        .map(|users| {
            users
                .iter()
                .map(|(name, u)| Account {
                    name: name.clone(),
                    admin: u.get("admin").and_then(|a| a.as_bool()).unwrap_or(false),
                    created: u.get("created").and_then(|c| c.as_u64()).unwrap_or(0),
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// Runs `node server/users.mjs <args>`, giving it `password` on its input when it asks for one.
/// Ok(what it said) or Err(why it refused).
pub fn run(paths: &Paths, args: &[&str], password: Option<&str>) -> Result<String, String> {
    let mut child = Command::new(&paths.node)
        .arg(paths.app.join("server").join("users.mjs"))
        .args(args)
        .current_dir(&paths.app)
        .env("USERS_FILE", paths.data.join("users.json"))
        .env("SYNC_DATA", paths.data.join("sync"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(shared::win::CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Could not run the server's Node.js ({}): {e}", paths.node.display()))?;
    if let Some(mut stdin) = child.stdin.take() {
        // piped input: the tool reads the first line as the password; closing it ends the input
        let _ = stdin.write_all(format!("{}\n", password.unwrap_or("")).as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if out.status.success() {
        Ok(stdout)
    } else if !stderr.is_empty() {
        Err(stderr.lines().last().unwrap_or_default().to_string())
    } else {
        Err(format!("It didn't work (exit code {:?})", out.status.code()))
    }
}
