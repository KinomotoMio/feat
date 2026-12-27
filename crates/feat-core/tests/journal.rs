use feat_core::{Error, Grant, Limits, Post, Query, Space};
use serde_json::json;
use std::{
    sync::{Arc, Barrier},
    thread,
    time::Duration,
};
use tempfile::{TempDir, tempdir};

fn run(limits: Limits) -> (TempDir, Space) {
    let dir = tempdir().unwrap();
    let mut host = Space::open(dir.path()).unwrap();
    host.acquire(limits).unwrap();
    (dir, host)
}

#[test]
fn evidence_and_idempotent_cas_survive_restart() {
    let (dir, mut host) = run(Limits::default());
    let mut p = Post::new("plan", json!({"title":"蓝图"}));
    p.expect = Some(0);
    p.id = Some("seed".into());
    let seed = host.post(p.clone()).unwrap();
    assert_eq!(seed.seq, 1);
    let mut other = Space::open(&dir).unwrap();
    assert!(matches!(other.acquire(Limits::default()), Err(Error::Busy)));
    assert!(matches!(other.post(p.clone()), Err(Error::Denied)));
    let mut update = Post::new("plan", "better");
    update.refs = vec![seed.seq];
    update.expect = Some(seed.seq);
    let event = host.post(update).unwrap();
    drop(host);
    let run = other.acquire(Limits::default()).unwrap();
    assert_eq!(run.epoch, 2);
    assert_eq!(other.post(p.clone()).unwrap(), seed);
    p.body = json!("different");
    assert!(matches!(other.post(p), Err(Error::Reused)));
    assert_eq!(other.latest("plan").unwrap(), Some(event));
    assert!(other.latest("empty").unwrap().is_none());
}

#[test]
fn one_winner_for_a_shared_topic_and_no_lost_appends() {
    let (dir, mut host) = run(Limits {
        max_members: 16,
        max_concurrent: 16,
        ..Limits::default()
    });
    let gate = Arc::new(Barrier::new(16));
    let workers: Vec<_> = (0..16)
        .map(|i| {
            let token = host
                .invite(&format!("worker-{i}"), Grant::default())
                .unwrap();
            let mut member = Space::join(&dir, &token).unwrap();
            let gate = gate.clone();
            thread::spawn(move || {
                gate.wait();
                let mut claim = Post::new("slot", i);
                claim.expect = Some(0);
                let win = match member.post(claim) {
                    Ok(_) => true,
                    Err(Error::Conflict { actual: 1, .. }) => false,
                    other => panic!("unexpected result {other:?}"),
                };
                for j in 0..8 {
                    member.post(Post::new("samples", json!([i, j]))).unwrap();
                }
                win
            })
        })
        .collect();
    assert_eq!(
        workers
            .into_iter()
            .map(|w| w.join().unwrap())
            .filter(|&win| win)
            .count(),
        1
    );
    let mut after = 0;
    loop {
        let page = host
            .scan(Query {
                after,
                limit: 7,
                ..Query::default()
            })
            .unwrap();
        for event in page.events {
            after += 1;
            assert_eq!(event.seq, after);
        }
        assert_eq!(after, page.cursor);
        if !page.more {
            break;
        }
    }
    assert_eq!(after, 129);
    let page = host
        .scan(Query {
            topic: Some("slot".into()),
            ..Query::default()
        })
        .unwrap();
    assert_eq!((page.cursor, page.more), (1, false));
    assert!(
        host.scan(Query {
            after: 130,
            ..Query::default()
        })
        .is_err()
    );
}

