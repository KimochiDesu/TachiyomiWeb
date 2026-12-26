//! The manager's settings (server_home()\manager.json) and the places it uses.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub port: u16,
    /// Start the server when the manager opens.
    pub start_on_open: bool,
    /// Closing the window keeps the server running in the tray.
    pub close_to_tray: bool,
    /// Keep the PC from sleeping while the server runs.
    pub keep_awake: bool,
    /// Memory for the extension runner (RUNNER_MEMORY), e.g. 512m.
    pub runner_memory: String,
    /// Nightly backups of the data folder (BACKUPS, BACKUP_KEEP).
    pub backups: bool,
    pub backup_keep: u32,
    /// More environment variables for the server (docs/setup.md lists them), one KEY=value per line.
    pub extra_env: String,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            port: 8080,
            start_on_open: true,
            close_to_tray: true,
            keep_awake: false,
            runner_memory: "512m".into(),
            backups: true,
            backup_keep: 7,
            extra_env: String::new(),
        }
    }
}

impl Config {
    pub fn load() -> Config {
        std::fs::read_to_string(config_file()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
    }

    pub fn save(&self) -> std::io::Result<()> {
        let file = config_file();
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = file.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self).unwrap_or_default())?;
        std::fs::rename(tmp, file)
    }

    /// The server's environment: where its data goes, the bundled Java, and the user's settings.
    pub fn server_env(&self, paths: &Paths) -> BTreeMap<String, String> {
        let mut env = BTreeMap::new();
        for line in self.extra_env.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some((k, v)) = line.split_once('=') {
                let k = k.trim();
                if !k.is_empty() {
                    env.insert(k.to_string(), v.trim().to_string());
                }
            }
        }
        // the settings in the window and the data folder win over the extra lines
        let data = &paths.data;
        env.insert("PORT".into(), self.port.to_string());
        env.insert("USERS_FILE".into(), data.join("users.json").display().to_string());
        env.insert("SYNC_DATA".into(), data.join("sync").display().to_string());
        env.insert("RUNNER_DATA".into(), data.join("runner").display().to_string());
        env.insert("RUNNER_HOME".into(), paths.app.join("runner").join("build").join("install").join("runner").display().to_string());
        if paths.java.is_file() {
            env.insert("RUNNER_JAVA".into(), paths.java.display().to_string());
        }
        if !self.runner_memory.trim().is_empty() {
            env.insert("RUNNER_MEMORY".into(), self.runner_memory.trim().to_string());
        }
        env.insert("BACKUPS".into(), if self.backups { "1" } else { "0" }.into());
        env.insert("BACKUP_KEEP".into(), self.backup_keep.max(1).to_string());
        // the runner listens on a local port of its own (4590 by default); another Tachiyomi Web
        // server on this PC may hold that one, so take a free port unless the extra lines set one
        if !env.contains_key("RUNNER_PORT") {
            if let Some(port) = free_local_port() {
                env.insert("RUNNER_PORT".into(), port.to_string());
            }
        }
        env
    }
}

/// A port nothing on this PC listens on right now, from the range Windows hands out.
fn free_local_port() -> Option<u16> {
    std::net::TcpListener::bind(("127.0.0.1", 0)).and_then(|l| l.local_addr()).map(|a| a.port()).ok()
}

impl Config {}

pub fn config_file() -> PathBuf {
    shared::server_home().join("manager.json")
}

/// The install folder's pieces and the data folder.
pub struct Paths {
    /// The server: server.mjs, server/, dist/, runner/
    pub app: PathBuf,
    pub node: PathBuf,
    pub java: PathBuf,
    /// The server's data: accounts, libraries, extensions, backups
    pub data: PathBuf,
    pub logs: PathBuf,
}

impl Paths {
    pub fn find() -> Paths {
        let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_default();
        // TACHIYOMIWEB_SERVER_APP: run against a checkout of the repository while developing
        let app = std::env::var_os("TACHIYOMIWEB_SERVER_APP").map(PathBuf::from).unwrap_or_else(|| exe_dir.join("app"));
        let node = exe_dir.join("node").join("node.exe");
        let home = shared::server_home();
        Paths {
            app,
            node: if node.is_file() { node } else { PathBuf::from("node.exe") },
            java: exe_dir.join("jre").join("bin").join("java.exe"),
            data: home.join("data"),
            logs: home.join("logs"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths() -> Paths {
        Paths {
            app: PathBuf::from(r"C:\tw\app"),
            node: PathBuf::from(r"C:\tw\node\node.exe"),
            java: PathBuf::from(r"C:\nowhere\java.exe"),
            data: PathBuf::from(r"C:\home\data"),
            logs: PathBuf::from(r"C:\home\logs"),
        }
    }

    #[test]
    fn env_has_data_paths_and_settings() {
        let c = Config { port: 8150, backups: false, ..Config::default() };
        let env = c.server_env(&paths());
        assert_eq!(env["PORT"], "8150");
        assert_eq!(env["USERS_FILE"], r"C:\home\data\users.json");
        assert_eq!(env["SYNC_DATA"], r"C:\home\data\sync");
        assert_eq!(env["RUNNER_DATA"], r"C:\home\data\runner");
        assert_eq!(env["BACKUPS"], "0");
        assert!(!env.contains_key("RUNNER_JAVA"), "no bundled java, so the server looks for one");
    }

    #[test]
    fn extra_lines_are_added_but_cannot_move_the_data() {
        let c = Config { extra_env: "# comment\nUPDATE_CHECK=0\n PORT = 1\nUSERS_FILE=x\nbad line\n=nokey".into(), ..Config::default() };
        let env = c.server_env(&paths());
        assert_eq!(env["UPDATE_CHECK"], "0");
        assert_eq!(env["PORT"], "8080");
        assert_eq!(env["USERS_FILE"], r"C:\home\data\users.json");
        assert!(!env.contains_key(""));
    }

    #[test]
    fn missing_fields_take_defaults() {
        let c: Config = serde_json::from_str(r#"{"port":9000}"#).unwrap();
        assert_eq!(c.port, 9000);
        assert!(c.close_to_tray);
        assert_eq!(c.runner_memory, "512m");
    }
}
