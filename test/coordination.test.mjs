import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const home = process.env.FEAT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'feat-lock-'));
const { readIndex, updateIndex } = await import('../lib/store.mjs');
const { tail } = await import('../lib/turns.mjs');
process.on('exit', () => fs.rmSync(home, { recursive: true, force: true }));

test('a dead index writer releases exactly one successor, even under contention', async () => {
  const run = code => spawn(process.execPath, ['--input-type=module', '-e',
    'import { updateIndex } from ' + JSON.stringify(new URL('../lib/store.mjs', import.meta.url)) + ';' + code,
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
  updateIndex(() => [{ name: 'intact' }]);
  const dead = run('updateIndex(() => process.kill(process.pid, "SIGKILL"));');
  assert.deepEqual(await once(dead, 'exit'), [null, 'SIGKILL']);
  await Promise.all(Array.from({ length: 16 }, async (_, i) => {
    const child = run(`updateIndex(entries => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      return [...entries, { name: ${i} }];
    })`);
    assert.deepEqual(await once(child, 'exit'), [0, null]);
  }));
  assert.deepEqual(new Set(readIndex().map(e => e.name)), new Set(['intact', ...Array(16).keys()]));
  assert.equal(fs.existsSync(path.join(home, 'threads.json.lock')), false);
  assert.throws(() => updateIndex(() => { throw new Error('fail'); }), /fail/);
  updateIndex(entries => entries);
});

test('an incremental inbox reader waits for a newline and a complete UTF-8 character', () => {
  const file = path.join(home, 'in.jsonl');
  const reader = {};
  const msg = Buffer.from('{"text":"👋"}\n');
  fs.writeFileSync(file, Buffer.concat([msg, msg.subarray(0, 11)]));
  assert.deepEqual(tail(file, reader).splice(0), [{ text: '👋' }]);
  assert.equal(reader.offset, msg.length);
  fs.appendFileSync(file, msg.subarray(11));
  assert.deepEqual(tail(file, reader).splice(0), [{ text: '👋' }]);
  assert.deepEqual(tail(file, reader), []);
});
