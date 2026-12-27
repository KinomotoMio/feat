use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdout, Command, Stdio},
};

struct Peer {
    child: Child,
    out: BufReader<ChildStdout>,
}

impl Peer {
    fn new(dir: &Path, token: Option<&str>) -> Self {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_feat-core"));
        if let Some(t) = token {
            cmd.env("FEAT_SPACE_TOKEN", t);
        }
        Self::launch(
            cmd.arg(if token.is_some() { "mcp" } else { "host" })
                .arg(dir),
        )
    }

    fn launch(cmd: &mut Command) -> Self {
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let out = BufReader::new(child.stdout.take().unwrap());
        Self { child, out }
    }

    fn send(&mut self, msg: Value) {
        writeln!(self.child.stdin.as_mut().unwrap(), "{msg}").unwrap();
    }

    fn recv(&mut self) -> Value {
        let mut line = String::new();
        self.out.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap_or_else(|_| panic!("invalid frame: {line}"))
    }

    fn request(&mut self, msg: Value) -> Value {
        self.send(msg);
        self.recv()
    }

    fn invite(&mut self, dir: &Path, actor: &str) -> Peer {
        let response = self.request(json!({"id": 2, "op":"invite", "params":{"actor":actor}}));
        let mut guest = Peer::new(dir, Some(response["result"]["token"].as_str().unwrap()));
        let init = guest.request(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"0"}}}));
        assert_eq!(init["result"]["protocolVersion"], "2025-11-25");
        guest.send(json!({"jsonrpc":"2.0","method":"notifications/initialized"}));
        guest
    }

    fn terminate(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for Peer {
    fn drop(&mut self) {
        self.terminate();
    }
}

fn call(id: u32, tool: &str, args: Value) -> Value {
    json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":tool,"arguments":args}})
}

#[test]
fn mcp_members_exchange_without_relay_and_lose_access_on_sigkill() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Peer::new(dir.path(), None);
    let acquire = json!({"id":1,"op":"acquire"});
    assert_eq!(host.request(acquire.clone())["result"]["epoch"], 1);
    let mut a = host.invite(dir.path(), "a");
    let mut b = host.invite(dir.path(), "b");
    let list = a.request(json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}));
    assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 3);
    let read = call(3, "space_read", json!({"after":0,"timeoutMs":10000}));
    a.send(read.clone());
    a.send(json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}));
    a.send(call(4, "space_read", json!({"after":0,"timeoutMs":10000})));
    // The wait has been registered. A second request still gets through.
    assert_eq!(
        a.request(json!({"jsonrpc":"2.0","id":5,"method":"ping"}))["id"],
        5
    );
    let bad = b.request(call(
        6,
        "space_post",
        json!({"topic":"answer","body":{},"actor":"a"}),
    ));
    assert_eq!(bad["result"]["isError"], true);
    let answer = b.request(call(
        7,
        "space_post",
        json!({"topic":"answer","body":{"choice":1},"expect":0}),
    ));
    assert_eq!(answer["result"]["structuredContent"]["seq"], 1);
    let page = a.recv();
    assert_eq!(page["id"], 4);
    assert_eq!(
        page["result"]["structuredContent"]["run"]["active"],
        json!(["a", "b"])
    );
    assert_eq!(
        page["result"]["structuredContent"]["run"]["remainingPosts"],
        64
    );
    assert_eq!(
        page["result"]["structuredContent"]["events"][0]["actor"],
        "b"
    );
    let ack = a.request(call(
        8,
        "space_post",
        json!({"topic":"review","body":{},"refs":[1]}),
    ));
    assert_eq!(ack["result"]["structuredContent"]["actor"], "a");
    let guard = b.request(call(
        9,
        "space_post",
        json!({"topic":"answer","body":{},"expect":0}),
    ));
    assert_eq!(guard["result"]["structuredContent"]["actual"], 1);
    let mut standby = Peer::new(dir.path(), None);
    assert_eq!(standby.request(acquire.clone())["error"]["code"], "BUSY");
    host.terminate();
    assert_eq!(
        a.request(read.clone())["result"]["structuredContent"]["code"],
        "INACTIVE"
    );
    assert_eq!(standby.request(acquire)["result"]["epoch"], 2);
    assert_eq!(
        b.request(read)["result"]["structuredContent"]["code"],
        "INACTIVE"
    );
    let trace = Command::new(env!("CARGO_BIN_EXE_feat-core"))
        .arg("trace")
        .arg(dir.path())
        .output()
        .unwrap();
    assert!(trace.status.success());
    let events = String::from_utf8(trace.stdout).unwrap();
    assert_eq!(events.lines().count(), 2);
    assert!(!events.contains("token"));
}

