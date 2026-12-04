// `npm run build`: verifies the site is ready to serve. No bundling needed (plain
// HTML/CSS/JS), so the build checks what would break in production instead:
//   1. every JS file parses
//   2. every local src/href in the HTML points at a real file or a server route
//   3. the hero media exists and isn't empty
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
const routes = [/^\/events\/[\w-]+$/, /^\/success$/, /^\/door$/, /^\/admin$/, /^\/$/];
const problems = [];
const ok = (msg) => console.log(`  ✓ ${msg}`);

const walk = (dir, ext) => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
  d.isDirectory() ? (d.name === 'node_modules' ? [] : walk(join(dir, d.name), ext)) : d.name.endsWith(ext) ? [join(dir, d.name)] : []);

console.log('\nGhost Entertainment site build check\n');

// 1. JavaScript syntax
const jsFiles = [join(root, 'server.js'), join(root, 'app.js'), ...walk(join(root, 'api'), '.js'), ...walk(join(root, 'lib'), '.js'), ...walk(join(root, 'data'), '.js'), ...walk(join(pub, 'js'), '.js')];
for (const f of jsFiles) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) problems.push(`JS syntax: ${f}\n${r.stderr}`);
}
ok(`${jsFiles.length} JavaScript files parse`);

// 2. Local references in HTML
let refs = 0;
for (const page of walk(pub, '.html')) {
  const html = readFileSync(page, 'utf8');
  for (const [, attr, url] of html.matchAll(/\b(src|href|poster|data-src-hd|data-src-sd|data-src-mobile|data-poster-mobile|data-end-mobile|data-end)="([^"]+)"/g)) {
    if (!url.startsWith('/') || url.startsWith('//')) continue;
    const path = url.split(/[?#]/)[0];
    refs++;
    if (routes.some((r) => r.test(path))) continue;
    if (!existsSync(join(pub, path))) problems.push(`${page.replace(root, '.')}: ${attr}="${url}" not found`);
  }
}
ok(`${refs} local links and assets checked`);

// 3. Vercel config parses
try { JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')); ok('vercel.json is valid'); } catch (e) { problems.push(`vercel.json: ${e.message}`); }

// 4. Hero media
for (const m of ['media/ghost-hero.mp4', 'media/ghost-hero-720.mp4', 'media/ghost-hero-poster.jpg', 'media/ghost-hero-end.jpg', 'media/ghost-hero-mobile.mp4', 'media/ghost-hero-poster-mobile.jpg', 'media/ghost-hero-end-mobile.jpg']) {
  const f = join(pub, m);
  if (!existsSync(f) || statSync(f).size === 0) problems.push(`Missing media: public/${m} (run npm run media)`);
  else ok(`${m} (${(statSync(f).size / 1e6).toFixed(1)} MB)`);
}

if (problems.length) {
  console.error(`\n✗ ${problems.length} problem(s):\n- ${problems.join('\n- ')}\n`);
  process.exit(1);
}
console.log('\nBuild check passed.\n');
