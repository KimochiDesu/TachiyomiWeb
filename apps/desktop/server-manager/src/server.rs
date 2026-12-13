//! Runs the Tachiyomi Web server (`node server.mjs`) inside a Windows job object, so the server and the
//! extension runner it starts (Java) always stop together, even if the manager itself is killed.

use std::collections::VecDeque;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use windows_sys::Win32::Foundation::CloseHandle;
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

use crate::config::{Config, Paths};

#[derive(Clone, Debug, PartialEq)]
pub enum Status {
    Stopped,
    Starting,
    Running,
    Stopping,
    Failed(String),
}

impl Status {
    pub fn name(&self) -> &'static str {
        match self {
            Status::Stopped => "stopped",
            Status::Starting => "starting",
            Status::Running => "running",
            Status::Stopping => "stopping",
            Status::Failed(_) => "failed",
        }
    }
    pub fn is_active(&self) -> bool {
        matches!(self, Status::Starting | Status::Running | Status::Stopping)
    }
}

/// What the server's output and exit become; `run` is the start they belong to.
pub enum Output {
    Line { run: u64, line: String },
    Exited { run: u64, code: Option<i32> },
}

pub struct Server {
    pub status: Status,
    /// The extension runner: "off", "starting", "ready" or "slow" (no word from it for a while).
    pub runner: &'static str,
    pub started: Option<Instant>,
    pub port: u16,
    job: usize,
    run: u64,
    pub log: VecDeque<String>,
    log_file: Arc<Mutex<Option<File>>>,
}

const LOG_LINES: usize = 2000;

impl Server {
    pub fn new() -> Server {
        Server {
            status: Status::Stopped,
            runner: "off",
            started: None,
            port: 0,
            job: 0,
            run: 0,
            log: VecDeque::new(),
            log_file: Arc::new(Mutex::new(None)),
        }
    }

    /// Starts the server; its output and exit come back through `send`.
    pub fn start(&mut self, config: &Config, paths: &Paths, send: impl Fn(Output) + Send + Sync + Clone + 'static) {
        if self.status.is_active() {
            return;
        }
        self.run += 1;
        let run = self.run;
        self.port = config.port;
        self.runner = "off";
        self.started = None;
        if !paths.app.join("server.mjs").is_file() {
            return self.fail(format!("The server's files are missing from {}. Install TachiyomiWeb Server again.", paths.app.display()));
        }
        // a clearer message than the server's own when the port is taken
        if let Err(e) = std::net::TcpListener::bind(("0.0.0.0", config.port)) {
            return self.fail(format!(
                "Port {} is already in use by another program ({}). Pick another port in Settings, or close that program.",
                config.port,
                e.kind()
            ));
        }
        self.open_log(paths);
        self.note(&format!("Starting the server on port {}", config.port));

        let mut cmd = Command::new(&paths.node);
        cmd.arg("server.mjs")
            .current_dir(&paths.app)
            .envs(config.server_env(paths))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(shared::win::CREATE_NO_WINDOW);
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => return self.fail(format!("Could not start Node.js ({}): {e}", paths.node.display())),
        };
        self.job = new_job();
        if self.job != 0 {
            // SAFETY: the job handle was created by new_job and the process handle belongs to the live child.
            unsafe { AssignProcessToJobObject(self.job as _, child.as_raw_handle() as _) };
        }
        self.status = Status::Starting;
        self.runner = "starting";
        self.started = Some(Instant::now());

        for stream in [
            child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
            child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
        ]
        .into_iter()
        .flatten()
        {
            let send = send.clone();
            let file = self.log_file.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(stream).lines() {
                    let Ok(line) = line else { break };
                    if let Ok(mut f) = file.lock() {
                        if let Some(f) = f.as_mut() {
                            let _ = writeln!(f, "{line}");
                        }
                    }
                    send(Output::Line { run, line });
                }
            });
        }
        std::thread::spawn(move || {
            let code = child.wait().ok().and_then(|s| s.code());
            send(Output::Exited { run, code });
        });
    }

    /// Stops the server and the extension runner.
    pub fn stop(&mut self) {
        if !self.status.is_active() {
            return;
        }
        self.status = Status::Stopping;
        self.note("Stopping the server");
        self.kill();
    }

    fn kill(&mut self) {
        if self.job != 0 {
            // SAFETY: self.job is a job handle from new_job; terminated and closed once, then forgotten.
            unsafe {
                TerminateJobObject(self.job as _, 0);
                CloseHandle(self.job as _);
            }
            self.job = 0;
        }
    }

    /// Handles the server's output. True if the status changed.
    pub fn handle(&mut self, out: Output) -> bool {
        match out {
            Output::Line { run, line } => {
                if run != self.run {
                    return false;
                }
                let before = (self.status.clone(), self.runner);
                if line.contains("Tachiyomi Web running at") && self.status == Status::Starting {
                    self.status = Status::Running;
                }
                if line.contains("RUNNER_READY") {
                    self.runner = "ready";
                }
                if line.contains("EADDRINUSE") {
                    self.status =
                        Status::Failed(format!("Port {} is already in use by another program. Pick another port in Settings.", self.port));
                }
                self.push(line);
                before != (self.status.clone(), self.runner)
            }
            Output::Exited { run, code } => {
                if run != self.run {
                    return false;
                }
                self.kill();
                self.runner = "off";
                self.started = None;
                match self.status {
                    Status::Stopping => {
                        self.status = Status::Stopped;
                        self.note("The server stopped");
                    }
                    Status::Failed(_) => {}
                    _ => {
                        let code = code.map(|c| c.to_string()).unwrap_or_else(|| "none".into());
                        self.fail(format!("The server stopped by itself (exit code {code}). The log below says why."));
                    }
                }
                true
            }
        }
    }

    /// Call now and then: notices an extension runner that never said it was ready.
    pub fn tick(&mut self) -> bool {
        if self.runner == "starting" && self.started.is_some_and(|t| t.elapsed().as_secs() > 120) {
            self.runner = "slow";
            return true;
        }
        false
    }

    fn fail(&mut self, why: String) {
        self.note(&why);
        self.status = Status::Failed(why);
    }

    fn note(&mut self, text: &str) {
        let line = format!("— {text}");
        if let Ok(mut f) = self.log_file.lock() {
            if let Some(f) = f.as_mut() {
                let _ = writeln!(f, "{line}");
            }
        }
        self.push(line);
    }

    fn push(&mut self, line: String) {
        if self.log.len() >= LOG_LINES {
            self.log.pop_front();
        }
        self.log.push_back(line);
    }

    /// logs\server.log for this start; the one before is kept as server.old.log.
    fn open_log(&mut self, paths: &Paths) {
        let _ = std::fs::create_dir_all(&paths.logs);
        let file = paths.logs.join("server.log");
        let _ = std::fs::rename(&file, paths.logs.join("server.old.log"));
        if let Ok(mut f) = self.log_file.lock() {
            *f = File::create(file).ok();
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.kill();
    }
}

/// A job object whose processes all end when its last handle closes. 0 if Windows refused.
fn new_job() -> usize {
    // SAFETY: a null name and default security create a fresh unnamed job.
    let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if job.is_null() {
        return 0;
    }
    // SAFETY: the structure is plain data, zeroed then filled; the size passed matches its type.
    unsafe {
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const _,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
    }
    job as usize
}
