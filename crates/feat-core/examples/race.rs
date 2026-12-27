//! Run with: cargo run --example race
//! Native coordination with no JavaScript runtime or agent credentials.
use feat_core::{Error, Grant, Limits, Post, Query, Space};
use std::{sync::Barrier, thread};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let mut host = Space::open(dir.path())?;
    host.acquire(Limits::default())?;
    let barrier = Barrier::new(2);
    thread::scope(|scope| -> feat_core::Result<()> {
        for actor in ["left", "right"] {
            let token = host.invite(actor, Grant::default())?;
            let mut member = Space::join(&dir, &token)?;
            let gate = &barrier;
            scope.spawn(move || {
                gate.wait();
                let mut claim = Post::new("owner", actor);
                claim.expect = Some(0);
                match member.post(claim) {
                    Ok(_) => (),
                    Err(Error::Conflict { actual, .. }) => {
                        let mut ack = Post::new("ack", "I'll review");
                        ack.refs.push(actual);
                        member.post(ack).unwrap();
                    }
                    Err(err) => panic!("{err}"),
                }
            });
        }
        Ok(())
    })?;
    for event in host.scan(Query::default())?.events {
        println!("{}", serde_json::to_string(&event)?);
    }
    Ok(())
}
