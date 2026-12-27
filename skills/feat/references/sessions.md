# Using an existing session

An earlier session often holds context you would otherwise have to rebuild. feat works with any Codex, Claude Code or `agy` session on this machine, not only the ones it started. Name one by `codex:<id>`, `claude:<id>`, `agy:<id>`, a `codex://threads/<id>` link, or the id exactly as obelisk prints it (`config-<hash>:<id>` is Claude Code, `antigravity:<id>` is Antigravity).

1. **Find it.** The user usually describes a session rather than giving its id. Search with obelisk if it is installed; otherwise ask the user for the link. Try several wordings, and judge the candidates by reading around the matches, not by title alone.
2. **Read it.** If the record already answers the question, stop there. `feat show <session>` gives the state and latest steps.
3. **Ask it** when the record does not settle the matter, for example why something was rejected or what was left unverified:

   ```bash
   feat ask codex:<id> "Why did we decide against the SDK? What was never verified?"
   ```

   The question goes to a temporary read-only copy, so the original session is not changed, even if it is running. Each question starts from the original again and does not see earlier questions.
4. **Continue from it** when the work itself should go on with that context. This starts a new feat thread on the same agent that knows the whole conversation; the original stays as it was, though Codex will not delete it while the new thread exists. To move work to a different agent, `ask` first and put the answer in the new brief:

   ```bash
   feat start api-auth-2 --from codex:<id> --worktree -f next-step.md
   ```

Keep in mind:

- **Not found is not the same as never discussed.** Say what you searched. For Chinese, Japanese or Korean words, obelisk's `search()` misses text inside a sentence; match substrings with `sql()` instead, for example `sql("select session_id, count(*) n from messages where content_type = 'text' and text like ? group by session_id order by n desc limit 20", "%登录过期%")`. If obelisk warns about an incomplete inventory, recent sessions may be missing.
- **Say which session an answer came from.** If two candidates remain plausible, show both to the user instead of picking one; the wrong session answers just as confidently.
- **An answer is that session's recollection**, not a check of the current code. Verify what you are going to rely on.
- **The state of a session feat did not start can be uncertain.** Codex reports a session that is running in another app as interrupted, and `show` says so. feat does not steer, stop or add turns to such sessions.
- **A session its agent has deleted is gone.** Claude Code deletes old ones by itself. A history search may still have the text, and you can quote that as what the search returned, but the session cannot be asked, continued or replayed. Say so plainly instead of presenting the old text as its answer.
- An archived Codex session can be read as it is; bring it back with `feat encore <session>` before you ask it or continue from it. Claude Code sessions are looked up in `CLAUDE_CONFIG_DIR`, `~/.claude`, and any directories listed under `claude.configDirs` in `~/.feat/config.json`; if one is not found, tell the user which directories were searched. For Antigravity, feat reaches the conversations of the `agy` command, not those of the desktop app, and cannot tell whether one is running.

## Cleaned-up directories

A deleted worktree or temporary directory does not erase hosted turn logs. Read them with `feat show`, `feat events` or `feat result`. To resume in a different checkout, start a new thread on the same built-in agent and explicitly pick an existing directory.

```bash
feat start review-again --from review -C /absolute/path/to/checkout --read-only "Check the fix"
```

Check that the checkout contains the intended revision. The new thread gets the conversation, not the old checkout's uncommitted files. A generic ACP provider has no portable fork. Restore the original directory before using `send` if the provider supports continuation.
