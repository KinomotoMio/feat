use crate::{Error, Result, Space, invalid, now, validate};
use rusqlite::{OptionalExtension, Row, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

/// A successful append has a unique, permanent sequence number in this space.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Event {
    pub seq: i64,
    pub epoch: i64,
    pub at: i64,
    pub actor: String,
    pub topic: String,
    pub body: Value,
    pub refs: Vec<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expect: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

impl Event {
    fn read(r: &Row) -> rusqlite::Result<Self> {
        let json = |i: usize| {
            move |e: serde_json::Error| {
                rusqlite::Error::FromSqlConversionFailure(
                    i,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            }
        };
        Ok(Event {
            seq: r.get(0)?,
            epoch: r.get(1)?,
            at: r.get(2)?,
            actor: r.get(3)?,
            topic: r.get(4)?,
            body: serde_json::from_str(&r.get::<_, String>(5)?).map_err(json(5))?,
            refs: serde_json::from_str(&r.get::<_, String>(6)?).map_err(json(6))?,
            expect: r.get(7)?,
            id: r.get(8)?,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Post {
    pub topic: String,
    pub body: Value,
    #[serde(default)]
    pub refs: Vec<i64>,
    /// Compare to the last sequence on this topic, or zero for "absent".
    pub expect: Option<i64>,
    /// Retry key. Host keys span runs. Member keys last for one membership.
    pub id: Option<String>,
}

impl Post {
    pub fn new(topic: impl Into<String>, body: impl Into<Value>) -> Self {
        Self {
            topic: topic.into(),
            body: body.into(),
            refs: vec![],
            expect: None,
            id: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Query {
    pub after: i64,
    pub topic: Option<String>,
    pub limit: u32,
}

impl Default for Query {
    fn default() -> Self {
        Self {
            after: 0,
            topic: None,
            limit: 32,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Page {
    pub events: Vec<Event>,
    pub cursor: i64,
    pub more: bool,
}

impl Space {
    /// Idempotency, conditional append, causal references and post quota
    /// share one linearization point, even for unrelated OS processes.
    pub fn post(&mut self, post: Post) -> Result<Event> {
        let Post {
            topic,
            body,
            refs,
            expect,
            id,
        } = post;
        validate(&topic)?;
        if let Some(key) = &id {
            validate(key)?;
        }
        if expect.is_some_and(|s| s < 0) {
            return Err(invalid("expect must be nonnegative"));
        }
        if refs.len() > 32 || refs.iter().collect::<HashSet<_>>().len() != refs.len() {
            return Err(invalid("at most 32 distinct references"));
        }
        let payload = serde_json::to_string(&body)?;
        if payload.len() > 16 * 1024 {
            return Err(invalid("body exceeds 16 KiB"));
        }
        self.transaction(TransactionBehavior::Immediate, |db, access| {
            let author = access.writer(db, &topic)?;
            let epoch = author.epoch;
            let actor = author.actor;
            let dedup_epoch = if author.member { epoch } else { 0 };
            if let Some(key) = &id
                && let Some(prior) = db
                    .query_row(
                        "SELECT * FROM events WHERE dedup_epoch=?1 AND actor=?2 AND id=?3",
                        params![dedup_epoch, actor, key],
                        Event::read,
                    )
                    .optional()?
            {
                return if prior.topic == topic
                    && prior.body == body
                    && prior.refs == refs
                    && prior.expect == expect
                {
                    Ok(prior)
                } else {
                    Err(Error::Reused)
                };
            }
            if let Some(expected) = expect {
                let actual: i64 = db.query_row(
                    "SELECT coalesce(max(seq),0) FROM events WHERE topic=?1",
                    [&topic],
                    |r| r.get(0),
                )?;
                if expected != actual {
                    return Err(Error::Conflict { expected, actual });
                }
            }
            // No deletion and no arbitrary sequence numbers. Check every
            // reference anyway so a damaged journal cannot invent evidence.
            if !refs.is_empty() {
                let mut exists = db.prepare("SELECT 1 FROM events WHERE seq=?1")?;
                for &seq in &refs {
                    if !exists.exists([seq])? {
                        return Err(invalid("reference is not in this space"));
                    }
                }
            }
            if author.member
                && db.execute(
                    "UPDATE grants SET remaining=remaining-1 WHERE actor=?1 AND remaining>0",
                    [&actor],
                )? == 0
            {
                return Err(Error::Limit("maxPosts"));
            }
            let at = now();
            let seq = db.query_row(
                "INSERT INTO events(epoch, at, actor, topic, body, refs, expect, id, dedup_epoch)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING seq",
                params![
                    epoch,
                    at,
                    actor,
                    topic,
                    payload,
                    serde_json::to_string(&refs)?,
                    expect,
                    id,
                    dedup_epoch
                ],
                |r| r.get(0),
            )?;
            Ok(Event {
                seq,
                epoch,
                at,
                actor,
                topic,
                body,
                refs,
                expect,
                id,
            })
        })
    }

    pub fn latest(&mut self, topic: &str) -> Result<Option<Event>> {
        validate(topic)?;
        self.transaction(TransactionBehavior::Deferred, |db, access| {
            access.check_read(db)?;
            Ok(db
                .query_row(
                    "SELECT * FROM events WHERE topic=?1 ORDER BY seq DESC LIMIT 1",
                    [topic],
                    Event::read,
                )
                .optional()?)
        })
    }

    /// Read exclusively after a cursor. Each consumer owns its own cursor.
    /// A topic filter uses the same global sequence as the unfiltered log.
    pub fn scan(&mut self, query: Query) -> Result<Page> {
        let Query {
            after,
            topic,
            limit,
        } = query;
        if let Some(t) = &topic {
            validate(t)?;
        }
        if !(1..=128).contains(&limit) || after < 0 {
            return Err(invalid("limit must be 1–128 and after nonnegative"));
        }
        self.transaction(TransactionBehavior::Deferred, |db, access| {
            access.check_read(db)?;
            let head: i64 =
                db.query_row("SELECT coalesce(max(seq),0) FROM events", [], |r| r.get(0))?;
            if after > head {
                return Err(invalid("cursor exceeds journal length"));
            }
            let mut events = if let Some(name) = topic {
                db.prepare("SELECT * FROM events WHERE topic=?1 AND seq>?2 ORDER BY seq LIMIT ?3")?
                    .query_map(params![name, after, limit + 1], Event::read)?
                    .collect::<rusqlite::Result<Vec<_>>>()?
            } else {
                db.prepare("SELECT * FROM events WHERE seq>?1 ORDER BY seq LIMIT ?2")?
                    .query_map(params![after, limit + 1], Event::read)?
                    .collect::<rusqlite::Result<Vec<_>>>()?
            };
            let more = events.len() > limit as usize;
            events.truncate(limit as usize);
            let cursor = events.last().map(|e| e.seq).unwrap_or(after);
            Ok(Page {
                events,
                cursor,
                more,
            })
        })
    }
}
