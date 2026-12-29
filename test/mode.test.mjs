import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'feat-mode-')));
process.env.FEAT_HOME = tmp;
const { Connection, closeConnection } = await import('../lib/connection.mjs');
const { start, thread } = await import('../lib/threads.mjs');
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const TYPES = { 'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess' };
/** Codex as configured by `own`; overrides win, and the reply states what is in effect. */
async function withCodex(own, fn) {
  const original = Connection.open, calls = [];
  Connection.open = async () => ({ alive: true, close() {}, listen: () => () => {}, async request(method, p) {
    calls.push([method, p]);
    if (method === 'thread/read') return { thread: { id: 'x', status: { type: 'idle' }, turns: [] } };
    if (method !== 'thread/start') return {};
    const { approvalPolicy, approvalsReviewer = 'user', sandbox } = { ...own, ...p };
    return { thread: { id: `id-${calls.length}-${Math.random()}` }, model: 'm', approvalPolicy, approvalsReviewer, sandbox: { type: TYPES[sandbox], ...(sandbox === 'workspace-write' && { writableRoots: ['/own'], networkAccess: false }) } };
  } });
  try { return await fn(calls); } finally { await closeConnection(); Connection.open = original; }
}
const last = (calls, method) => calls.filter(([m]) => m === method).at(-1)?.[1];
let n = 0;
/** [mode, approval policy, reviewer, sandbox type] of the first turn, which a later turn must repeat. */
async function limits(own, opts = {}) {
  return withCodex(own, async (calls) => {
    const t = await start({ name: `m${++n}`, prompt: 'go', cwd: tmp, ...opts });
    const pick = ({ approvalPolicy, approvalsReviewer, sandboxPolicy }) => ({ approvalPolicy, approvalsReviewer, sandboxPolicy });
    const first = pick(last(calls, 'turn/start'));
    await thread(t.name).send('more');
    assert.deepEqual(pick(last(calls, 'turn/start')), first);
    return [(await t.status()).mode, first.approvalPolicy, first.approvalsReviewer, first.sandboxPolicy.type, first.sandboxPolicy];
  });
}
const full = { approvalPolicy: 'never', sandbox: 'danger-full-access' }, asks = { approvalPolicy: 'on-request', sandbox: 'read-only' };

test('without a mode a thread follows the user\'s Codex configuration, unless that would wait for them', async () => {
  assert.deepEqual((await limits(full)).slice(0, 4), ['danger-full-access', 'never', 'user', 'dangerFullAccess']);
  assert.deepEqual((await limits({ approvalPolicy: 'never', sandbox: 'workspace-write' })).slice(0, 2), ['workspace-write', 'never']);
  assert.deepEqual((await limits(asks)).slice(0, 4), ['approve-for-me', 'on-request', 'auto_review', 'workspaceWrite']);
});
test('read-only and an explicit mode hold whatever the configuration says', async () => {
  assert.deepEqual((await limits(full, { sandbox: 'read' })).slice(0, 4), ['read-only', 'never', 'user', 'readOnly']);
  assert.deepEqual((await limits(asks, { mode: 'danger-full-access' })).slice(0, 4), ['danger-full-access', 'never', 'user', 'dangerFullAccess']);
  assert.deepEqual((await limits(full, { mode: 'approve-for-me' })).slice(0, 4), ['approve-for-me', 'on-request', 'auto_review', 'workspaceWrite']);
  const [mode, , , , policy] = await limits(full, { sandbox: 'write', network: true, addDirs: ['/extra'] });
  assert.equal(mode, 'workspace-write'); assert.deepEqual([policy.networkAccess, policy.writableRoots], [true, ['/own', '/extra']]);
});
test('the settings decide before the Codex configuration does; a mistake there stops the start', async () => {
  const config = path.join(tmp, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ codex: { mode: 'workspace-write' } }));
  assert.equal((await limits(full))[0], 'workspace-write');
  assert.equal((await limits(full, { mode: 'danger-full-access' }))[0], 'danger-full-access');
  fs.writeFileSync(config, JSON.stringify({ codex: { mode: 'auto' } }));
  await assert.rejects(limits(full), /codex\.mode: "auto" is not a mode codex can run unattended in; use read-only, workspace-write/);
  fs.writeFileSync(config, '{');
  await assert.rejects(limits(full), /cannot read .*config\.json/);
  fs.rmSync(config);
});

test('daemon diagnostics are specific to the interrupted turn, including after send', async () => {
  const original = Connection.open;
  let disconnect = false;
  let turn = { id: 'first', status: 'interrupted', items: [] };
  const conn = { alive: true, daemon: { version: '1', pid: 10, processStartTime: 'then' },
    close() {}, listen: () => () => {}, async request(method) {
      if (method === 'thread/start') return { thread: { id: 'restart' }, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' };
      if (method === 'turn/start') return { turn };
      if (method === 'thread/read' && disconnect) { disconnect = false; throw new Error('connection to Codex closed'); }
      if (method === 'thread/read') return { thread: { turns: [turn] } };
      return {};
    } };
  Connection.open = async () => conn;
  try {
    const t = await start({ name: 'restart', cwd: tmp, prompt: 'go' });
    assert.equal((await t.result()).diagnostic, undefined);
    conn.daemon = { version: '2', pid: 20, processStartTime: 'now' };
    disconnect = true;
    assert.match((await thread('restart').wait()).diagnostic, /v1 PID 10.*v2 PID 20/);
    assert.match((await t.status()).diagnostic, /restart may/);
    turn.status = 'completed';
    assert.equal((await t.result()).diagnostic, undefined);
    turn = { id: 'second', status: 'interrupted', items: [] };
    assert.equal((await t.result()).diagnostic, undefined);
    await t.send('again');
    assert.equal((await thread('restart').result()).diagnostic, undefined);
    conn.daemon.processStartTime = 'later';
    assert.match((await thread('restart').result()).diagnostic, /now.*later/);
  } finally { await closeConnection(); Connection.open = original; }
});

test('a Codex membership uses a thread-scoped tool allowlist with the original read sandbox', async () => {
  fs.rmSync(path.join(tmp, 'config.json'), { force: true });
  const { MOUNT, TOOLS } = await import('../lib/mount.mjs');
  const mount = { name: 'feat_space_test', command:'/bin/unused', args:['mcp','/space'], token:'private-membership' };
  await withCodex(full, async calls => {
    const t = await start({name:'member',cwd:tmp,prompt:'test',sandbox:'read',[MOUNT]:mount});
    const server = last(calls,'thread/start').config['mcp_servers.feat_space_test'];
    assert.deepEqual(server.enabled_tools,TOOLS);
    assert.doesNotMatch(JSON.stringify(server),/private-membership/);
    const net = await import('node:net');
    let secret = '';
    for await (const part of net.createConnection(server.env.FEAT_SPACE_SOCKET)) secret += part;
    assert.equal(secret,mount.token);
    assert.deepEqual(server.tools,Object.fromEntries(TOOLS.map(name => [name,{approval_mode:'approve'}])));
    assert.equal(last(calls,'thread/start').approvalPolicy,'never');
    assert.equal(last(calls,'turn/start').approvalPolicy,'never');
    assert.equal(last(calls,'turn/start').sandboxPolicy.type,'readOnly');
    assert.doesNotMatch(JSON.stringify(t.entry),/private-membership/);
    assert.doesNotMatch(fs.readFileSync(path.join(tmp,'threads.json'),'utf8'),/private-membership/);
  });
});
