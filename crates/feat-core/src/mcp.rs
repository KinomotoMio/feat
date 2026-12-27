//! A bounded stdio MCP server. Long reads never hold a SQLite transaction
//! or prevent another request (including cancellation) on this connection.
use super::{read, report, send};
use feat_core::{Error, Post, Query, Result, Space};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io,
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::{Duration, Instant},
};

const MODERN: &str = "2026-07-28";
const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const TICK: Duration = Duration::from_millis(80);

struct Pending {
    id: Value,
    modern: bool,
    query: Query,
    deadline: Instant,
}

#[derive(Default)]
struct Server {
    initialized: bool,
    pending: Vec<Pending>,
}

fn info() -> Value {
    json!({"name": "feat-space", "version": env!("CARGO_PKG_VERSION")})
}

fn ok(id: &Value, modern: bool, mut result: Value) -> Value {
    if modern {
        result["resultType"] = json!("complete");
        result["_meta"] = json!({"io.modelcontextprotocol/serverInfo":info()});
    }
    json!({"jsonrpc":"2.0", "id":id, "result":result})
}

fn fail(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0", "id":id, "error":{"code":code,"message":message}})
}

fn tool(id: &Value, modern: bool, response: Result<Value>) -> Value {
    let is_error = response.is_err();
    let data = response.unwrap_or_else(|e| report(&e));
    ok(
        id,
        modern,
        json!({
            "content":[{"type":"text","text": data.to_string()}],
            "structuredContent":data, "isError":is_error
        }),
    )
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Latest {
    topic: String,
}

impl Server {
    fn request(&mut self, space: &mut Space, msg: Option<Value>) -> Option<Value> {
        let Some(msg) = msg else {
            return Some(fail(&Value::Null, -32700, "Parse error"));
        };
        let Some(method) = msg["method"].as_str().filter(|_| msg["jsonrpc"] == "2.0") else {
            return Some(fail(&Value::Null, -32600, "Invalid request"));
        };
        let params = &msg["params"];
        let Some(id) = msg.get("id") else {
            if method == "notifications/cancelled" {
                self.pending.retain(|wait| wait.id != params["requestId"]);
            }
            return None;
        };
        if !id.is_string() && !id.is_number() {
            return Some(fail(&Value::Null, -32600, "Invalid id"));
        }
        let meta = &params["_meta"];
        let version = &meta["io.modelcontextprotocol/protocolVersion"];
        let modern = !version.is_null();
        if modern && version != MODERN {
            let mut error = fail(id, -32022, "Unsupported protocol version");
            error["error"]["data"] = json!({"supported":[MODERN],"requested":version});
            return Some(error);
        }
        if modern && !meta["io.modelcontextprotocol/clientCapabilities"].is_object() {
            return Some(fail(id, -32602, "Missing client capabilities"));
        }
        let result = match method {
            "server/discover" if modern => {
                json!({"supportedVersions":[MODERN],"capabilities":{"tools":{}}})
            }
            "initialize" if !modern => {
                let Some(requested) = params["protocolVersion"].as_str() else {
                    return Some(fail(id, -32602, "Missing protocolVersion"));
                };
                let selected = if LEGACY.contains(&requested) {
                    requested
                } else {
                    LEGACY[0]
                };
                self.initialized = true;
                json!({"protocolVersion":selected,"capabilities":{"tools":{}},"serverInfo":info()})
            }
            "ping" => json!({}),
            "server/discover" => return Some(fail(id, -32602, "Missing protocol metadata")),
            _ if !modern && !self.initialized => return Some(fail(id, -32602, "Initialize first")),
            "tools/list" => {
                json!({"tools":serde_json::from_str::<Value>(include_str!("tools.json")).expect("valid tool schema")})
            }
            "tools/call" => {
                let args = params.get("arguments").cloned().unwrap_or(json!({}));
                return match self.call(space, id, modern, &params["name"], args) {
                    Ok(None) => None,
                    Ok(Some(value)) => Some(tool(id, modern, Ok(value))),
                    Err(error) => Some(tool(id, modern, Err(error))),
                };
            }
            _ => return Some(fail(id, -32601, "Method not found")),
        };
        let mut response = ok(id, modern, result);
        if modern && matches!(method, "server/discover" | "tools/list") {
            response["result"]["ttlMs"] = json!(0);
            response["result"]["cacheScope"] = json!("private");
        }
        Some(response)
    }

    fn call(
        &mut self,
        space: &mut Space,
        id: &Value,
        modern: bool,
        name: &Value,
        mut args: Value,
    ) -> Result<Option<Value>> {
        let data = match name.as_str() {
            Some("space_post") => {
                let post: Post = serde_json::from_value(args)?;
                if !post.body.is_object() {
                    return Err(Error::Invalid("body must be an object".into()));
                }
                json!(space.post(post)?)
            }
            Some("space_latest") => {
                let latest: Latest = serde_json::from_value(args)?;
                json!({"event":space.latest(&latest.topic)?})
            }
            Some("space_read") => {
                let ms = args
                    .as_object_mut()
                    .and_then(|a| a.remove("timeoutMs"))
                    .map(serde_json::from_value::<u64>)
                    .transpose()?
                    .unwrap_or_default();
                if ms > 15000 {
                    return Err(Error::Invalid("timeoutMs exceeds 15000".into()));
                }
                let query: Query = serde_json::from_value(args)?;
                let page = space.scan(query.clone())?;
                if ms > 0 && page.events.is_empty() {
                    if self.pending.len() >= 8 {
                        return Err(Error::Limit("pending reads"));
                    }
                    self.pending.push(Pending {
                        id: id.clone(),
                        modern,
                        query,
                        deadline: Instant::now() + Duration::from_millis(ms),
                    });
                    return Ok(None);
                }
                with_status(space, page)?
            }
            _ => return Err(Error::Invalid("unknown tool".into())),
        };
        Ok(Some(data))
    }

    fn poll(&mut self, space: &mut Space) -> io::Result<()> {
        for i in (0..self.pending.len()).rev() {
            let p = &self.pending[i];
            let page = space.scan(p.query.clone());
            if page.as_ref().is_ok_and(|p| p.events.is_empty()) && Instant::now() < p.deadline {
                continue;
            }
            send(&tool(
                &p.id,
                p.modern,
                page.and_then(|p| with_status(space, p)),
            ))?;
            self.pending.swap_remove(i);
        }
        Ok(())
    }
}

fn with_status(space: &mut Space, page: feat_core::Page) -> Result<Value> {
    let mut data = json!(page);
    data["run"] = json!(space.status()?);
    Ok(data)
}

pub(super) fn serve(mut space: Space) -> io::Result<()> {
    let (tx, rx) = mpsc::sync_channel(16);
    thread::spawn(move || {
        let mut input = io::stdin().lock();
        while let Ok(Some(msg)) = read(&mut input) {
            if tx.send(msg).is_err() {
                break;
            }
        }
    });
    let mut server = Server::default();
    loop {
        let next = server
            .pending
            .iter()
            .map(|p| p.deadline.saturating_duration_since(Instant::now()))
            .min();
        let msg = match next {
            Some(delay) => rx.recv_timeout(TICK.min(delay)),
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        match msg {
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
            Err(RecvTimeoutError::Timeout) => {}
            Ok(request) => {
                if let Some(reply) = server.request(&mut space, request) {
                    send(&reply)?;
                }
            }
        }
        server.poll(&mut space)?;
    }
}
