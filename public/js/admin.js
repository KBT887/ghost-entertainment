import { api, signIn, esc, money, hydrateIcons, toast } from './common.js';
import { capPanel, renderCap } from './cap.js';

hydrateIcons();
const $ = (id) => document.getElementById(id);
let key = sessionStorage.getItem('ge-door') || ''; // shared with the door page
let ev = null;          // { slug, name, tiers, promos }
let editing = null;     // code being edited

const adminApi = (path, opts = {}) => api(path, { ...opts, headers: { 'x-admin-key': key } });

if (key) unlock();

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { key = await signIn($('pw').value); } catch (err) {
    $('login-err').textContent = err.message;
    $('login-err').hidden = false;
    return;
  }
  unlock(true);
});
$('lock').addEventListener('click', () => {
  sessionStorage.removeItem('ge-door');
  location.reload();
});

async function unlock(fromForm = false) {
  try {
    const { role } = await adminApi('/api/admin/whoami');
    if (role !== 'owner') throw Object.assign(new Error('The door password only opens the Door page. Use your owner password here.'), { door: true });
    try { localStorage.setItem('ge-role', 'owner'); } catch { /* ignore */ }
    await load();
    sessionStorage.setItem('ge-door', key);
    $('login').hidden = true;
    $('app').hidden = false;
    $('lock').hidden = false;
  } catch (err) {
    if (!err.door) sessionStorage.removeItem('ge-door');      // a door password stays signed in on the Door page
    if (fromForm || err.door) { $('login-err').textContent = err.message; $('login-err').hidden = false; }
  }
}

async function load() {
  const [{ events }, sum] = await Promise.all([adminApi('/api/admin/promos'), adminApi('/api/admin/summary')]);
  ev = events[0];
  if (!$('cap-slot').children.length) $('cap-slot').innerHTML = capPanel;
  renderCap($('cap-slot'), sum.events[0]);
  $('ev-name').textContent = `${ev.name}. Share a code, or send the link that applies it for them.`;
  if (!$('p-tiers').children.length) {
    $('p-tiers').innerHTML = ev.tiers.map((t) => `
      <label class="check-pill"><input type="checkbox" value="${esc(t.id)}"><span>${esc(t.name)} <small>${money(t.price)}</small></span></label>`).join('');
  }
  renderCodes();
}

const shareLink = (code) => `${location.origin}/events/${ev.slug}?code=${encodeURIComponent(code)}`;
const fmtWhen = (iso) => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function renderCodes() {
  const list = [...ev.promos].sort((a, b) => (b.active - a.active) || b.createdAt.localeCompare(a.createdAt));
  if (!list.length) {
    $('codes').innerHTML = '<p class="muted">No codes yet. Make one with New code below, then share the code or its link.</p>';
    return;
  }
  const now = Date.now();
  $('codes').innerHTML = list.map((p) => {
    const expired = p.expiresAt && Date.parse(p.expiresAt) <= now;
    const usedUp = p.maxUses != null && p.used >= p.maxUses;
    const state = !p.active ? ['Paused', ''] : expired ? ['Ended', ''] : usedUp ? ['Used up', ''] : ['Live', 'is-live'];
    return `
      <article class="code-card ${state[1]}">
        <div class="code-top">
          <div>
            <b class="code-name">${esc(p.code)}</b>
            <span class="badge ${state[1] ? 'badge--good' : ''}">${state[0]}</span>
          </div>
          <span class="code-label">${esc(p.label)}</span>
        </div>
        <p class="code-meta">
          ${p.tickets} ticket${p.tickets === 1 ? '' : 's'} sold${p.maxUses != null ? ` of ${p.maxUses}` : ''}
          · ${money(p.revenue)} in tickets · ${money(p.discount)} discount given
          ${p.expiresAt ? ` · ${expired ? 'ended' : 'ends'} ${fmtWhen(p.expiresAt)}` : ''}
          ${p.note ? `<br><span class="muted">${esc(p.note)}</span>` : ''}
        </p>
        <div class="code-actions">
          <button class="btn btn--ghost btn--sm" data-act="copy" data-code="${esc(p.code)}">Copy link</button>
          <button class="btn btn--ghost btn--sm" data-act="edit" data-code="${esc(p.code)}">Edit</button>
          <button class="btn btn--ghost btn--sm" data-act="${p.active ? 'pause' : 'resume'}" data-code="${esc(p.code)}">${p.active ? 'Pause' : 'Resume'}</button>
          ${p.used ? '' : `<button class="btn btn--ghost btn--sm" data-act="delete" data-code="${esc(p.code)}">Delete</button>`}
        </div>
      </article>`;
  }).join('');
}

