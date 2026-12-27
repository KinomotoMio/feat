//! One ephemeral Unix socket per host, one MCP session per connection.
//! Only stdin accepts owner operations. Peer frames never enter that parser.
//! All authority and pending calls live on this one event loop.
use super::{
    mcp::{self, Action, Call, Server},
    read, reply, report, send,
};
use feat_core::{Error, Group, Result, Tool};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{self, BufReader, Write},
    net::Shutdown,
    os::unix::{
        fs::PermissionsExt,
        net::{UnixListener, UnixStream},
    },
    path::Path,
    sync::mpsc::{self, RecvTimeoutError, SyncSender},
    thread,
    time::{Duration, Instant},
};

const SERVER: &str = "feat-group";

// The provider starts a tiny stdio bridge. Keep the capability out of argv.
pub fn connect(path: &Path, token: String) -> Result<()> {
    let mut socket = UnixStream::connect(path)?;
    writeln!(socket, "{}", json!(token))?;
    let mut upstream = socket.try_clone()?;
    thread::spawn(move || {
        let _ = io::copy(&mut io::stdin().lock(), &mut upstream);
        let _ = upstream.shutdown(Shutdown::Write);
    });
    io::copy(&mut socket, &mut io::stdout().lock())?;
    Ok(())
}

enum Frame {
    Accept(UnixStream),
    Message(u64, Option<Value>),
    Gone(u64),
    Owner(Value),
    End,
}

struct Session {
    token: String,
    actor: String,
    server: Server,
}

struct Peer {
    socket: UnixStream,
    writer: SyncSender<Value>,
    auth_by: Instant,
    session: Option<Session>,
}

impl Drop for Peer {
    fn drop(&mut self) {
        let _ = self.socket.shutdown(Shutdown::Both);
    }
}

impl Peer {
    fn new(key: u64, socket: UnixStream, tx: SyncSender<Frame>) -> io::Result<Self> {
        let mut reader = BufReader::new(socket.try_clone()?);
        let mut writer = socket.try_clone()?;
        // Unresponsive clients must not block calls from another member.
        let (out, rx) = mpsc::sync_channel(8);
        thread::Builder::new().spawn(move || {
            while let Ok(message) = rx.recv() {
                if writeln!(writer, "{message}").is_err() {
                    break;
                }
            }
            let _ = writer.shutdown(Shutdown::Both);
        })?;
        thread::Builder::new().spawn(move || {
            while let Ok(Some(msg)) = read(&mut reader) {
                if tx.send(Frame::Message(key, msg)).is_err() {
                    return;
                }
            }
            let _ = tx.send(Frame::Gone(key));
        })?;
        Ok(Self {
            socket,
            writer: out,
            auth_by: Instant::now() + Duration::from_secs(3),
            session: None,
        })
    }
}

struct Pending {
    peer: u64,
    id: Value,
    modern: bool,
    deadline: Instant,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Invite {
    actor: String,
    tools: Vec<Tool>,
    max_calls: Option<u32>,
}

struct Broker {
    group: Group,
    peers: HashMap<u64, Peer>,
    calls: HashMap<u64, Pending>,
    next_call: u64,
}

impl Broker {
    fn respond(&self, key: u64, msg: Value) -> bool {
        let Some(peer) = self.peers.get(&key) else {
            return false;
        };
        if peer.writer.try_send(msg).is_ok() {
            return true;
        }
        let _ = peer.socket.shutdown(Shutdown::Both);
        false
    }

    fn cancel(&mut self, key: u64, id: Option<&Value>) -> io::Result<()> {
        let mut cancelled = vec![];
        self.calls.retain(|number, p| {
            if p.peer == key && id.is_none_or(|id| *id == p.id) {
                cancelled.push(*number);
                return false;
            }
            true
        });
        for n in cancelled {
            send(&json!({"event":"cancel","callId":n}))?;
        }
        Ok(())
    }

    fn disconnect(&mut self, key: u64) -> io::Result<()> {
        self.peers.remove(&key);
        self.cancel(key, None)
    }

    fn owner(&mut self, request: Value) -> Result<()> {
        let params = &request["params"];
        let result = match request["op"].as_str() {
            Some("invite") => serde_json::from_value::<Invite>(params.clone())
                .map_err(Error::from)
                .and_then(|i| self.group.invite(&i.actor, i.tools, i.max_calls))
                .and_then(|key| {
                    let invitation = self.group.member(&key)?;
                    Ok(json!({"token":key,"maxCalls":invitation.remaining()}))
                }),
            Some("revoke") => {
                let actor = params["actor"].as_str().unwrap_or_default();
                let found = self.group.revoke(actor);
                let keys: Vec<_> = self
                    .peers
                    .iter()
                    .filter(|(_, p)| p.session.as_ref().is_some_and(|s| s.actor == actor))
                    .map(|(&key, _)| key)
                    .collect();
                for key in keys {
                    self.disconnect(key)?;
                }
                Ok(json!(found))
            }
            Some("resolve") => {
                let accepted = if let Some(id) = params["callId"].as_u64()
                    && let Some(p) = self.calls.remove(&id)
                {
                    let error = params["error"].is_object();
                    let data = if error {
                        &params["error"]
                    } else {
                        &params["result"]
                    };
                    self.respond(
                        p.peer,
                        mcp::tool_result(SERVER, &p.id, p.modern, data.clone(), error),
                    )
                } else {
                    false
                };
                // A late completion after cancellation is harmless. Owners can
                // request an acknowledgement before making dependent decisions.
                if request["id"].is_null() {
                    return Ok(());
                }
                Ok(json!(accepted))
            }
            _ => Err(Error::Invalid("unknown group operation".into())),
        };
        send(&reply(&request["id"], result))?;
        Ok(())
    }

