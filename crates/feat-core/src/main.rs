//! The host protocol is deliberately separate from the much smaller MCP surface.
//! Both transports reserve stdout for line-delimited JSON.
mod mcp;
use feat_core::{Error, Grant, Query, Result, Space};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    env,
    io::{self, BufRead, Read, Write},
    path::PathBuf,
    process::ExitCode,
};

const HELP: &str = "feat-core host <space-dir>   Host requests on stdin (NDJSON)
feat-core mcp <space-dir>    Member tools on stdio (requires FEAT_SPACE_TOKEN)
feat-core trace <space-dir>  Export the journal (NDJSON)";

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(Error::Io(e)) if e.kind() == io::ErrorKind::BrokenPipe => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("feat-core: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let cmd = args.next().unwrap_or_default();
    if cmd == "--help" || cmd == "-h" {
        println!("{HELP}");
        return Ok(());
    }
    if cmd == "--version" {
        println!("feat-core {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    let Some(dir) = args.next().map(PathBuf::from) else {
        return Err(Error::Invalid(HELP.into()));
    };
    if args.next().is_some() {
        return Err(Error::Invalid(HELP.into()));
    }
    match cmd.to_str() {
        Some("host") => {
            let mut space = Space::open(dir)?;
            let mut input = io::stdin().lock();
            while let Some(message) = read(&mut input)? {
                let request = message.unwrap_or(Value::Null);
                let id = &request["id"];
                let result = if !id.is_u64() {
                    Err(Error::Invalid("integer request id required".into()))
                } else {
                    host(
                        &mut space,
                        &request["op"],
                        request.get("params").cloned().unwrap_or(json!({})),
                    )
                };
                send(&match result {
                    Ok(value) => json!({"id": id, "result": value}),
                    Err(error) => json!({"id": id, "error": report(&error)}),
                })?;
            }
        }
        Some("trace") => {
            if !dir.join("space.sqlite3").is_file() {
                return Err(Error::Invalid("no such space".into()));
            }
            let mut space = Space::open(dir)?;
            let mut query = Query::default();
            loop {
                let page = space.scan(query.clone())?;
                for event in page.events {
                    send(&json!(event))?;
                }
                if !page.more {
                    break;
                }
                query.after = page.cursor;
            }
        }
        Some("mcp") => {
            let token = credential()?;
            let space = Space::join(dir, &token)?;
            mcp::serve(space)?;
        }
        _ => return Err(Error::Invalid(HELP.into())),
    }
    Ok(())
}

fn credential() -> Result<String> {
    #[cfg(unix)]
    if let Some(socket) = env::var_os("FEAT_SPACE_SOCKET") {
        let stream = std::os::unix::net::UnixStream::connect(socket)?;
        stream.set_read_timeout(Some(std::time::Duration::from_secs(3)))?;
        let mut token = String::new();
        stream.take(128).read_to_string(&mut token)?;
        return Ok(token);
    }
    env::var("FEAT_SPACE_TOKEN").map_err(|_| Error::Denied)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Invite {
    actor: String,
    #[serde(default)]
    grant: Grant,
}

fn host(space: &mut Space, op: &Value, params: Value) -> Result<Value> {
    let required = |key: &str| {
        params[key]
            .as_str()
            .ok_or_else(|| Error::Invalid(format!("{key} required")))
    };
    match op.as_str() {
        Some("acquire") => Ok(json!(space.acquire(serde_json::from_value(params)?)?)),
        Some("status") => Ok(json!(space.status()?)),
        Some("post") => Ok(json!(space.post(serde_json::from_value(params)?)?)),
        Some("scan") => Ok(json!(space.scan(serde_json::from_value(params)?)?)),
        Some("latest") => Ok(json!(space.latest(required("topic")?)?)),
        Some("invite") => {
            let Invite { actor, grant } = serde_json::from_value(params)?;
            Ok(json!({"token": space.invite(&actor, grant)?}))
        }
        Some("revoke") => Ok(json!(space.revoke(required("actor")?)?)),
        _ => Err(Error::Invalid("unknown host operation".into())),
    }
}

fn report(err: &Error) -> Value {
    let mut data = json!({"code": err.code(), "message": err.to_string()});
    if let Error::Conflict { actual, .. } = err {
        data["actual"] = json!(actual);
    }
    data
}

fn send(value: &Value) -> io::Result<()> {
    let mut out = io::stdout().lock();
    writeln!(out, "{value}")?;
    out.flush()
}

// Bound allocations even for a corrupt peer that never sends a newline.
// Some(None) means one malformed frame was consumed. None is clean EOF.
fn read(input: &mut impl BufRead) -> io::Result<Option<Option<Value>>> {
    const MAX: u64 = 256 * 1024;
    let mut line = Vec::new();
    let n = input.by_ref().take(MAX).read_until(b'\n', &mut line)?;
    if n == 0 {
        return Ok(None);
    }
    if !line.ends_with(b"\n") {
        input.skip_until(b'\n')?;
        return Ok(Some(None));
    }
    Ok(Some(serde_json::from_slice(&line).ok()))
}
