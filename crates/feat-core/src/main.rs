//! The host protocol is deliberately separate from the much smaller MCP surface.
//! Both transports reserve stdout for line-delimited JSON.
#[cfg(unix)]
mod broker;
mod mcp;
mod stdio;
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
feat-core mcp <space-dir>    Member tools on stdio (requires a token or one-shot socket)
feat-core group              Ephemeral tool host on stdin (Unix)
feat-core connect <socket>   Member tools on stdio (Unix)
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
    #[cfg(unix)]
    if cmd == "group" && args.len() == 0 {
        return broker::serve();
    }
    let Some(dir) = args.next().map(PathBuf::from) else {
        return Err(Error::Invalid(HELP.into()));
    };
    if args.next().is_some() {
        return Err(Error::Invalid(HELP.into()));
    }
    match cmd.to_str() {
        #[cfg(unix)]
        Some("connect") => broker::connect(&dir, credential()?)?,
        Some("host") => stdio::serve(Space::open(dir)?, host_request)?,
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
            let mut space = Space::join(dir, &token)?;
            let mut server = mcp::Server::space(space.posting_grant()?);
            stdio::serve(space, |s, reads, msg| server.request(s, reads, msg))?;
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

fn reply(id: &Value, result: Result<Value>) -> Value {
    match result {
        Ok(value) => json!({"id": id, "result": value}),
        Err(error) => json!({"id": id, "error": report(&error)}),
    }
}

fn host_request(space: &mut Space, reads: &mut stdio::Reads, msg: Option<Value>) -> Option<Value> {
    let request = msg.unwrap_or(Value::Null);
    let id = &request["id"];
    let op = &request["op"];
    let params = request.get("params").cloned().unwrap_or(json!({}));
    if id.is_null() && op == "cancel" {
        // A cancellation races the ordinary response. Emit exactly one
        // terminal frame on the original id, whichever arrives first.
        let target = &params["requestId"];
        return reads
            .cancel(target)
            .then(|| json!({"id":target, "cancelled":true}));
    }
    let result = if !id.is_u64() {
        Err(Error::Invalid("integer request id required".into()))
    } else if op == "read" {
        match reads.begin(space, id, stdio::Wire::Host, params) {
            Ok(None) => return None,
            other => other.map(Option::unwrap),
        }
    } else {
        host(space, op, params)
    };
    Some(reply(id, result))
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
