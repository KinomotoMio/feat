//! Offline, native ACP handler. Launch via feat-acp with an explicit FEAT_HOME.
//! Each editor session has a persistent notebook. No model or Node required.
use feat_core::{Limits, Post, Space};
use serde::Deserialize;
use serde_json::json;
use std::{env, io, path::PathBuf};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    session_id: String,
    turn: u64,
    prompt: String,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut line = String::new();
    io::stdin().read_line(&mut line)?;
    let input: Input = serde_json::from_str(&line)?;
    if input.session_id.len() != 32 || !input.session_id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("invalid session id".into());
    }
    let root = PathBuf::from(env::var_os("FEAT_HOME").ok_or("set FEAT_HOME")?);
    if !root.is_absolute() {
        return Err("use an absolute FEAT_HOME".into());
    }
    let name = format!("notes-{}", input.session_id);
    let mut space = Space::open(root.join("spaces").join(&name))?;
    space.acquire(Limits::default())?;
    let mut note = Post::new("note", input.prompt);
    note.id = Some(format!("turn-{}", input.turn));
    let seq = space.post(note)?.seq;
    println!(
        "{}",
        json!({"text":format!("Saved note #{seq} in {name}.")})
    );
    Ok(())
}