    fn message(&mut self, key: u64, msg: Option<Value>) -> Result<()> {
        let Some(peer) = self.peers.get_mut(&key) else {
            return Ok(());
        };
        let Some(session) = &mut peer.session else {
            let token = msg.as_ref().and_then(Value::as_str).unwrap_or_default();
            let Ok(member) = self.group.member(token) else {
                return Ok(self.disconnect(key)?);
            };
            peer.session = Some(Session {
                token: token.to_owned(),
                actor: member.actor().to_owned(),
                server: Server::new(SERVER, json!(member.tools())),
            });
            return Ok(());
        };
        match session.server.route(msg) {
            Action::Ignore => {}
            Action::Reply(msg) => {
                self.respond(key, msg);
            }
            Action::Cancel(id) => self.cancel(key, Some(&id))?,
            Action::Call(Call {
                id,
                modern,
                name,
                args,
            }) => {
                let pending = self.calls.values().filter(|p| p.peer == key);
                let name = name.as_str().unwrap_or_default();
                let grant = if pending.clone().any(|p| p.id == id) {
                    // Two responses with the same id could be attributed to the wrong call.
                    return Ok(self.disconnect(key)?);
                } else if self.calls.len() >= 64 || pending.count() >= 8 {
                    Err(Error::Limit("pending calls"))
                } else if !args.is_object() || args.to_string().len() > 65536 {
                    Err(Error::Invalid(
                        "expected an object of at most 64 KiB".into(),
                    ))
                } else {
                    self.group.authorize(&session.token, name)
                };
                match grant {
                    Err(e) => {
                        self.respond(key, mcp::tool_result(SERVER, &id, modern, report(&e), true));
                    }
                    Ok(actor) => {
                        self.next_call += 1;
                        send(
                            &json!({"event":"call","callId":self.next_call,"actor":actor,"tool":name,"args":args}),
                        )?;
                        self.calls.insert(
                            self.next_call,
                            Pending {
                                peer: key,
                                id,
                                modern,
                                deadline: self.group.call_deadline(),
                            },
                        );
                    }
                }
            }
        }
        Ok(())
    }

    fn expire(&mut self, now: Instant) -> io::Result<Instant> {
        let mut next = self.group.until();
        self.peers.retain(|_, p| {
            if p.session.is_some() {
                return true;
            }
            if p.auth_by <= now {
                return false;
            }
            next = next.min(p.auth_by);
            true
        });
        let mut expired = vec![];
        for (&number, p) in &self.calls {
            if p.deadline <= now {
                expired.push(number);
            } else {
                next = next.min(p.deadline);
            }
        }
        for number in expired {
            let p = self.calls.remove(&number).unwrap();
            send(&json!({"event":"cancel","callId":number}))?;
            let error = json!({"code":"TIMEOUT","message":"tool call timed out"});
            self.respond(
                p.peer,
                mcp::tool_result(SERVER, &p.id, p.modern, error, true),
            );
        }
        Ok(next)
    }
}

pub fn serve() -> Result<()> {
    let Some(Some(request)) = read(&mut io::stdin().lock())? else {
        return Ok(());
    };
    if request["op"] != "acquire" {
        return Err(Error::Denied);
    }
    let group = Group::new(serde_json::from_value(request["params"].clone())?)?;
    // A short path works with the 104-byte sockaddr_un on macOS.
    let dir = tempfile::Builder::new()
        .prefix("feat-")
        .tempdir_in("/tmp")?;
    std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700))?;
    let file = dir.path().join("s");
    let listener = UnixListener::bind(&file)?;
    send(&reply(
        &request["id"],
        Ok(json!({"socket":file,"deadline":group.deadline()})),
    ))?;
    let (tx, rx) = mpsc::sync_channel(32);
    let owner = tx.clone();
    thread::spawn(move || {
        let mut input = io::stdin().lock();
        while let Ok(Some(Some(msg))) = read(&mut input) {
            if owner.send(Frame::Owner(msg)).is_err() {
                return;
            }
        }
        let _ = owner.send(Frame::End);
    });
    let accepts = tx.clone();
    thread::spawn(move || {
        while let Ok((socket, _)) = listener.accept() {
            if accepts.send(Frame::Accept(socket)).is_err() {
                return;
            }
        }
        let _ = accepts.send(Frame::End);
    });
    let mut broker = Broker {
        group,
        peers: HashMap::new(),
        calls: HashMap::new(),
        next_call: 0,
    };
    let mut key = 0;
    loop {
        let next = broker.expire(Instant::now())?;
        let frame = rx.recv_timeout(next.saturating_duration_since(Instant::now()));
        let now = Instant::now();
        if now >= broker.group.until() {
            break;
        }
        if now >= next {
            broker.expire(now)?;
        }
        match frame {
            Err(RecvTimeoutError::Timeout) => {}
            Ok(Frame::End) | Err(RecvTimeoutError::Disconnected) => break,
            Ok(Frame::Accept(socket)) => {
                if broker.peers.len() < 64 {
                    key += 1;
                    broker
                        .peers
                        .insert(key, Peer::new(key, socket, tx.clone())?);
                }
            }
            Ok(Frame::Owner(msg)) => broker.owner(msg)?,
            Ok(Frame::Message(key, msg)) => broker.message(key, msg)?,
            Ok(Frame::Gone(key)) => broker.disconnect(key)?,
        }
    }
    Ok(())
}
