-- One directory per space. The journal is never rewritten when a run ends.
CREATE TABLE IF NOT EXISTS run (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    epoch INTEGER NOT NULL,
    deadline INTEGER NOT NULL,
    max_members INTEGER NOT NULL,
    max_concurrent INTEGER NOT NULL,
    max_posts INTEGER NOT NULL
) STRICT;

-- Capabilities last at most one epoch. Store only a digest of the bearer token.
CREATE TABLE IF NOT EXISTS grants (
    actor TEXT PRIMARY KEY,
    digest BLOB NOT NULL UNIQUE,
    topics TEXT,
    remaining INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY,
    epoch INTEGER NOT NULL,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    topic TEXT NOT NULL,
    body TEXT NOT NULL,
    refs TEXT NOT NULL,
    expect INTEGER,
    id TEXT,
    dedup_epoch INTEGER NOT NULL,
    UNIQUE (dedup_epoch, actor, id)
) STRICT;
CREATE INDEX IF NOT EXISTS by_topic ON events (topic, seq);
PRAGMA user_version = 1;