#[test]
fn modern_discovery_and_bad_frames_do_not_escalate_or_desynchronize() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Peer::new(dir.path(), None);
    host.request(json!({"id":1,"op":"acquire"}));
    let grant = host.request(json!({"id":2,"op":"invite","params":{"actor":"a"}}));
    let mut peer = Peer::new(dir.path(), grant["result"]["token"].as_str());
    writeln!(
        peer.child.stdin.as_mut().unwrap(),
        "{}",
        "x".repeat(300_000)
    )
    .unwrap();
    assert_eq!(peer.recv()["error"]["code"], -32700);
    let mut req = json!({"jsonrpc":"2.0","id":1,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"future","io.modelcontextprotocol/clientCapabilities":{}}}});
    assert_eq!(peer.request(req.clone())["error"]["code"], -32022);
    req["params"]["_meta"]["io.modelcontextprotocol/protocolVersion"] = json!("2026-07-28");
    let discovery = peer.request(req.clone());
    assert_eq!(discovery["result"]["supportedVersions"][0], "2026-07-28");
    assert_eq!(discovery["result"]["ttlMs"], 0);
    assert_eq!(discovery["result"]["cacheScope"], "private");
    req["method"] = json!("tools/list");
    let tools = peer.request(req.clone());
    assert_eq!(tools["result"]["tools"].as_array().unwrap().len(), 3);
    assert_eq!(tools["result"]["ttlMs"], 0);
    assert_eq!(tools["result"]["cacheScope"], "private");
    req["method"] = json!("invite");
    assert_eq!(peer.request(req)["error"]["code"], -32601);
    peer.child.stdin.take();
    assert!(peer.child.wait().unwrap().success());
}

#[test]
fn host_waits_are_nonblocking_cancellable_and_observe_external_writes() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Peer::new(dir.path(), None);
    assert_eq!(
        host.request(json!({"id":1,"op":"acquire"}))["result"]["epoch"],
        1
    );
    let mut member = host.invite(dir.path(), "remote");
    host.send(json!({"id":3, "op":"read","params":{"timeoutMs":5000, "topic":"no"}}));
    host.send(json!({"id":4, "op":"read","params":{"timeoutMs":5000, "topic":"yes"}}));
    assert_eq!(host.request(json!({"id":5,"op":"status"}))["id"], 5);
    assert_eq!(
        host.request(json!({"op":"cancel","params":{"requestId":3}})),
        json!({"id":3,"cancelled":true})
    );
    member.request(call(
        2,
        "space_post",
        json!({"topic":"yes","body":{"seen":true}}),
    ));
    let got = host.recv();
    assert_eq!(got["id"], 4);
    assert_eq!(got["result"]["events"][0]["actor"], "remote");
    // Cancelling after the reply must not add a second terminal frame.
    host.send(json!({"op":"cancel","params":{"requestId":4}}));
    assert_eq!(
        host.request(json!({"id":6, "op":"read","params":{"after":1, "timeoutMs":25}})),
        json!({"id":6, "result":{"events":[],"cursor":1,"more":false}})
    );
}

