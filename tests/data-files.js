// The file backend writes data/orders.json and data/kv.json. Tests put back whatever was there before.
import fs from 'node:fs';
import path from 'node:path';

const files = ['orders.json', 'kv.json'].map((f) => path.join(import.meta.dirname, '..', 'data', f));

export function keepDataFiles() {
  const before = files.map((f) => (fs.existsSync(f) ? fs.readFileSync(f) : null));
  return () => files.forEach((f, i) => (before[i] ? fs.writeFileSync(f, before[i]) : fs.rmSync(f, { force: true })));
}