#[test]
fn authority_is_bound_to_a_grant_and_failed_writes_do_not_spend_quota() {
    let (dir, mut host) = run(Limits {
        max_concurrent: 1,
        max_members: 2,
        max_posts: 1,
        ..Limits::default()
    });
    let token = host
        .invite(
            "alpha",
            Grant {
                topics: Some(vec!["only".into()]),
                max_posts: None,
            },
        )
        .unwrap();
    assert!(matches!(
        host.invite("beta", Grant::default()),
        Err(Error::Limit("maxConcurrent"))
    ));
    assert!(Space::join(&dir, "unknown").is_err());
    let mut member = Space::join(&dir, &token).unwrap();
    assert!(matches!(
        member.invite("beta", Grant::default()),
        Err(Error::Denied)
    ));
    assert!(matches!(
        member.acquire(Limits::default()),
        Err(Error::Denied)
    ));
    assert!(matches!(member.revoke("alpha"), Err(Error::Denied)));
    assert!(matches!(
        member.post(Post::new("else", 0)),
        Err(Error::Denied)
    ));
    let mut p = Post::new("only", json!("ok"));
    p.refs = vec![1];
    assert!(matches!(member.post(p.clone()), Err(Error::Invalid(_))));
    p.refs.clear();
    p.expect = Some(2);
    assert!(matches!(
        member.post(p.clone()),
        Err(Error::Conflict { actual: 0, .. })
    ));
    p.expect = Some(0);
    p.id = Some("retry".into());
    let first = member.post(p.clone()).unwrap();
    assert_eq!(first.actor, "alpha");
    assert_eq!(member.post(p).unwrap(), first);
    assert!(matches!(
        member.post(Post::new("only", 0)),
        Err(Error::Limit("maxPosts"))
    ));
    assert!(host.revoke("alpha").unwrap());
    assert!(!host.revoke("alpha").unwrap());
    assert!(matches!(
        member.scan(Query::default()),
        Err(Error::Inactive)
    ));
    assert!(matches!(
        host.invite("alpha", Grant::default()),
        Err(Error::Duplicate)
    ));
    let token = host
        .invite(
            "beta",
            Grant {
                topics: Some(vec![]),
                ..Grant::default()
            },
        )
        .unwrap();
    let mut reader = Space::join(&dir, &token).unwrap();
    assert_eq!(reader.latest("only").unwrap(), Some(first));
    assert!(matches!(
        reader.post(Post::new("only", 0)),
        Err(Error::Denied)
    ));
    host.revoke("beta").unwrap();
    assert!(matches!(
        host.invite("gamma", Grant::default()),
        Err(Error::Limit("maxMembers"))
    ));
}

#[test]
fn a_disconnected_member_cannot_act_before_or_after_takeover() {
    let (dir, mut host) = run(Limits::default());
    let token = host.invite("a", Grant::default()).unwrap();
    let mut old = Space::join(&dir, &token).unwrap();
    drop(host);
    assert!(matches!(old.latest("a"), Err(Error::Inactive)));
    let mut next = Space::open(&dir).unwrap();
    next.acquire(Limits::default()).unwrap();
    let current = next.invite("a", Grant::default()).unwrap();
    assert!(matches!(old.post(Post::new("a", 1)), Err(Error::Inactive)));
    assert!(Space::join(&dir, &token).is_err());
    assert_eq!(
        Space::join(&dir, &current)
            .unwrap()
            .post(Post::new("a", 1))
            .unwrap()
            .epoch,
        2
    );
}

#[test]
fn the_deadline_blocks_members_and_new_work_but_the_trace_is_readable() {
    let (dir, mut host) = run(Limits {
        timeout_ms: 125,
        ..Limits::default()
    });
    let token = host.invite("a", Grant::default()).unwrap();
    let mut a = Space::join(&dir, &token).unwrap();
    host.post(Post::new("a", 1)).unwrap();
    thread::sleep(Duration::from_millis(150));
    assert!(matches!(
        host.invite("b", Grant::default()),
        Err(Error::Expired)
    ));
    assert!(matches!(a.latest("a"), Err(Error::Expired)));
    assert!(matches!(a.post(Post::new("a", 2)), Err(Error::Expired)));
    assert_eq!(host.scan(Query::default()).unwrap().cursor, 1);
}

#[test]
fn reject_malformed_inputs_and_future_database_versions() {
    let (dir, mut host) = run(Limits::default());
    for topic in ["", " leading", "bad\nname", &"x".repeat(129)] {
        assert!(matches!(
            host.post(Post::new(topic, 1)),
            Err(Error::Invalid(_))
        ));
    }
    assert!(host.post(Post::new("topic", "x".repeat(16384))).is_err());
    assert!(host.invite("@host", Grant::default()).is_err());
    assert!(serde_json::from_value::<Post>(json!({"topic":"x","body": 1,"actor":"fake"})).is_err());
    drop(host);
    rusqlite::Connection::open(dir.path().join("space.sqlite3"))
        .unwrap()
        .pragma_update(None, "user_version", 999)
        .unwrap();
    assert!(matches!(Space::open(&dir), Err(Error::Invalid(_))));
}

#[test]
fn concurrent_first_open_returns_one_host_and_only_busy_contenders() {
    for _ in 0..4 {
        let dir = tempdir().unwrap();
        let gate = Arc::new(Barrier::new(16));
        let contenders: Vec<_> = (0..16)
            .map(|_| {
                let path = dir.path().join("fresh");
                let gate = gate.clone();
                thread::spawn(move || {
                    gate.wait();
                    let mut space = Space::open(path)?;
                    space.acquire(Limits::default())?;
                    Ok::<_, Error>(space)
                })
            })
            .collect();
        let outcomes: Vec<_> = contenders.into_iter().map(|c| c.join().unwrap()).collect();
        assert_eq!(outcomes.iter().filter(|r| r.is_ok()).count(), 1);
        for candidate in &outcomes {
            if let Err(e) = candidate {
                assert!(matches!(e, Error::Busy), "unexpected contender error: {e}");
            }
        }
    }
}
