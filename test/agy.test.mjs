import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { execFileSync, spawn, spawnSync } from 'node:child_process';

// A stand-in for the agy command: a small ACP server that keeps conversations as files and acts on
// keywords in the prompt.
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), { randomUUID } = require('crypto');
const args = process.argv.slice(2), root = path.join(process.env.HOME, '.gemini/antigravity-cli');
const log = (e) => fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(e) + '\\n'); log({ args });
const db = (id) => path.join(root, 'conversations', id + '.db'), brain = (id) => path.join(root, 'brain', id);
if (args[0] === 'models') { console.log('Fetching available models...\\ngem-low\\tGem (Low)'); process.exit(0); }
if (args[0] === 'conversations') { fs.rmSync(db(args[3])); process.exit(0); }
if (args[0] !== 'acp') process.exit(0);
const out = (m) => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }));
const update = (sessionId, u) => out({ method: 'session/update', params: { sessionId, update: u } });
const say = (id, text) => { for (const t of text.match(/.{1,3}/gs)) update(id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } }); };
const config = { configOptions: [{ id: 'model', options: [{ value: 'gem' }, { value: 'gem-pro' }] }] };
let running = null, asked = null;
const make = (from) => { const id = randomUUID(); fs.mkdirSync(path.dirname(db(id)), { recursive: true }); fs.mkdirSync(brain(id), { recursive: true }); from ? fs.copyFileSync(db(from), db(id)) : fs.writeFileSync(db(id), ''); return id; };
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l), p = m.params ?? {}, ok = (result) => out({ id: m.id, result }); if (m.method) log({ method: m.method, params: p });
  if (!m.method) { log({ answer: m.result }); return asked?.(m.result.outcome.optionId); }
  if (m.method === 'initialize') return ok({ protocolVersion: 1 });
  if (m.method === 'session/new') return ok({ sessionId: make(), ...config });
  if (m.method === 'session/fork') return ok({ sessionId: make(p.sessionId), ...config });
  if (m.method === 'session/resume') return ok(config);
  if (m.method === 'session/list') return ok(p.cursor ? { sessions: fs.readdirSync(path.join(root, 'conversations')).map((f) => ({ sessionId: f.slice(0, -3), cwd: process.env.FAKE_WORK, title: 'Theirs', updatedAt: 'then' })) } : { sessions: [], nextCursor: 'more' });
  if (m.method === 'session/load') { update(p.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hello' } }); say(p.sessionId, 'hi there'); return ok({}); }
  if (m.method === 'session/cancel') { const r = running; running = null; clearTimeout(r?.timer); return r?.end('cancelled'); }
  if (m.method !== 'session/prompt') return ok({});
  const id = p.sessionId, text = p.prompt.filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (running) { clearTimeout(running.timer); running.end('end_turn'); }
  const end = (stopReason) => ok({ stopReason });
  if (text.includes('DRAW')) {
    update(id, { sessionUpdate: 'tool_call', toolCallId: 'draw', kind: 'other', name: 'invoke_subagent', status: 'in_progress' });
    say(id, 'drawing');
    fs.writeFileSync(path.join(brain(id), 'drawing.png'), 'x');
    running = { end, timer: setTimeout(() => end('end_turn'), 20000) };
    return;
  }
  if (text.includes('SLOW')) { running = { end, timer: setTimeout(() => end('end_turn'), 20000) }; return; }
  running = null; fs.appendFileSync(db(id), text + '\\n');
  if (text.includes('CRASH')) { console.error('boom'); process.exit(3); }
  if (/DENY|READ|ESCAPE/.test(text)) {
    asked = (option) => { if (option === 'yes') say(id, 'ran it'); end('end_turn'); };
    return out({ id: 900, method: 'session/request_permission', params: { sessionId: id, toolCall: { kind: text.includes('DENY') ? 'edit' : 'execute', title: 'the action', rawInput: text.includes('ESCAPE') ? { BypassSandbox: true } : {} }, options: [{ optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] } });
  }
  if (text.includes('WORK')) {
    update(id, { sessionUpdate: 'tool_call', toolCallId: 'a', kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'false' } }); update(id, { sessionUpdate: 'tool_call_update', toolCallId: 'a', kind: 'execute', status: 'completed', rawOutput: { exit_code: 7 } });
    update(id, { sessionUpdate: 'tool_call', toolCallId: 'b', kind: 'edit', status: 'in_progress', locations: [{ path: '/x' }] }); update(id, { sessionUpdate: 'tool_call_update', toolCallId: 'b', kind: 'edit', status: 'completed' });
    fs.writeFileSync(path.join(brain(id), 'pic_1.png'), 'x');
  }
  say(id, text.includes('JSON Schema') ? '\`\`\`json\\n{"ok":true}\\n\`\`\`' : text.includes('and this') ? 'slow + and this' : 'reply'); end('end_turn');
});
`;

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'feat-agy-')));
const bin = path.join(tmp, 'bin'), work = path.join(tmp, 'work'), root = path.join(tmp, '.gemini/antigravity-cli');
for (const d of [bin, work]) fs.mkdirSync(d);
fs.writeFileSync(path.join(bin, 'agy'), FAKE, { mode: 0o755 });
Object.assign(process.env, { HOME: tmp, FEAT_HOME: path.join(tmp, '.feat'), PATH: `${bin}:${process.env.PATH}`, FAKE_LOG: path.join(tmp, 'log'), FAKE_WORK: work });
delete process.env.CLAUDE_CONFIG_DIR;
execFileSync('git', ['init', '-q', work]);
const { start, thread, ask, forget } = await import('../lib/threads.mjs');
const { listAgyModels } = await import('../lib/agy.mjs');
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const log = () => fs.readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const sent = (method) => log().filter((e) => e.method === method).map((e) => e.params);
const conversations = () => fs.readdirSync(path.join(root, 'conversations')).sort();
let n = 0;
const launch = (prompt, opts = {}) => start({ name: `a${++n}`, agent: 'agy', cwd: work, prompt, ...opts });
const finish = (t) => t.wait({ timeoutMs: 8000, pollMs: 50 });

test('a turn reports steps, changes and pictures in the shared shape', async () => {
  const t = await launch('WORK', { model: 'gem-pro-low' });
  const r = await finish(thread(t.name));
  assert.deepEqual([r.state, r.text, r.agent, r.id], ['completed', 'reply', 'agy', t.id]);
  assert.deepEqual(r.commands, [{ command: 'false', exitCode: 7, status: 'failed' }]);
  assert.deepEqual(r.filesChanged, ['/x']);
  assert.deepEqual(r.images, [{ path: path.join(root, 'brain', t.id, 'pic_1.png'), status: 'completed' }]);
  assert.deepEqual((await t.peek()).steps.map((s) => s.kind), ['input', 'command', 'files', 'message']);
  assert.deepEqual(sent('session/set_config_option').map((p) => p.value), ['gem-pro', 'low']);
  await t.send('again');
  assert.deepEqual((await finish(t)).images, []);
  assert.equal(sent('session/resume').at(-1).sessionId, t.id);
  await assert.rejects(launch('x', { model: 'nope' }), /no model nope/);
});
test('steer takes over the running turn; stop ends it as interrupted', async () => {
  const t = await launch('SLOW');
  await assert.rejects(t.send('x'), /still running/);
  await t.steer('and this');
  assert.equal((await finish(t)).text, 'slow + and this');
  await assert.rejects(t.steer('late'), /not running/);
  await t.send('SLOW');
  assert.equal(await t.interrupt(), true);
  assert.equal((await t.result()).state, 'interrupted');
});
test('threads stay in the sandbox and a refusal never passes for finished work', async () => {
  const denied = await finish(await launch('DENY'));
  assert.equal(denied.state, 'failed'); assert.match(denied.error, /needed approval.*the action/);
  assert.equal((await finish(await launch('READ'))).state, 'failed'); // auto mode asks only for what is risky
  assert.equal(sent('session/set_mode').at(-1).modeId, 'auto');
  assert.equal((await finish(await launch('READ', { sandbox: 'read' }))).text, 'ran it');
  assert.equal(sent('session/set_mode').at(-1).modeId, 'default');
  assert.equal((await finish(await launch('ESCAPE', { sandbox: 'read' }))).state, 'failed');
  for (const { args } of log().filter((e) => e.args?.[0] === 'acp')) assert.ok(args.includes('--sandbox') && !args.some((a) => /skip-permissions/.test(a)));
  await finish(await launch('go', { mode: 'plan' })); assert.equal(sent('session/set_mode').at(-1).modeId, 'plan');
  fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ agentMode: 'accept-edits' }));
  await finish(await launch('go')); assert.equal(sent('session/set_mode').at(-1).modeId, 'accept-edits');
  fs.rmSync(path.join(root, 'settings.json'));
  assert.equal((await finish(await launch('READ', { mode: 'accept-edits' }))).text, 'ran it');
  assert.equal((await finish(await launch('ESCAPE', { sandbox: 'write' }))).state, 'failed');
  assert.equal(sent('session/set_mode').at(-1).modeId, 'accept-edits');
  assert.equal((await finish(await launch('go', { network: true }))).state, 'completed');
  await assert.rejects(launch('x', { network: true, sandbox: 'read' }), /only in auto mode/);
  const crashed = await finish(await launch('CRASH'));
  assert.equal(crashed.state, 'failed'); assert.match(crashed.error, /boom/);
});
test('asks a fork, then deletes the fork and nothing else', async () => {
  const source = await launch('first'); await finish(source);
  const before = conversations(), file = path.join(root, 'conversations', `${source.id}.db`), content = fs.readFileSync(file, 'utf8');
  for (const ref of [`agy:${source.id}`, `antigravity:${source.id}`, source.id]) {
    const r = await ask(ref, 'why?', { schema: { type: 'object' } });
    assert.deepEqual([r.parsed, r.from.agent, r.from.title, r.state], [{ ok: true }, 'agy', 'Theirs', 'completed']);
  }
  assert.deepEqual(conversations(), before); assert.equal(fs.readFileSync(file, 'utf8'), content);
  assert.deepEqual(fs.readdirSync(path.join(root, 'brain')).sort(), before.map((f) => f.slice(0, -3)));
  await assert.rejects(ask(source.id, 'SLOW', { timeoutMs: 200 }), /no answer within/);
  assert.deepEqual(conversations(), before);

  forget(source.name);
  const s = await thread(source.id).peek();
  assert.deepEqual([s.title, s.cwd, s.turns, s.lastMessage], ['Theirs', work, 1, 'hi there']);
  await assert.rejects(thread(source.id).send('x'), /--from agy:/);
  const next = await start({ name: 'cont', prompt: 'go on', from: `agy:${source.id}` });
  assert.equal((await finish(next)).state, 'completed'); assert.notEqual(next.id, source.id); assert.equal(next.cwd, work);
  await assert.rejects(ask('agy:aaaaaaaa-0000-4000-8000-00000000000f', 'q'), /no Antigravity session/);
});
test('lists models without the progress line', () => {
  assert.deepEqual(listAgyModels(), [{ id: 'gem-low', displayName: 'Gem (Low)' }]);
});

test('wait exit codes, stdout and AGY silence warnings across CLI entry points', async () => {
  const cli = (...args) => spawnSync(process.execPath, ['bin/feat.mjs', ...args], { encoding: 'utf8', timeout: 7000 });
  const launchArgs = ['start', 'cli', '--agent', 'agy', '-C', work, '--wait'];
  assert.equal(cli(...launchArgs, '--timeout', 'bad', 'SLOW').status, 1);
  const timeout = cli(...launchArgs, '--timeout', '1200ms', '--warn-after', '1ms', '--json', 'SLOW');
  assert.equal(timeout.status, 124, timeout.stderr);
  assert.equal(JSON.parse(timeout.stdout), null);
  assert.equal(timeout.stderr.match(/Last visible AGY activity/g)?.length, 1);
  const t = thread('cli');
  assert.equal((await t.status()).state, 'running');
  assert.ok(Date.parse((await t.status()).lastActivityAt));
  const quiet = cli('wait', 'cli', '--timeout', '10ms', '--quiet');
  assert.equal(quiet.status, 124);
  assert.equal(quiet.stdout.trim(), 'still running');
  assert.equal(quiet.stderr, '');
  await t.interrupt();
  const stopped = cli('wait', 'cli', '--json');
  assert.equal(stopped.status, 2);
  assert.equal(JSON.parse(stopped.stdout).state, 'interrupted');
  const done = cli('send', 'cli', '--wait', '--timeout', '5s', 'WORK');
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /completed[\s\S]*failed commands:[\s\S]*reply/);
  const failed = cli('send', 'cli', '--wait', '--json', 'CRASH');
  assert.equal(failed.status, 1, failed.stderr);
  assert.equal(JSON.parse(failed.stdout).state, 'failed');
});

test('AGY reports a file while active, then resumes across CLI and code mode processes', async () => {
  const cli = (...args) => spawnSync(process.execPath, ['bin/feat.mjs', ...args], { encoding: 'utf8', timeout: 7000 });
  const t = await launch('DRAW');
  try {
    const human = cli('wait', t.name, '--timeout', '100ms');
    assert.equal(human.status, 124);
    assert.match(human.stderr, /invoke_subagent[\s\S]*drawing.png/);
    assert.doesNotMatch(human.stderr, /DRAW/);
    assert.equal(human.stdout.trim(), 'still running');
    const watch = cli('wait', t.name, '--jsonl', '--timeout', '300ms', '--warn-after', '10ms');
    assert.equal(watch.status, 124, watch.stderr);
    assert.equal(watch.stderr, '');
    const events = watch.stdout.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(events.map(e => e.kind), ['started', 'tool', 'message', 'image', 'idle', 'timeout']);
    assert.equal(events[2].text, 'drawing');
    assert.equal(events[1].tool, 'invoke_subagent');
    assert.match(events[3].path, /drawing.png$/);
    const after = events[3].cursor;
    assert.equal((await t.status()).state, 'running');
    const next = cli('events', t.name, '--after', after, '--timeout', '30ms', '--json');
    assert.equal(next.status, 0, next.stderr);
    assert.deepEqual(JSON.parse(next.stdout).events, []);
    const run = cli('run', '-e', `
      const t = thread("${t.name}");
      const page = await t.events({ after: "${events[2].cursor}" });
      if (page.events.some(e => e.kind === "image")) await t.interrupt();
      return await t.events({ after: page.cursor });
    `);
    assert.equal(run.status, 0, run.stderr);
    const result = JSON.parse(run.stdout);
    assert.deepEqual(result.events.map(e => e.kind), ['result']);
    assert.equal(result.state, 'interrupted');
    const resume = cli('wait', t.name, '--after', after, '--jsonl');
    assert.equal(resume.status, 2, resume.stderr);
    assert.equal(JSON.parse(resume.stdout).kind, 'result');
    assert.equal(cli('events', t.name, '--jsonl', '--after', result.cursor).stdout, '');
    const ended = cli('wait', t.name);
    assert.match(ended.stdout, /interrupted/);
    assert.equal(ended.stderr, '');
    await t.send('next');
    await assert.rejects(t.events({ after }), /another thread or turn/);
    await finish(t);
  } finally { await t.interrupt(); }
});

test('wait formats and cursor flags are checked before launching', () => {
  for (const flags of [['--jsonl', '--json'], ['--jsonl', '--quiet'], ['--after', 'bad']]) {
    const r = spawnSync(process.execPath, ['bin/feat.mjs', 'start', 'invalid', '--agent', 'agy', '--wait', 'go', ...flags], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /choose one|--after requires/);
    assert.throws(() => thread('invalid'), /no thread/);
  }
});

test('start --wait streams before exit, then a second process steers and send --wait starts fresh', async () => {
  const child = spawn(process.execPath, ['bin/feat.mjs', 'start', 'live', '--agent', 'agy', '-C', work, '--wait', '--jsonl', '--timeout', '6s', 'DRAW']);
  const exited = once(child, 'exit');
  const events = [];
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const e = JSON.parse(line);
      events.push(e);
      if (e.kind === 'image') {
        assert.equal(e.state, 'running');
        assert.equal(child.exitCode, null);
        await thread('live').steer('and this');
      }
    }
    assert.deepEqual(await exited, [0, null]);
    assert.equal(events.filter(e => e.kind === 'image').length, 1);
    assert.equal(events.at(-1).result.text, 'slow + and this');
    const send = spawnSync(process.execPath, ['bin/feat.mjs', 'send', 'live', '--wait', '--jsonl', 'WORK'], { encoding: 'utf8', timeout: 5000 });
    assert.equal(send.status, 0, send.stderr);
    const next = send.stdout.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(next[0].turnId, '2');
    assert.equal(next.at(-1).result.state, 'completed');
    assert.ok(next.every(e => e.name === 'live' && e.agent === 'agy' && e.cursor));
  } finally {
    if (child.exitCode == null) child.kill();
    await thread('live').interrupt();
  }
});

test('a split UTF-8 record is read only after its newline, exactly once', async () => {
  const t = await launch('SLOW');
  try {
    const file = path.join(process.env.FEAT_HOME, 'agy', t.entry.run, '1.jsonl');
    const chunk = text => Buffer.from(JSON.stringify({ type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } }) + '\n');
    const line = chunk('进度');
    const cut = line.indexOf('度') + 1;
    fs.appendFileSync(file, line.subarray(0, cut));
    const page = await t.events();
    assert.deepEqual(page.events.map(e => e.kind), ['started']);
    const follow = t.stream({ after: page.cursor, pollMs: 30, timeoutMs: 3000 });
    try {
      const pending = follow.next();
      await new Promise(resolve => setTimeout(resolve, 80));
      fs.appendFileSync(file, line.subarray(cut));
      const first = (await pending).value;
      assert.equal(first.text, '进度');
      fs.appendFileSync(file, chunk('更新'));
      const second = (await follow.next()).value;
      assert.equal(second.text, '更新');
      assert.equal(second.append, true);
      assert.deepEqual((await t.events({ after: second.cursor })).events, []);
    } finally { await follow.return(); }
  } finally { await t.interrupt(); }
});

test('competing sends based on the same completed turn launch exactly one successor', async () => {
  const t = await launch('first');
  await finish(t);
  const before = sent('session/resume').length;
  const claims = await Promise.allSettled(Array.from({ length: 16 }, (_, i) =>
    thread(t.name).begin('contender ' + i, {}, { n: 1 })));
  assert.equal(claims.filter(c => c.status === 'fulfilled').length, 1);
  for (const c of claims.filter(c => c.status === 'rejected')) assert.match(c.reason.message, /already claimed/);
  assert.equal((await finish(t)).state, 'completed');
  assert.equal(sent('session/resume').length, before + 1);
  assert.equal((await t.status()).turns, 2);
});

test('only invited MCP tools can cross the AGY command sandbox', async () => {
  const { MOUNT } = await import('../lib/mount.mjs');
  const { decider } = await import('../lib/agy.mjs');
  const mount = { name:'feat_space_123',command:'/bin/unused',args:['mcp','/tmp/fixture'],token:'private-membership',deadline:Date.now()+15000 };
  const t = await launch('member', { sandbox: 'read', [MOUNT]: mount });
  await finish(t);
  const server = sent('session/new').at(-1).mcpServers[0];
  assert.deepEqual(server.env, [{ name:'FEAT_SPACE_TOKEN',value:mount.token }]);
  for (const file of ['threads.json', path.join('agy', t.entry.run, '1.json'), path.join('agy', t.entry.run, '1.jsonl')])
    assert.doesNotMatch(fs.readFileSync(path.join(process.env.FEAT_HOME,file),'utf8'), /private-membership/);
  const tool = { ServerName:mount.name, ToolName:'space_read' };
  const option = { kind:'allow_once',optionId:'yes' };
  const decide = (args, rawInput = args, auth = mount) =>
    decider('default', () => {}, auth)({toolCall:{name:'call_mcp_tool',kind:'execute',args,rawInput},options:[option]});
  assert.equal(decide(tool),option);
  assert.equal(decide(tool,tool,null),null);
  assert.equal(decide({ ...tool, ServerName:'outside' }),null);
  assert.equal(decide({ ...tool, ToolName:'invite' }),null);
  assert.equal(decide({ ...tool, ServerName:'outside' },tool),null);
  assert.equal(decide({}),null);
  await t.send('ordinary continuation');
  await finish(t);
  assert.deepEqual(sent('session/resume').at(-1).mcpServers, []);
});

test('a removed cwd leaves the last turn readable and an explicit fork can continue elsewhere', async () => {
  const cwd = path.join(tmp, 'removed');
  await assert.rejects(launch('will not run', { name: 'reuse', cwd }), /working directory.*-C/);
  assert.throws(() => thread('reuse'), /no thread/);
  fs.mkdirSync(cwd);
  const t = await launch('hello', { name: 'reuse', cwd });
  await finish(t);
  fs.rmdirSync(cwd);
  const page = await t.events();
  await assert.rejects(t.send('follow up'), /feat start NEW --from reuse -C DIR/);
  assert.equal((await thread('reuse').status()).turns, 1);
  assert.equal((await t.result()).state, 'completed');
  assert.deepEqual((await t.events({ after: page.cursor })).events, []);
  const fork = await launch('new location', { from: t.name, cwd: work, sandbox: 'read' });
  assert.equal((await finish(fork)).state, 'completed');
  assert.equal(sent('session/fork').at(-1).cwd, work);
  assert.equal((await t.status()).turns, 1);
  fs.mkdirSync(cwd);
  await t.send('restored');
  assert.equal((await finish(t)).turnId, '2');
});

test('an OS launch failure releases the claimed turn and removes the unsent prompt', async () => {
  const { startTurn } = await import('../lib/turns.mjs');
  const entry = { agent: 'agy', name: 'race', run: 'race', cwd: path.join(tmp, 'lost-during-spawn') };
  await assert.rejects(startTurn(entry, { content: 'private' }, { label: 'test' }), /could not launch test.*ENOENT/);
  assert.deepEqual(fs.readdirSync(path.join(process.env.FEAT_HOME, 'agy', entry.run)), []);
});
