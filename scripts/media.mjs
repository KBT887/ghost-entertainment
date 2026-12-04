// `npm run media`: rebuilds the hero video files from the source clip.
// Needs ffmpeg. Set FFMPEG=/path/to/ffmpeg if it isn't on your PATH.
// Source: ../website_media/source/pour_toast_source.mp4 (or pass a path as an argument).
import { spawnSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = process.argv[2] || join(root, '..', 'website_media', 'source', 'pour_toast_source.mp4');
const ffmpeg = process.env.FFMPEG || 'ffmpeg';
const out = join(root, 'public', 'media');
if (!existsSync(source)) { console.error(`Source video not found: ${source}`); process.exit(1); }
mkdirSync(out, { recursive: true });

// Vertical phone cut: a 9:16 slice centred on the clink (x≈54% of a 1920×1080 source).
const portraitVf = 'crop=608:1080:733:0';
const seekable = ['-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
  '-g', '12', '-keyint_min', '12', '-sc_threshold', '0', '-tag:v', 'avc1'];
const jobs = [
  ['-i', source, ...seekable, '-preset', 'medium', '-crf', '20', join(out, 'ghost-hero.mp4')],
  ['-i', source, '-vf', 'scale=1280:-2', ...seekable, '-preset', 'medium', '-crf', '23', join(out, 'ghost-hero-720.mp4')],
  ['-i', source, '-vf', `${portraitVf},scale=810:1440:flags=lanczos,unsharp=5:5:0.5:5:5:0.0`, ...seekable, '-preset', 'slow', '-crf', '19', join(out, 'ghost-hero-mobile.mp4')],
  ['-i', source, '-vf', `${portraitVf},scale=1080:1920:flags=lanczos`, '-frames:v', '1', '-q:v', '2', join(out, 'ghost-hero-poster-mobile.jpg')],
  ['-sseof', '-0.08', '-i', source, '-vf', `${portraitVf},scale=1080:1920:flags=lanczos`, '-frames:v', '1', '-q:v', '2', join(out, 'ghost-hero-end-mobile.jpg')],
  ['-i', source, '-frames:v', '1', '-q:v', '2', join(out, 'ghost-hero-poster.jpg')],
  ['-sseof', '-0.08', '-i', source, '-frames:v', '1', '-q:v', '2', join(out, 'ghost-hero-end.jpg')],
];
for (const args of jobs) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
  if (r.status !== 0) { console.error(`ffmpeg failed (${ffmpeg}). Set FFMPEG to your ffmpeg path.`); process.exit(1); }
  console.log('  ✓', args[args.length - 1].replace(root, '.'));
}
