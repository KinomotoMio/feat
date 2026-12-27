//! Native half of scripts/measure.mjs. Same single-writer, warmed-up journal.
//! The JSON body is exactly 1024 bytes including its enclosing quotes.
use feat_core::{Limits, Post, Space};
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let mut host = Space::open(dir.path())?;
    host.acquire(Limits::default())?;
    let payload = "x".repeat(1022);
    for _ in 0..100 {
        host.post(Post::new("sample", payload.clone()))?;
    }
    let mut samples = vec![];
    for _ in 0..1000 {
        let start = Instant::now();
        let _event = host.post(Post::new("sample", payload.clone()))?;
        samples.push(start.elapsed().as_nanos());
    }
    println!("{}", serde_json::to_string(&samples)?);
    Ok(())
}