#[cfg(unix)]
#[test]
fn authenticated_callbacks_have_private_catalogs_scoped_ids_and_finite_lifetimes() {
    let core = env!("CARGO_BIN_EXE_feat-core");
    let mut host = Peer::launch(Command::new(core).arg("group"));
    let ready = host
        .request(json!({"id":1,"op":"acquire","params":{"callTimeoutMs":1500,"timeoutMs":15000}}));
    let file = Path::new(ready["result"]["socket"].as_str().unwrap());
    let grant = |host: &mut Peer, actor: &str, tool: &str| {
        let r = host.request(
            json!({"id":2,"op":"invite","params":{"actor":actor,"maxCalls":2,
          "tools":[{"name":tool,"description":"test","inputSchema":{"type":"object"}}]}}),
        );
        r["result"]["token"].as_str().unwrap().to_owned()
    };
    let connect = |token: &str| {
        Peer::launch(
            Command::new(core)
                .arg("connect")
                .arg(file)
                .env("FEAT_SPACE_TOKEN", token),
        )
    };
    let join = |token: &str| {
        let mut peer = connect(token);
        let r = peer.request(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}));
        assert_eq!(r["result"]["serverInfo"]["name"], "feat-group");
        peer
    };
    let a_key = grant(&mut host, "a", "review");
    let b_key = grant(&mut host, "b", "decide");
    let mut invalid = connect("a");
    assert!(invalid.child.wait().unwrap().success());
    let mut a = join(&a_key);
    let mut b = join(&b_key);
    let tools = a.request(json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}));
    assert_eq!(tools["result"]["tools"].as_array().unwrap().len(), 1);
    assert_eq!(tools["result"]["tools"][0]["name"], "review");
    assert_eq!(
        a.request(json!({"jsonrpc":"2.0","id":3,"method":"invite"}))["error"]["code"],
        -32601
    );
    assert_eq!(
        a.request(call(4, "decide", json!({})))["result"]["structuredContent"]["code"],
        "DENIED"
    );
    a.send(call(5, "review", json!({"actor":"b"})));
    let a_call = host.recv();
    assert_eq!(a_call["actor"], "a");
    assert_eq!(a_call["args"]["actor"], "b");
    b.send(call(5, "decide", json!({})));
    let b_call = host.recv();
    assert_eq!(b_call["actor"], "b");
    assert_ne!(a_call["callId"], b_call["callId"]);
    a.send(json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":5}}));
    assert_eq!(
        host.recv(),
        json!({"event":"cancel","callId":a_call["callId"]})
    );
    for call_id in [&a_call["callId"], &b_call["callId"]] {
        host.send(json!({"op":"resolve","params":{"callId":call_id,"result":{"ok":true}}}));
    }
    assert_eq!(b.recv()["result"]["structuredContent"], json!({"ok":true}));
    a.send(call(6, "review", json!({})));
    let slow = host.recv();
    assert_eq!(
        host.recv(),
        json!({"event":"cancel","callId":slow["callId"]})
    );
    assert_eq!(a.recv()["result"]["structuredContent"]["code"], "TIMEOUT");
    let mut reconnected = join(&a_key);
    assert_eq!(
        reconnected.request(call(7, "review", json!({})))["result"]["structuredContent"]["code"],
        "LIMIT"
    );
    b.send(call(7, "decide", json!({})));
    let revoked = host.recv();
    host.send(json!({"id":4,"op":"revoke","params":{"actor":"b"}}));
    assert_eq!(
        host.recv(),
        json!({"event":"cancel","callId":revoked["callId"]})
    );
    assert_eq!(host.recv()["result"], true);
    assert!(b.child.wait().unwrap().success());
    assert!(connect(&b_key).child.wait().unwrap().success());
    host.child.stdin.take();
    assert!(host.child.wait().unwrap().success());
    assert!(a.child.wait().unwrap().success());
    assert!(!file.exists());
}
