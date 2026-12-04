import { api, signIn } from './common.js';

// Admin → Door access: change the door password after every party so past door staff and security
// lose access, then hand the new one to the next team. Owner password only.
const $ = (id) => document.getElementById(id);
let key = sessionStorage.getItem('ge-door') || '';
let staff = '';
try { staff = localStorage.getItem('ge-door-staff') || ''; } catch { /* private mode */ }
const adminApi = (path, opts = {}) => api(path, { ...opts, headers: { 'x-admin-key': key, 'x-door-staff': staff } });
const when = (iso) => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

if (key) unlock();
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { key = await signIn($('pw').value, staff); } catch (err) {
    $('login-err').textContent = err.message;
    $('login-err').hidden = false;
    return;
  }
  unlock(true);
});
$('lock').addEventListener('click', () => { sessionStorage.removeItem('ge-door'); location.reload(); });

async function unlock(fromForm = false) {
  try {
    const { role } = await adminApi('/api/admin/whoami');
    if (role !== 'owner') throw Object.assign(new Error('The door password only opens the Door page. Use your owner password here.'), { door: true });
    try { localStorage.setItem('ge-role', 'owner'); } catch { /* ignore */ }
    sessionStorage.setItem('ge-door', key);
    await status();
    $('login').hidden = true;
    $('app').hidden = false;
    $('lock').hidden = false;
  } catch (err) {
    if (!err.door) sessionStorage.removeItem('ge-door');
    if (fromForm || err.door) { $('login-err').textContent = err.message; $('login-err').hidden = false; }
  }
}

async function status() {
  const s = await adminApi('/api/admin/doorpass');
  $('dp-status').innerHTML = s.set
    ? `<span class="access-dot access-dot--on"></span> On · changed ${when(s.updatedAt)}${s.updatedBy ? ` by ${esc(s.updatedBy)}` : ''}`
    : '<span class="access-dot"></span> Off · only your owner password opens the door page';
  $('dp-off').hidden = !s.set;
  $('dp-save').textContent = s.set ? 'Change door password' : 'Turn on with this password';
}
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// easy to say out loud at a loud door: word-word-4 digits
const WORDS = ['ghost', 'moon', 'night', 'smoke', 'roof', 'bass', 'drum', 'gold', 'fang', 'neon', 'echo', 'storm', 'velvet', 'cobra', 'ember', 'orbit', 'tiger', 'jade', 'onyx', 'blaze'];
$('dp-gen').addEventListener('click', () => {
  const r = crypto.getRandomValues(new Uint32Array(3));
  const w1 = r[0] % WORDS.length;
  const w2 = (w1 + 1 + (r[1] % (WORDS.length - 1))) % WORDS.length;   // never the same word twice
  $('dp-new').value = `${WORDS[w1]}-${WORDS[w2]}-${String(1000 + (r[2] % 9000))}`;
  $('dp-err').hidden = true;
});

$('dp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('dp-new').value.trim();
  $('dp-err').hidden = true;
  if (pw.length < 6) { $('dp-err').textContent = 'Use at least 6 characters.'; $('dp-err').hidden = false; return; }
  if (!confirm('Change the door password? Everyone using the old one gets signed out right away.')) return;
  $('dp-save').disabled = true;
  try {
    await adminApi('/api/admin/doorpass', { method: 'POST', body: { password: pw } });
    $('dp-shown').textContent = pw;
    $('dp-done').hidden = false;
    $('dp-new').value = '';
    await status();
  } catch (err) {
    $('dp-err').textContent = err.message;
    $('dp-err').hidden = false;
  } finally {
    $('dp-save').disabled = false;
  }
});
$('dp-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('dp-shown').textContent); $('dp-copy').textContent = 'Copied'; } catch { /* select by hand */ }
});
$('dp-off').addEventListener('click', async () => {
  if (!confirm('Turn the door password off? Door staff get signed out and only your owner password opens the door page.')) return;
  await adminApi('/api/admin/doorpass', { method: 'POST', body: { remove: true } });
  $('dp-done').hidden = true;
  await status();
});
