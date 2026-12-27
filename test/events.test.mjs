import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Connection, closeConnection } from '../lib/connection.mjs';
import { Thread } from '../lib/threads.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'feat-events-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

// The native server updates items in place. Use the same mutable turn on
// every read to cover progress followed by a completion at the same index.
async function withCodex(fn) {
  const original = Connection.open;
  const turn = { id: 'first', status: 'inProgress', items: [{ type: 'userMessage', content: [{ text: 'private prompt' }] }] };
  const listeners = new Set(), requests = [];
  const t = new Thread({ id: 'test', name: 'probe', cwd: tmp });
  const notify = (method, threadId = t.id, data = {}) => listeners.forEach(f => f(method, { threadId, ...data }));
  Connection.open = async () => ({
    alive: true, close() {},
    listen(f) { listeners.add(f); return () => listeners.delete(f); },
    async request(method, params) {
      requests.push({ method, params });
      if (method === 'thread/read') return { thread: { turns: [turn] } };
      return {};
    },
  });
  try {
    await fn({ t, turn, notify, listeners, requests });
    assert.equal(listeners.size, 0);
  } finally { await closeConnection(); Connection.open = original; }
}

test('cursor handles parallel tool updates and growing text across independent reads', () => withCodex(async ({ t, turn }) => {
  const cmd = { type: 'commandExecution', command: 'foo', status: 'inProgress' };
  const tool = { type: 'mcpToolCall', server: 's', tool: 'read', status: 'inProgress' };
  const msg = { type: 'agentMessage', text: 'checking' };
  turn.items.push(cmd, tool, msg);
  const first = await t.events();
  assert.deepEqual(first.events.map(e => e.kind), ['started', 'command', 'tool', 'message']);
  assert.doesNotMatch(JSON.stringify(first), /private prompt/);
  const after = first.cursor;
  assert.deepEqual((await t.events({ after })).events, []);
  msg.text += ' now';
  Object.assign(cmd, { status: 'completed', exitCode: 0 });
  const second = await t.events({ after });
  const [finish, more] = second.events;
  assert.equal(finish.index, first.events[1].index);
  assert.equal(finish.exitCode, 0);
  assert.equal(more.append, true);
  assert.equal(more.text, ' now');
  assert.deepEqual((await t.events({ after: finish.cursor })).events, [more]);
  assert.deepEqual(await t.events({ after }), second);
  tool.status = 'failed';
  turn.status = 'completed';
  const end = await t.events({ after: second.cursor });
  assert.deepEqual(end.events.map(e => e.kind), ['tool', 'result']);
  assert.equal(end.events[0].status, 'failed');
  assert.equal(end.events[1].result.text, 'checking now');
  assert.deepEqual((await t.events({ after: end.cursor })).events, []);
  await assert.rejects(t.events({ after: 'bogus' }), /invalid event cursor/);
  await assert.rejects(new Thread({ ...t.entry, id: 'other' }).events({ after }), /another thread/);
  turn.id = 'next';
  await assert.rejects(t.events({ after }), /another thread or turn/);
}));

test('Codex notification wakes the stream, allows steering and detaches on break', () => withCodex(async ({ t, turn, notify, listeners, requests }) => {
  let cursor;
  for await (const e of t.stream({ pollMs: 10000, timeoutMs: 2000 })) {
    if (e.kind === 'started') {
      setImmediate(() => {
        turn.items.push({ type: 'agentMessage', text: 'waiting for review' });
        notify('item/completed');
      });
      continue;
    }
    assert.equal(e.kind, 'message');
    await t.steer('continue');
    cursor = e.cursor;
    break;
  }
  assert.ok(cursor);
  assert.equal(listeners.size, 0);
  assert.equal(requests.find(c => c.method === 'turn/steer').params.expectedTurnId, turn.id);
  assert.equal(requests.some(c => c.method === 'turn/interrupt'), false);
  const seen = [];
  const r = await t.wait({ after: cursor, pollMs: 50, timeoutMs: 40, onEvent: e => seen.push(e) });
  assert.equal(r, null);
  assert.deepEqual(seen.map(e => e.kind), ['timeout']);
  assert.equal(seen[0].cursor, cursor);
  turn.status = 'interrupted';
  const result = await t.wait({ after: cursor, onEvent: e => seen.push(e) });
  assert.equal(result.state, 'interrupted');
  assert.deepEqual(seen.map(e => e.kind), ['timeout', 'result']);
}));

test('a later turn cannot silently take over a stream, even after a consumer error', () => withCodex(async ({ t, turn, listeners }) => {
  await assert.rejects(t.wait({ onEvent() { throw new Error('stop reading'); } }), /stop reading/);
  assert.equal(listeners.size, 0);
  await assert.rejects(t.wait({ pollMs: 10, onEvent() { turn.id = 'other'; } }), /new turn/);
  const foreign = new Thread({ ...t.entry, foreign: true });
  await assert.rejects(foreign.events(), /feat did not start/);
}));

test('Codex live command can precede history and complete after a second command', () => withCodex(async ({ t, turn, notify }) => {
  const slow = { type: 'commandExecution', id: 'exec-slow', command: 'sleep 9', status: 'inProgress' };
  const start = () => notify('item/started', t.id, { turnId: turn.id, item: slow });
  const initial = await t.events();
  const next = t.events({ after: initial.cursor, timeoutMs: 2000, pollMs: 10000 });
  setImmediate(() => {
    notify('item/started', t.id, { turnId: 'old', item: { ...slow, id: 'wrong' } });
    start();
  });
  const page = await next;
  assert.deepEqual(page.events.map(e => [e.index, e.status]), [['exec-slow', 'inProgress']]);
  // Polling from another process cannot see that live notice. Its cursor
  // must still be valid even while the daemon omits the active command.
  assert.deepEqual((await t.events({ after: page.cursor })).events, []);
  const seen = [];
  const resumed = t.stream({ after: page.cursor, pollMs: 30, timeoutMs: 2000 });
  setImmediate(() => {
    start();
    turn.items.push({ ...slow, id: 'exec-fast', command: 'pwd', status: 'completed', exitCode: 0 });
  });
  for await (const e of resumed) {
    seen.push([e.kind, e.index, e.status]);
    if (e.index === 'exec-fast') {
      turn.items.push({ ...slow, status: 'completed', exitCode: 0 });
      turn.status = 'completed';
      notify('turn/completed');
    }
  }
  assert.deepEqual(seen, [['command', 'exec-fast', 'completed'], ['command', 'exec-slow', 'completed'], ['result', undefined, undefined]]);
}));
