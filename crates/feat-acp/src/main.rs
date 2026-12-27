//! ACP v1 gateway. User-selected local handlers receive one JSON line per
//! prompt. A session can have many turns, with one active prompt at a time.
mod handler;

use agent_client_protocol::{
    Agent, Error, Result, Stdio,
    schema::ProtocolVersion,
    v1::schema::{
        AgentCapabilities, CancelNotification, CloseSessionRequest, CloseSessionResponse,
        ContentBlock, ContentChunk, Implementation, InitializeRequest, InitializeResponse,
        NewSessionRequest, NewSessionResponse, PromptRequest, PromptResponse, SessionCapabilities,
        SessionCloseCapabilities, SessionId, SessionNotification, SessionUpdate, TextContent,
    },
};
use handler::{Handler, Input, invalid};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tokio::sync::watch;

struct Session {
    cwd: PathBuf,
    turn: u64,
    cancel: Option<watch::Sender<bool>>,
}

#[derive(Default)]
struct State {
    ready: bool,
    sessions: HashMap<SessionId, Session>,
}

impl State {
    fn create(
        &mut self,
        request: NewSessionRequest,
        handler: &Handler,
    ) -> Result<NewSessionResponse> {
        if !self.ready {
            return Err(invalid("initialize first"));
        }
        if !request.mcp_servers.is_empty()
            || !request.additional_directories.is_empty()
            || request.system_prompt.is_some()
        {
            return Err(invalid(
                "editor-supplied servers, extra directories and system prompts are disabled",
            ));
        }
        let cwd = handler.directory(&request.cwd)?;
        let mut bytes = [0; 16];
        getrandom::fill(&mut bytes).map_err(|_| Error::internal_error())?;
        let id = SessionId::new(format!("{:032x}", u128::from_be_bytes(bytes)));
        self.sessions.insert(
            id.clone(),
            Session {
                cwd,
                turn: 0,
                cancel: None,
            },
        );
        Ok(NewSessionResponse::new(id))
    }

    fn begin(&mut self, request: PromptRequest) -> Result<(Input, watch::Receiver<bool>)> {
        let session = self
            .sessions
            .get_mut(&request.session_id)
            .ok_or_else(|| invalid("unknown session"))?;
        if session.cancel.is_some() {
            return Err(invalid("session already has an active prompt"));
        }
        let mut parts = Vec::new();
        for block in request.prompt {
            let ContentBlock::Text(text) = block else {
                return Err(invalid("only text prompts are supported"));
            };
            parts.push(text.text);
        }
        let prompt = parts.join("\n");
        if prompt.trim().is_empty() || prompt.len() > 1024 * 1024 {
            return Err(invalid("expected 1 byte to 1 MiB of text"));
        }
        let (tx, rx) = watch::channel(false);
        session.cancel = Some(tx);
        session.turn += 1;
        Ok((
            Input {
                cwd: session.cwd.clone(),
                session_id: request.session_id,
                turn: session.turn,
                prompt,
            },
            rx,
        ))
    }

    fn cancel(&self, id: &SessionId) {
        if let Some(tx) = self.sessions.get(id).and_then(|s| s.cancel.as_ref()) {
            let _ = tx.send(true);
        }
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let handler = Arc::new(Handler::parse().unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(2);
    }));
    let sessions = Arc::new(Mutex::new(State::default()));
    let (init, new, cancel, close) = (
        sessions.clone(),
        sessions.clone(),
        sessions.clone(),
        sessions.clone(),
    );
    let config = handler.clone();

    Agent
        .v1()
        .name("feat")
        .on_receive_request(
            async move |_request: InitializeRequest, responder, _| {
                let mut state = init.lock().unwrap();
                if state.ready {
                    return responder.respond_with_error(invalid("already initialized"));
                }
                state.ready = true;
                let capabilities = AgentCapabilities::new().session_capabilities(
                    SessionCapabilities::new().close(SessionCloseCapabilities::new()),
                );
                responder.respond(
                    InitializeResponse::new(ProtocolVersion::V1)
                        .agent_info(Implementation::new("feat", env!("CARGO_PKG_VERSION")))
                        .agent_capabilities(capabilities),
                )
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: NewSessionRequest, responder, _| {
                responder.respond_with_result(new.lock().unwrap().create(request, &config))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_notification(
            async move |notification: CancelNotification, _| {
                cancel.lock().unwrap().cancel(&notification.session_id);
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            async move |request: CloseSessionRequest, responder, _| {
                let mut state = close.lock().unwrap();
                state.cancel(&request.session_id);
                if state.sessions.remove(&request.session_id).is_none() {
                    return responder.respond_with_error(invalid("unknown session"));
                }
                responder.respond(CloseSessionResponse::new())
            },
            agent_client_protocol::on_receive_request!(),
        )
        .on_receive_request(
            async move |request: PromptRequest, responder, connection| {
                let (input, cancel) = match sessions.lock().unwrap().begin(request) {
                    Ok(pair) => pair,
                    Err(err) => return responder.respond_with_error(err),
                };
                // SDK callbacks share the connection's event loop. Reserve
                // the session here, then leave it free to process cancel.
                let (handler, sessions, peer) =
                    (handler.clone(), sessions.clone(), connection.clone());
                connection.spawn(async move {
                    let session_id = input.session_id.clone();
                    let outcome = handler
                        .run(input, cancel, |text| {
                            let chunk =
                                ContentChunk::new(ContentBlock::Text(TextContent::new(text)));
                            peer.send_notification(SessionNotification::new(
                                session_id.clone(),
                                SessionUpdate::AgentMessageChunk(chunk),
                            ))
                        })
                        .await;
                    if let Some(session) = sessions.lock().unwrap().sessions.get_mut(&session_id) {
                        session.cancel = None;
                    }
                    responder.respond_with_result(outcome.map(PromptResponse::new))
                })
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_to(Stdio::new())
        .await
}
