// vercel.json must send the baseline security headers on every route (Vercel serves public/ itself, so app.js can't).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('vercel.json sends nosniff, no-framing and a locked-down CSP baseline on every route', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const all = cfg.headers.find((h) => h.source === '/(.*)');
  const get = (k) => all.headers.find((h) => h.key === k)?.value;
  assert.equal(get('X-Content-Type-Options'), 'nosniff');
  assert.equal(get('X-Frame-Options'), 'DENY');
  assert.match(get('Content-Security-Policy'), /frame-ancestors 'none'/);
  assert.match(get('Content-Security-Policy'), /object-src 'none'/);
});
