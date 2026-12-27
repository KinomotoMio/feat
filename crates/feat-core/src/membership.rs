use crate::{Access, Error, Result, Space, invalid, now, validate};
use rusqlite::{OptionalExtension, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, TryLockError},
    path::Path,
};

/// Admission and write limits apply to a single run. A slot is reserved as
/// soon as the host issues a grant, including while the agent is starting.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Limits {
    pub max_members: u32,
    pub max_concurrent: u32,
    pub max_posts: u32,
    pub timeout_ms: u32,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_members: 8,
            max_concurrent: 4,
            max_posts: 64,
            timeout_ms: 600_000,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub epoch: i64,
    pub deadline: i64,
    pub max_posts: u32,
}

/// A snapshot of grants, never a claim that a model has read a message.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    pub epoch: i64,
    pub deadline: i64,
    pub active: Vec<String>,
    pub retired: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_posts: Option<u32>,
}

/// Members can read every topic. None permits all topics, an empty list
/// permits no writes. A smaller post limit may be set for a specific member.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Grant {
    pub topics: Option<Vec<String>>,
    pub max_posts: Option<u32>,
}

fn digest(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

impl Space {
    pub fn status(&mut self) -> Result<Presence> {
        self.transaction(TransactionBehavior::Deferred, |db, access| {
            access.check_read(db)?;
            let (epoch, deadline) = db
                .query_row("SELECT epoch, deadline FROM run", [], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()?
                .ok_or(Error::Inactive)?;
            let remaining_posts = match access {
                Access::Member { digest, .. } => Some(db.query_row(
                    "SELECT remaining FROM grants WHERE digest=?1",
                    [digest],
                    |r| r.get(0),
                )?),
                Access::Host { .. } => None,
                Access::Reader => return Err(Error::Denied),
            };
            let mut active = Vec::new();
            let mut retired = Vec::new();
            let mut stmt = db.prepare("SELECT actor, active FROM grants ORDER BY actor")?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let group = if row.get::<_, bool>(1)? {
                    &mut active
                } else {
                    &mut retired
                };
                group.push(row.get(0)?);
            }
            Ok(Presence {
                epoch,
                deadline,
                active,
                retired,
                remaining_posts,
            })
        })
    }

    /// Acquire an OS file lock. Its lifetime is the lifetime of this host
    /// handle. A takeover replaces all grants in the same transaction.
    pub fn acquire(&mut self, limits: Limits) -> Result<Run> {
        if !matches!(self.access, Access::Reader) {
            return Err(Error::Denied);
        }
        if limits.max_concurrent == 0 || limits.max_members == 0 || limits.timeout_ms == 0 {
            return Err(invalid(
                "maxMembers, maxConcurrent and timeoutMs must be positive",
            ));
        }
        let lock = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.dir.join("host.lock"))?;
        let run = self.transaction(TransactionBehavior::Immediate, |db, _| {
            // Take the SQLite write lock first. Otherwise a stale writer could
            // see the new host's file lock before its own grant was deleted.
            match lock.try_lock() {
                Ok(()) => {}
                Err(TryLockError::WouldBlock) => return Err(Error::Busy),
                Err(TryLockError::Error(e)) => return Err(e.into()),
            }
            let deadline = now() + i64::from(limits.timeout_ms);
            db.execute("DELETE FROM grants", [])?;
            let epoch = db.query_row(
                "INSERT OR REPLACE INTO run VALUES (1, COALESCE((SELECT epoch FROM run), 0) + 1, ?1, ?2, ?3, ?4) RETURNING epoch",
                params![deadline, limits.max_members, limits.max_concurrent, limits.max_posts],
                |r| r.get(0),
            )?;
            Ok(Run {
                epoch,
                deadline,
                max_posts: limits.max_posts,
            })
        })?;
        self.access = Access::Host {
            epoch: run.epoch,
            _lock: lock,
        };
        Ok(run)
    }

    /// Issue a credential without recording it in the journal. Pass the result
    /// only to the member's own MCP server, never to a prompt or trace.
    pub fn invite(&mut self, actor: &str, grant: Grant) -> Result<String> {
        validate(actor)?;
        if actor == "@host" {
            return Err(invalid("@host is reserved"));
        }
        if let Some(topics) = &grant.topics {
            if topics.len() > 64 {
                return Err(invalid("at most 64 writable topics"));
            }
            for name in topics {
                validate(name)?;
            }
        }
        let token = crate::token()?;
        self.transaction(TransactionBehavior::Immediate, |db, access| {
            access.host_epoch(db)?;
            let (members, active, posts): (u32,u32,u32) = db.query_row(
                "SELECT max_members, max_concurrent, max_posts FROM run", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            let (used, running): (u32,u32) = db.query_row("SELECT count(*), coalesce(sum(active), 0) FROM grants", [],
                |r| Ok((r.get(0)?, r.get(1)?)))?;
            if used >= members { return Err(Error::Limit("maxMembers")); }
            if running >= active { return Err(Error::Limit("maxConcurrent")); }
            let remaining = grant.max_posts.unwrap_or(posts);
            if remaining > posts { return Err(Error::Limit("maxPosts")); }
            let remaining = if grant.topics.as_ref().is_some_and(Vec::is_empty) { 0 } else { remaining };
            let topics = grant.topics.as_ref().map(serde_json::to_string).transpose()?;
            if db.execute("INSERT INTO grants(actor, digest, topics, remaining) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(actor) DO NOTHING",
                params![actor, digest(&token), topics, remaining])? == 0 { return Err(Error::Duplicate); }
            Ok(token)
        })
    }

    /// Revoke access and release one concurrency slot. The name and lifetime
    /// admission count remain consumed to prevent impersonation and retry loops.
    pub fn revoke(&mut self, actor: &str) -> Result<bool> {
        if !matches!(self.access, Access::Host { .. }) {
            return Err(Error::Denied);
        }
        Ok(self.db.execute(
            "UPDATE grants SET active=0 WHERE actor=?1 AND active=1",
            [actor],
        )? != 0)
    }

    /// A member may discover its own writable topics and remaining budget.
    /// The snapshot is for tool discovery. Each write still checks the live grant.
    pub fn posting_grant(&mut self) -> Result<Grant> {
        self.transaction(TransactionBehavior::Deferred, |db, access| {
            let Access::Member { digest, .. } = access else {
                return Err(Error::Denied);
            };
            access.check_read(db)?;
            let (topics, remaining): (Option<String>, u32) = db.query_row(
                "SELECT topics, remaining FROM grants WHERE digest=?1 AND active=1",
                [digest],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            Ok(Grant {
                topics: topics.as_deref().map(serde_json::from_str).transpose()?,
                max_posts: Some(remaining),
            })
        })
    }

    /// Attach to a live host without creating a new space. Every operation
    /// repeats this check, including every read of a waiting MCP call.
    pub fn join(dir: impl AsRef<Path>, token: &str) -> Result<Self> {
        let dir = dir.as_ref();
        let db = Self::connect(dir, false)?;
        let lock = File::open(dir.join("host.lock"))?;
        let access = Access::Member {
            digest: digest(token),
            lock,
        };
        let mut space = Self {
            db,
            dir: dir.to_owned(),
            access,
        };
        space.transaction(TransactionBehavior::Deferred, |db, access| {
            access.check_read(db)
        })?;
        Ok(space)
    }
}

pub(super) struct Writer {
    pub epoch: i64,
    pub actor: String,
    pub member: bool,
}

impl Access {
    fn host_epoch(&self, db: &Transaction) -> Result<i64> {
        let Self::Host { epoch, .. } = self else {
            return Err(Error::Denied);
        };
        let deadline: i64 =
            db.query_row("SELECT deadline FROM run WHERE epoch=?1", [epoch], |r| {
                r.get(0)
            })?;
        if now() >= deadline {
            return Err(Error::Expired);
        }
        Ok(*epoch)
    }

    pub(super) fn check_read(&self, db: &Transaction) -> Result<()> {
        let Self::Member { digest, lock } = self else {
            return Ok(());
        };
        // A killed host cannot revoke grants on exit. An unlocked file fences
        // its members even before the next host increments the epoch.
        match lock.try_lock_shared() {
            Ok(()) => {
                lock.unlock()?;
                return Err(Error::Inactive);
            }
            Err(TryLockError::WouldBlock) => {}
            Err(TryLockError::Error(e)) => return Err(e.into()),
        }
        let deadline: i64 = db
            .query_row(
                "SELECT deadline FROM run, grants WHERE digest=?1 AND active=1",
                [digest],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(Error::Inactive)?;
        if now() >= deadline {
            return Err(Error::Expired);
        }
        Ok(())
    }

    pub(super) fn writer(&self, db: &Transaction, topic: &str) -> Result<Writer> {
        if let Self::Member { digest, .. } = self {
            self.check_read(db)?;
            let (epoch, actor, topics): (i64, String, Option<String>) = db.query_row(
                "SELECT epoch, actor, topics FROM run, grants WHERE digest=?1 AND active=1",
                [digest],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            if let Some(topics) = topics
                && !serde_json::from_str::<Vec<String>>(&topics)?
                    .iter()
                    .any(|t| t == topic)
            {
                return Err(Error::Denied);
            }
            Ok(Writer {
                epoch,
                actor,
                member: true,
            })
        } else {
            Ok(Writer {
                epoch: self.host_epoch(db)?,
                actor: "@host".to_owned(),
                member: false,
            })
        }
    }
}
