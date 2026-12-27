//! A bounded stdio MCP server. Long reads never hold a SQLite transaction
//! or prevent another request (including cancellation) on this connection.
use super::{
    report,
    stdio::{Reads, Wire},
};
use feat_core::{Error, Post, Result, Space};
use serde::Deserialize;
use serde_json::{Value, json};

const MODERN: &str = "2026-07-28";
const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

#[derive(Default)]
pub struct Server {
    initialized: bool,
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

pub(super) fn tool(id: &Value, modern: bool, response: Result<Value>) -> Value {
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
    pub fn request(
        &mut self,
        space: &mut Space,
        reads: &mut Reads,
        msg: Option<Value>,
    ) -> Option<Value> {
        let Some(msg) = msg else {
            return Some(fail(&Value::Null, -32700, "Parse error"));
        };
        let Some(method) = msg["method"].as_str().filter(|_| msg["jsonrpc"] == "2.0") else {
            return Some(fail(&Value::Null, -32600, "Invalid request"));
        };
        let params = &msg["params"];
        let Some(id) = msg.get("id") else {
            if method == "notifications/cancelled" {
                reads.cancel(&params["requestId"]);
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
                let result = if params["name"] == "space_read" {
                    reads.begin(space, id, Wire::Tool { modern }, args)
                } else {
                    Self::call(space, &params["name"], args).map(Some)
                };
                return match result {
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

    fn call(space: &mut Space, name: &Value, args: Value) -> Result<Value> {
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
            _ => return Err(Error::Invalid("unknown tool".into())),
        };
        Ok(data)
    }
}
