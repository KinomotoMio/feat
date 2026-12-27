//! One trusted handler process per prompt. The editor never supplies a
//! program, arguments, environment variables or MCP server commands.
use agent_client_protocol::{
    Error, Result,
    v1::schema::{SessionId, StopReason},
};
use serde::{Deserialize, Serialize};
use std::{ffi::OsString, path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::watch,
    time::timeout,
};

#[derive(Debug)]
pub struct Handler {
    pub root: PathBuf,
    pub command: Vec<OsString>,
    pub timeout: Duration,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    pub session_id: SessionId,
    pub turn: u64,
    pub cwd: PathBuf,
    pub prompt: String,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Frame {
    Chunk { text: String },
    Failure { error: String },
}

pub fn invalid(message: &str) -> Error {
    Error::invalid_params().data(serde_json::json!({"message":message}))
}

fn failed(message: &str) -> Error {
    Error::internal_error().data(serde_json::json!({"message":message}))
}

impl Handler {
    pub fn parse() -> std::result::Result<Self, String> {
        let usage = "usage: feat-acp [--root DIR] [--timeout-ms MS] -- PROGRAM [ARGS...]";
        let mut args = std::env::args_os().skip(1);
        let mut root = PathBuf::from(".");
        let mut ms = 600_000u32;
        loop {
            match args.next().as_deref().and_then(|s| s.to_str()) {
                Some("--root") => root = args.next().ok_or(usage)?.into(),
                Some("--timeout-ms") => {
                    ms = args
                        .next()
                        .and_then(|s| s.to_str()?.parse().ok())
                        .filter(|&n| n > 0)
                        .ok_or(usage)?
                }
                Some("--") => break,
                _ => return Err(usage.into()),
            }
        }
        let mut command: Vec<_> = args.collect();
        if command.is_empty() {
            return Err(usage.into());
        }
        // Resolve relative paths before switching into the session directory.
        let program = PathBuf::from(&command[0]);
        if program.components().count() > 1 {
            command[0] = program
                .canonicalize()
                .map_err(|e| e.to_string())?
                .into_os_string();
        }
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        if !root.is_dir() {
            return Err("root must be a directory".into());
        }
        Ok(Handler {
            root,
            command,
            timeout: Duration::from_millis(ms.into()),
        })
    }

    pub fn directory(&self, cwd: &std::path::Path) -> Result<PathBuf> {
        if cwd.is_absolute()
            && let Ok(dir) = cwd.canonicalize()
            && dir.is_dir()
            && dir.starts_with(&self.root)
        {
            return Ok(dir);
        }
        Err(invalid(
            "cwd must be an existing absolute directory within the configured root",
        ))
    }

    pub async fn run(
        &self,
        input: Input,
        mut cancel: watch::Receiver<bool>,
        mut emit: impl FnMut(String) -> Result<()>,
    ) -> Result<StopReason> {
        let cwd = self.directory(&input.cwd)?;
        if *cancel.borrow() {
            return Ok(StopReason::Cancelled);
        }
        let mut child = Command::new(&self.command[0])
            .args(&self.command[1..])
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .kill_on_drop(true)
            .spawn()
            .map_err(Error::into_internal_error)?;
        let mut stdin = child.stdin.take().expect("piped stdin");
        let mut output = BufReader::new(child.stdout.take().expect("piped stdout"));

        // stdin stays open as a cancellation signal. A cooperative handler can
        // stop its own work and leave a recoverable journal before exiting.
        let response = tokio::select! {
            biased;
            _ = cancel.changed() => Ok(StopReason::Cancelled),
            _ = tokio::time::sleep(self.timeout) => Err(failed("handler deadline exceeded")),
            result = async {
                let mut request = serde_json::to_vec(&input).map_err(Error::into_internal_error)?;
                request.push(b'\n');
                stdin.write_all(&request).await.map_err(Error::into_internal_error)?;
                let mut line = Vec::new();
                loop {
                    line.clear();
                    let size = (&mut output).take(1024*1024).read_until(b'\n', &mut line).await.map_err(Error::into_internal_error)?;
                    if size == 0 { break; }
                    if !line.ends_with(b"\n") { return Err(failed("incomplete or oversized handler response")); }
                    match serde_json::from_slice(&line).map_err(|_| failed("invalid handler response"))? {
                        Frame::Chunk { text } => emit(text)?,
                        Frame::Failure { error } => return Err(failed(&error)),
                    }
                }
                let status = child.wait().await.map_err(Error::into_internal_error)?;
                if !status.success() { return Err(failed("handler exited unsuccessfully")); }
                Ok(StopReason::EndTurn)
            } => result,
        };
        drop(stdin);
        if !matches!(response, Ok(StopReason::EndTurn))
            && timeout(Duration::from_secs(16), child.wait())
                .await
                .is_err()
        {
            let _ = child.kill().await;
        }
        response
    }
}
