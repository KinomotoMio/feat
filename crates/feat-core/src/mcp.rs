//! A bounded stdio MCP server. Long reads never hold a SQLite transaction
//! or prevent another request (including cancellation) on this connection.
use super::{
    report,
    stdio::{Reads, Wire},
};
use feat_core::{Error, Grant, Post, Result, Space};
use serde::Deserialize;
use serde_json::{Value, json};

const MODERN: &str = "2026-07-28";
const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

pub struct Server {
    name: &'static str,
    tools: Value,
    initialized: bool,
}

pub struct Call {
    pub id: Value,
    pub modern: bool,
    pub name: Value,
    pub args: Value,
}

pub enum Action {
    Reply(Value),
    Call(Call),
    Cancel(Value),
    Ignore,
}

fn info(name: &str) -> Value {
    json!({"name": name, "version": env!("CARGO_PKG_VERSION")})
}

fn ok(name: &str, id: &Value, modern: bool, mut result: Value) -> Value {
    if modern {
        result["resultType"] = json!("complete");
        result["_meta"] = json!({"io.modelcontextprotocol/serverInfo":info(name)});
    }
    json!({"jsonrpc":"2.0", "id":id, "result":result})
}

fn fail(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0", "id":id, "error":{"code":code,"message":message}})
}

pub(super) fn tool(id: &Value, modern: bool, response: Result<Value>) -> Value {
    let is_error = response.is_err();
    let data = response.unwrap_or_else(|e| report(&e));
    tool_result("feat-space", id, modern, data, is_error)
}

pub fn tool_result(name: &str, id: &Value, modern: bool, data: Value, is_error: bool) -> Value {
    ok(
        name,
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
    pub fn new(name: &'static str, tools: Value) -> Self {
        Self {
            name,
            tools,
            initialized: false,
        }
    }

    pub fn space(grant: Grant) -> Self {
        let mut tools: Vec<Value> =
            serde_json::from_str(include_str!("tools.json")).expect("valid tool schema");
        if grant.max_posts == Some(0) || grant.topics.as_ref().is_some_and(Vec::is_empty) {
            tools.retain(|tool| tool["name"] != "space_post");
        } else if let Some(mut topics) = grant.topics {
            topics.sort_unstable();
            topics.dedup();
            let post = tools
                .iter_mut()
                .find(|t| t["name"] == "space_post")
                .expect("post schema");
            post["inputSchema"]["properties"]["topic"]["enum"] = json!(topics);
        }
        Self::new("feat-space", Value::Array(tools))
    }

    pub fn request(
        &mut self,
        space: &mut Space,
        reads: &mut Reads,
        msg: Option<Value>,
    ) -> Option<Value> {
        match self.route(msg) {
            Action::Reply(response) => Some(response),
            Action::Cancel(id) => {
                reads.cancel(&id);
                None
            }
            Action::Ignore => None,
            Action::Call(Call {
                id,
                modern,
                name,
                args,
            }) => {
                let result = if name == "space_read" {
                    reads.begin(space, &id, Wire::Tool { modern }, args)
                } else {
                    Self::call(space, &name, args).map(Some)
                };
                result.transpose().map(|r| tool(&id, modern, r))
            }
        }
    }

    // Keep protocol negotiation identical for journal tools and ephemeral tools.
    pub fn route(&mut self, msg: Option<Value>) -> Action {
        use Action::Reply;
        let Some(msg) = msg else {
            return Reply(fail(&Value::Null, -32700, "Parse error"));
        };
        let Some(method) = msg["method"].as_str().filter(|_| msg["jsonrpc"] == "2.0") else {
            return Reply(fail(&Value::Null, -32600, "Invalid request"));
        };
        let params = &msg["params"];
        let Some(id) = msg.get("id") else {
            if method == "notifications/cancelled" {
                return Action::Cancel(params["requestId"].clone());
            }
            return Action::Ignore;
        };
        if !id.is_string() && !id.is_number() {
            return Reply(fail(&Value::Null, -32600, "Invalid id"));
        }
        let meta = &params["_meta"];
        let version = &meta["io.modelcontextprotocol/protocolVersion"];
        let modern = !version.is_null();
        if modern && version != MODERN {
            let mut error = fail(id, -32022, "Unsupported protocol version");
            error["error"]["data"] = json!({"supported":[MODERN],"requested":version});
            return Reply(error);
        }
        if modern && !meta["io.modelcontextprotocol/clientCapabilities"].is_object() {
            return Reply(fail(id, -32602, "Missing client capabilities"));
        }
        let result = match method {
            "server/discover" if modern => {
                json!({"supportedVersions":[MODERN],"capabilities":{"tools":{}}})
            }
            "initialize" if !modern => {
                let Some(requested) = params["protocolVersion"].as_str() else {
                    return Reply(fail(id, -32602, "Missing protocolVersion"));
                };
                let selected = if LEGACY.contains(&requested) {
                    requested
                } else {
                    LEGACY[0]
                };
                self.initialized = true;
                json!({"protocolVersion":selected,"capabilities":{"tools":{}},"serverInfo":info(self.name)})
            }
            "ping" => json!({}),
            "server/discover" => return Reply(fail(id, -32602, "Missing protocol metadata")),
            _ if !modern && !self.initialized => {
                return Reply(fail(id, -32602, "Initialize first"));
            }
            "tools/list" => json!({"tools":self.tools}),
            "tools/call" => {
                return Action::Call(Call {
                    id: id.clone(),
                    modern,
                    name: params["name"].clone(),
                    args: params.get("arguments").cloned().unwrap_or(json!({})),
                });
            }
            _ => return Reply(fail(id, -32601, "Method not found")),
        };
        let mut response = ok(self.name, id, modern, result);
        if modern && matches!(method, "server/discover" | "tools/list") {
            response["result"]["ttlMs"] = json!(0);
            response["result"]["cacheScope"] = json!("private");
        }
        Reply(response)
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
