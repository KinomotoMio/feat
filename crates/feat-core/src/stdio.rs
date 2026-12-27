//! Both stdio endpoints use one connection and a bounded queue. No pending
//! read owns a transaction, a worker thread or a timer in the parent process.
use super::{mcp, read, reply, send};
use feat_core::{Error, Page, Query, Result, Space};
use serde_json::{Value, json};
use std::{
    io,
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::{Duration, Instant},
};

const TICK: Duration = Duration::from_millis(80);

#[derive(Clone, Copy)]
pub enum Wire {
    Host,
    Tool { modern: bool },
}

impl Wire {
    fn payload(self, space: &mut Space, page: Page) -> Result<Value> {
        let mut data = json!(page);
        if matches!(self, Self::Tool { .. }) {
            data["run"] = json!(space.status()?);
        }
        Ok(data)
    }
}

struct Pending {
    id: Value,
    wire: Wire,
    query: Query,
    deadline: Instant,
}

#[derive(Default)]
pub struct Reads(Vec<Pending>);

impl Reads {
    pub fn begin(
        &mut self,
        space: &mut Space,
        id: &Value,
        wire: Wire,
        mut args: Value,
    ) -> Result<Option<Value>> {
        let ms = args
            .as_object_mut()
            .and_then(|a| a.remove("timeoutMs"))
            .map(serde_json::from_value::<u64>)
            .transpose()?
            .unwrap_or_default();
        let (max_ms, capacity) = match wire {
            Wire::Host => (i32::MAX as u64, 128),
            Wire::Tool { .. } => (15_000, 8),
        };
        if ms > max_ms {
            return Err(Error::Invalid(format!("timeoutMs exceeds {max_ms}")));
        }
        let query: Query = serde_json::from_value(args)?;
        let page = space.scan(query.clone())?;
        if ms == 0 || !page.events.is_empty() {
            return wire.payload(space, page).map(Some);
        }
        if self.0.len() >= capacity {
            return Err(Error::Limit("pending reads"));
        }
        self.0.push(Pending {
            id: id.clone(),
            wire,
            query,
            deadline: Instant::now() + Duration::from_millis(ms),
        });
        Ok(None)
    }

    pub fn cancel(&mut self, id: &Value) -> bool {
        let before = self.0.len();
        self.0.retain(|p| p.id != *id);
        self.0.len() < before
    }

    fn poll(&mut self, space: &mut Space) -> io::Result<()> {
        for i in (0..self.0.len()).rev() {
            let p = &self.0[i];
            let page = space.scan(p.query.clone());
            if page.as_ref().is_ok_and(|p| p.events.is_empty()) && Instant::now() < p.deadline {
                continue;
            }
            let result = page.and_then(|page| p.wire.payload(space, page));
            send(&match p.wire {
                Wire::Host => reply(&p.id, result),
                Wire::Tool { modern } => mcp::tool(&p.id, modern, result),
            })?;
            self.0.swap_remove(i);
        }
        Ok(())
    }
}

pub fn serve(
    mut space: Space,
    mut handle: impl FnMut(&mut Space, &mut Reads, Option<Value>) -> Option<Value>,
) -> io::Result<()> {
    let (tx, rx) = mpsc::sync_channel(16);
    thread::spawn(move || {
        let mut input = io::stdin().lock();
        while let Ok(Some(msg)) = read(&mut input) {
            if tx.send(msg).is_err() {
                break;
            }
        }
    });
    let mut reads = Reads::default();
    let mut poll_at = Instant::now() + TICK;
    loop {
        let next = reads.0.iter().map(|p| p.deadline).min();
        let msg = match next {
            Some(deadline) => rx.recv_timeout(
                deadline
                    .min(poll_at)
                    .saturating_duration_since(Instant::now()),
            ),
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        let mut wrote = false;
        match msg {
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
            Err(RecvTimeoutError::Timeout) => {}
            Ok(request) => {
                // Wake same-process readers immediately after a write. Other
                // processes can commit independently between polling ticks.
                wrote = request
                    .as_ref()
                    .is_some_and(|m| m["op"] == "post" || m["params"]["name"] == "space_post");
                if let Some(response) = handle(&mut space, &mut reads, request) {
                    send(&response)?;
                }
            }
        }
        let now = Instant::now();
        if wrote || now >= poll_at || next.is_some_and(|deadline| now >= deadline) {
            reads.poll(&mut space)?;
            poll_at = now + TICK;
        }
    }
}