$('codes').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const code = b.dataset.code;
  const p = ev.promos.find((x) => x.code === code);
  try {
    if (b.dataset.act === 'copy') {
      const link = shareLink(code);
      try { await navigator.clipboard.writeText(link); toast('Link copied. Paste it in a story or DM.'); }
      catch { prompt('Copy this link:', link); }
    } else if (b.dataset.act === 'edit') {
      fillForm(p);
    } else if (b.dataset.act === 'pause' || b.dataset.act === 'resume') {
      await adminApi('/api/admin/promos/active', { method: 'POST', body: { eventSlug: ev.slug, code, active: b.dataset.act === 'resume' } });
      toast(b.dataset.act === 'pause' ? `${code} paused. It won't work until you resume it.` : `${code} is live again.`);
      await load();
    } else if (b.dataset.act === 'delete') {
      if (!confirm(`Delete ${code}? Nobody has used it yet.`)) return;
      await adminApi('/api/admin/promos/delete', { method: 'POST', body: { eventSlug: ev.slug, code } });
      toast(`${code} deleted.`);
      await load();
    }
  } catch (err) {
    toast(err.message);
  }
});

// ---------- Form ----------
const kind = () => document.querySelector('input[name="kind"]:checked').value;
function syncUnit() {
  const k = kind();
  $('p-unit').textContent = k === 'percent' ? '% off each ticket' : '$ off each ticket';
  $('p-value').placeholder = k === 'percent' ? '20' : '5';
  $('p-value').step = k === 'percent' ? '1' : '0.01';
  $('p-value').max = k === 'percent' ? '100' : '100';
}
document.querySelectorAll('input[name="kind"]').forEach((r) => r.addEventListener('change', syncUnit));
syncUnit();

$('p-gen').addEventListener('click', () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  $('p-code').value = `GHOST-${[...bytes].map((b) => chars[b % chars.length]).join('')}`;
});

const toLocalInput = (iso) => {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function fillForm(p) {
  editing = p.code;
  $('form-title').textContent = `Edit ${p.code}`;
  $('p-code').value = p.code;
  $('p-code').readOnly = true;
  document.querySelector(`input[name="kind"][value="${p.kind}"]`).checked = true;
  syncUnit();
  $('p-value').value = p.kind === 'percent' ? p.value : (p.value / 100).toFixed(2);
  document.querySelectorAll('#p-tiers input').forEach((c) => { c.checked = !!p.tiers?.includes(c.value); });
  $('p-max').value = p.maxUses ?? '';
  $('p-ends').value = p.expiresAt ? toLocalInput(p.expiresAt) : '';
  $('p-note').value = p.note || '';
  $('p-save').textContent = 'Save changes';
  $('p-cancel').hidden = false;
  $('promo-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetForm() {
  editing = null;
  $('promo-form').reset();
  $('p-code').readOnly = false;
  $('form-title').textContent = 'New code';
  $('p-save').textContent = 'Create code';
  $('p-cancel').hidden = true;
  $('p-err').hidden = true;
  syncUnit();
}
$('p-cancel').addEventListener('click', resetForm);

$('promo-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('p-err').hidden = true;
  const k = kind();
  const raw = Number($('p-value').value);
  const body = {
    eventSlug: ev.slug,
    code: $('p-code').value,
    kind: k,
    value: k === 'percent' ? Math.round(raw) : Math.round(raw * 100),
    tiers: [...document.querySelectorAll('#p-tiers input:checked')].map((c) => c.value),
    maxUses: $('p-max').value,
    expiresAt: $('p-ends').value ? new Date($('p-ends').value).toISOString() : null,
    note: $('p-note').value,
  };
  $('p-save').disabled = true;
  try {
    const r = await adminApi('/api/admin/promos', { method: 'POST', body });
    toast(r.updated ? `${r.promo.code} updated.` : `${r.promo.code} is live: ${r.promo.label}.`);
    resetForm();
    await load();
  } catch (err) {
    $('p-err').textContent = err.message;
    $('p-err').hidden = false;
  } finally {
    $('p-save').disabled = false;
  }
});
