import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { keepDataFiles } from './data-files.js';

delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL;
after(keepDataFiles());
const { getStore } = await import('../lib/store.js');

test('kvUpdate: 50 concurrent increments end at 50 (file backend)', async () => {
  const store = await getStore();
  assert.equal(store.kind, 'file');
  await store.kvSet('test:count', 0);
  await Promise.all(Array.from({ length: 50 }, () => store.kvUpdate('test:count', (v) => (v || 0) + 1)));
  assert.equal(await store.kvGet('test:count'), 50);
});

test('kvUpdate starts from null for a missing key and returns the new value', async () => {
  const store = await getStore();
  let seen;
  const v = await store.kvUpdate('test:missing', (x) => { seen = x; return [1]; });
  assert.equal(seen, null);
  assert.deepEqual(v, [1]);
  assert.deepEqual(await store.kvGet('test:missing'), [1]);
});
