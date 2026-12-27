//! A space is a local journal. One host may invite members at a time.
//! Membership grants access to the entire journal, with optional write limits.
//! Host code and other processes with direct filesystem access must be trusted.
mod group;
mod journal;
mod membership;

pub use group::{Group, GroupLimits, Invitation, Tool};
pub use journal::{Event, Page, Post, Query};
pub use membership::{Grant, Limits, Presence, Run};

use rusqlite::{Connection, ErrorCode, Transaction, TransactionBehavior};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("invalid input: {0}")]
    Invalid(String),
    #[error("another host owns this space")]
    Busy,
    #[error("the space has no active host, or this membership has ended")]
    Inactive,
    #[error("the run deadline has passed")]
    Expired,
    #[error("not permitted by this membership")]
    Denied,
    #[error("limit reached: {0}")]
    Limit(&'static str),
    #[error("this member name is already in use for this run")]
    Duplicate,
    #[error("topic changed: expected {expected}, found {actual}")]
    Conflict { expected: i64, actual: i64 },
    #[error("id already used for a different post")]
    Reused,
    #[error("storage error: {0}")]
    Storage(#[from] rusqlite::Error),
    #[error("filesystem error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Invalid(_) | Self::Json(_) => "INVALID",
            Self::Busy => "BUSY",
            Self::Inactive => "INACTIVE",
            Self::Expired => "EXPIRED",
            Self::Denied => "DENIED",
            Self::Limit(_) => "LIMIT",
            Self::Duplicate => "DUPLICATE",
            Self::Conflict { .. } => "CONFLICT",
            Self::Reused => "ID_REUSED",
            Self::Storage(_) | Self::Io(_) => "STORAGE",
        }
    }
}

fn invalid(reason: &str) -> Error {
    Error::Invalid(reason.to_owned())
}

fn token() -> Result<String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|_| std::io::Error::other("no OS randomness"))?;
    Ok(format!("{:032x}", u128::from_be_bytes(bytes)))
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn validate(value: &str) -> Result<()> {
    if value.is_empty()
        || value.len() > 128
        || value.trim() != value
        || value.contains(char::is_control)
    {
        return Err(invalid(
            "names, topics and ids must be 1–128 bytes without control characters or surrounding spaces",
        ));
    }
    Ok(())
}

enum Access {
    Reader,
    Host { epoch: i64, _lock: File },
    Member { digest: Vec<u8>, lock: File },
}

/// One SQLite connection. Open a separate handle per process or worker thread.
/// Reading does not require ownership. Only a host can issue memberships.
pub struct Space {
    db: Connection,
    dir: PathBuf,
    access: Access,
}

impl Space {
    /// Open or create a space in a private directory on a local filesystem.
    pub fn open(dir: impl AsRef<Path>) -> Result<Self> {
        let dir = dir.as_ref();
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.recursive(true).create(dir)?;
        // Two fresh connections may race the DELETE -> WAL upgrade.
        // SQLite can report BUSY immediately on a lock upgrade even with
        // busy_timeout. Retry only bootstrap, never a user write or claim.
        let until = Instant::now() + Duration::from_secs(5);
        let mut delay = Duration::from_millis(2);
        loop {
            match Self::initialize(dir) {
                Err(Error::Storage(e))
                    if matches!(
                        e.sqlite_error_code(),
                        Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked)
                    ) && Instant::now() < until =>
                {
                    std::thread::sleep(delay);
                    delay = (delay * 2).min(Duration::from_millis(50));
                }
                result => return result,
            }
        }
    }

    fn initialize(dir: &Path) -> Result<Self> {
        let mut db = Self::connect(dir, true)?;
        let version: u32 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
        match version {
            0 => {
                let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
                // A different opener may have migrated before we got the write lock.
                match tx.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))? {
                    0 => tx.execute_batch(include_str!("schema.sql"))?,
                    1 => {}
                    _ => return Err(invalid("newer space database, update feat-core")),
                }
                tx.commit()?;
            }
            1 => {}
            _ => return Err(invalid("newer space database, update feat-core")),
        }
        Ok(Self {
            db,
            dir: dir.to_owned(),
            access: Access::Reader,
        })
    }

    fn connect(dir: &Path, create: bool) -> Result<Connection> {
        use rusqlite::OpenFlags as Flags;
        let mut flags = Flags::SQLITE_OPEN_READ_WRITE | Flags::SQLITE_OPEN_NO_MUTEX;
        if create {
            flags |= Flags::SQLITE_OPEN_CREATE;
        }
        let db = Connection::open_with_flags(dir.join("space.sqlite3"), flags)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "trusted_schema", "OFF")?;
        if create {
            let mode: String =
                db.pragma_update_and_check(None, "journal_mode", "WAL", |r| r.get(0))?;
            if !mode.eq_ignore_ascii_case("wal") {
                return Err(invalid(
                    "space requires a local filesystem with WAL support",
                ));
            }
        }
        db.pragma_update(None, "synchronous", "FULL")?;
        Ok(db)
    }

    // Never sleep, launch an agent or await I/O from the caller inside a transaction.
    fn transaction<T>(
        &mut self,
        how: TransactionBehavior,
        f: impl FnOnce(&Transaction, &Access) -> Result<T>,
    ) -> Result<T> {
        let tx = self.db.transaction_with_behavior(how)?;
        let result = f(&tx, &self.access)?;
        tx.commit()?;
        Ok(result)
    }
}
