import { api, signIn, esc, money, icons, hydrateIcons } from './common.js';
import { startScanner, cameraErrorMessage } from './qr-scan.js';

// Door check-in (rebuilt Nov 5 from reports/Event door check in design.md):
// one tap opens a full-screen scanner that keeps the screen awake; every result fills the screen with a colour, an icon
// shape and one word (readable at arm's length and without colour); green clears itself after 2 s, everything else
// waits for a tap; the same QR is ignored for 4 s and only one check runs at a time; the server records who scanned.
hydrateIcons();
const $ = (id) => document.getElementById(id);
let key = sessionStorage.getItem('ge-door') || '';
let staff = '';
try { staff = localStorage.getItem('ge-door-staff') || ''; } catch { /* private mode */ }
let scanning = false;
let tick = 0;   // the 15 s refresh

// Any 401 means the sign-in ended (door password changed or turned off, or the 7-day token ran out): sign this phone out right away.
const adminApi = (path, opts = {}) => api(path, { ...opts, headers: { 'x-admin-key': key, 'x-door-staff': staff } })
  .catch((err) => { if (err.status === 401 && !$('app').hidden) signedOut(); throw err; });
function signedOut() {
  if (scanning) stopCam();
  key = '';
  clearInterval(tick);
  sessionStorage.removeItem('ge-door');
  try { localStorage.removeItem('ge-door-keep'); localStorage.removeItem('ge-role'); } catch { /* ignore */ }
  closeResult();
  $('app').hidden = true;
  $('lock').hidden = true;
  $('login').hidden = false;
  $('pw').value = '';
  $('login-err').textContent = 'You were signed out. If the door password changed, ask the owner for the new one.';
  $('login-err').hidden = false;
}

if (staff) $('staff').value = staff;
if (key && staff) unlock();

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  staff = $('staff').value.trim();
  try { localStorage.setItem('ge-door-staff', staff); } catch { /* private mode */ }
  try { key = await signIn($('pw').value, staff); } catch (err) {
    $('login-err').textContent = err.message;
    $('login-err').hidden = false;
    return;
  }
  unlock(true);
});

$('lock').addEventListener('click', () => {
  if (scanning) stopCam();
  sessionStorage.removeItem('ge-door');
  location.reload();
});

async function unlock(fromForm = false) {
  try {
    await refresh();
    sessionStorage.setItem('ge-door', key);
    $('login').hidden = true;
    $('app').hidden = false;
    $('lock').hidden = false;
    checkWaitingSale();
    clearInterval(tick);
    tick = setInterval(() => { if (key) refresh().catch(() => {}); }, 15_000);
  } catch (err) {
    sessionStorage.removeItem('ge-door');
    if (fromForm) {
      $('login-err').textContent = err.message;
      $('login-err').hidden = false;
    }
  }
}

let eventSlug = '';
let doorPrice = 2500;
async function refresh() {
  const { events, role } = await adminApi('/api/admin/summary');
  if (role) { try { localStorage.setItem('ge-role', role); } catch { /* ignore */ } document.documentElement.classList.toggle('role-door', role === 'door'); }
  const e = events[0];
  eventSlug = e.slug;
  $('ev-name').textContent = `${e.name} · scanning as ${staff}`;
  const total = e.sold + e.eventbriteSold + (e.manualSold || 0);
  const inside = e.checkedIn + (e.walkins || 0);
  $('k-inside').textContent = inside;
  $('s-inside').textContent = inside;
  $('k-in').textContent = e.checkedIn;
  $('k-walk').textContent = e.walkins || 0;
  doorPrice = e.doorPrice || doorPrice;
  $('sq-walkin').innerHTML = `<b>${esc(money(doorPrice))}</b><span>On Square</span>`;
  $('sq-walkin').setAttribute('aria-label', `Walk-in, charge ${money(doorPrice)} on Square`);
  const sd = e.squareDoor;
  $('sq-door-note').textContent = sd?.count
    ? `${sd.count} paid on Square from this page · ${money(sd.amount)}`
    : 'Paid on Square adds 1 inside by itself.';
  $('k-sold').textContent = total;
  $('k-cap').textContent = e.capacity;
  $('k-left').textContent = Math.max(0, e.capacity - total);
  $('k-bar').style.width = Math.min(100, (total / e.capacity) * 100) + '%';
  const t = (iso) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
  // every scan: the name on the ticket, and underneath it the ticket, the code and who scanned it (for security)
  $('recent').innerHTML = e.recentCheckins?.length
    ? `<ul class="scan-log">${e.recentCheckins.map((c) => `<li>
        <span class="scan-log-time">${t(c.at)}</span>
        <div><b>${esc(c.guest || 'No name on this ticket')}</b>
          <span class="muted">${esc(c.tierName)} · <code>${esc(c.code)}</code> · scanned by ${esc(c.by || 'unknown')}</span></div>
      </li>`).join('')}</ul>`
    : '<p class="muted">Nobody scanned in yet.</p>';
  // how many people each door staff member has let in
  $('by-staff').innerHTML = e.scannedBy?.length
    ? `<ul class="staff-counts">${e.scannedBy.map((s) => `<li><span>${esc(s.name)}${s.name === staff ? ' <span class="muted">(you)</span>' : ''}</span><b>${s.count}</b></li>`).join('')}</ul>`
    : '<p class="muted">No scans yet.</p>';
}

async function walk(delta) {
  try {
    const r = await adminApi('/api/admin/walkin', { method: 'POST', body: { eventSlug, delta } });
    $('k-walk').textContent = r.walkins;
    buzz([40]);
    refresh().catch(() => {});
  } catch (err) {
    show('signal', { word: 'Not counted', sub: err.message });
  }
}
$('walk-add').addEventListener('click', () => walk(1));
$('walk-undo').addEventListener('click', () => walk(-1));

$('check-form').addEventListener('submit', (e) => {
  e.preventDefault();
  check($('code').value);
});

// ---------------- the full-screen result ----------------
const ICON = {
  // each state has its own shape, so it reads without colour
  ok: '<svg viewBox="0 0 96 96"><circle cx="48" cy="48" r="44" fill="none" stroke="currentColor" stroke-width="7"/><path d="M28 50l13 13 27-30" fill="none" stroke="currentColor" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  vip: '<svg viewBox="0 0 96 96"><path d="M48 8l11 24 26 3-19 18 5 26-23-13-23 13 5-26L11 35l26-3z" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round"/></svg>',
  verify: '<svg viewBox="0 0 96 96"><path d="M48 8l42 76H6z" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="round"/><path d="M48 36v22M48 70v1" stroke="currentColor" stroke-width="8" stroke-linecap="round"/></svg>',
  dup: '<svg viewBox="0 0 96 96"><rect x="8" y="8" width="80" height="80" rx="10" fill="none" stroke="currentColor" stroke-width="7"/><path d="M30 48l10 10 26-26" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity=".45"/><path d="M24 72L72 24" stroke="currentColor" stroke-width="8" stroke-linecap="round"/></svg>',
  bad: '<svg viewBox="0 0 96 96"><path d="M30 6h36l24 24v36L66 90H30L6 66V30z" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="round"/><path d="M33 33l30 30M63 33L33 63" stroke="currentColor" stroke-width="9" stroke-linecap="round"/></svg>',
  signal: '<svg viewBox="0 0 96 96"><path d="M10 38a54 54 0 0 1 76 0M22 52a37 37 0 0 1 52 0M34 66a20 20 0 0 1 28 0" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/><circle cx="48" cy="80" r="5" fill="currentColor"/><path d="M14 14l68 68" stroke="currentColor" stroke-width="7" stroke-linecap="round"/></svg>',
};
let resultTimer = 0;
let resultOpen = false;
function show(kind, { word, name = '', sub = '', actions = '', auto = false }) {
  clearTimeout(resultTimer);
  const r = $('result');
  r.className = `result result--${kind}`;
  $('result-icon').innerHTML = ICON[kind] || ICON.bad;
  $('result-word').textContent = word;
  $('result-name').textContent = name;
  $('result-sub').textContent = sub;
  $('result-actions').innerHTML = actions;
  $('result-tap').textContent = actions ? '' : auto ? 'Next guest' : 'Tap anywhere for the next guest';
  r.hidden = false;
  resultOpen = true;
  r.querySelector('.result-body').animate([{ transform: 'scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'cubic-bezier(.22,1,.36,1)' });
  tone(kind);
  if (auto) resultTimer = setTimeout(closeResult, 2000);
}
function closeResult() {
  clearTimeout(resultTimer);
  $('result').hidden = true;
  resultOpen = false;
  $('code').value = '';
}
$('result').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ladies]');
  if (b) return ladiesChoice(b.dataset.ladies, b);
  if (e.target.closest('[data-done]')) return closeResult();
  if (pending || e.target.closest('button')) return;   // the ladies check waits for a choice, not a stray tap
  closeResult();
});

// sound: a short high tone for admit, low for stop (iPhones on silent may mute it; the screen carries the result)
let audio = null;
// iPhones only let sound start from a tap: the first tap anywhere unlocks it, so typed codes get the alarm too
document.addEventListener('pointerdown', () => {
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume?.(); } catch { audio = null; }
}, { once: true, passive: true });
function tone(kind) {
  try {
    if (audio) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = { ok: 880, vip: 1040, verify: 620, dup: 220, bad: 180, signal: 300 }[kind] || 400;
      o.type = kind === 'ok' || kind === 'vip' ? 'sine' : 'square';
      g.gain.setValueAtTime(0.12, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + (kind === 'ok' ? 0.18 : 0.4));
      o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.45);
    }
  } catch { /* no audio */ }
  if (kind === 'bad' || kind === 'dup') return alarm();
  buzz(kind === 'ok' || kind === 'vip' ? [60] : kind === 'verify' ? [60, 40, 60, 40, 60] : [200, 80, 200]);
}

// Vibration. Android: the Vibration API. iPhone: Safari has no Vibration API at all, but Safari 18+ gives a haptic
// tick when a switch control (<input type="checkbox" switch>) is flipped, so a hidden switch is flipped instead.
// Unofficial, one light tick per flip, and Safari may only allow it right after a tap: the red flash and the alarm
// tone still carry the alert when it doesn't fire.
let hapticLabel = null;
function iosTick() {
  try {
    if (!hapticLabel) {
      hapticLabel = document.createElement('label');
      hapticLabel.setAttribute('aria-hidden', 'true');
      hapticLabel.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-9px;top:0';
      hapticLabel.innerHTML = '<input type="checkbox" switch tabindex="-1">';
      document.body.appendChild(hapticLabel);
    }
    hapticLabel.click();
  } catch { /* not supported */ }
}
const buzz = (p) => {
  if (navigator.vibrate) return navigator.vibrate(p);
  const n = Math.min(4, Math.ceil(p.length / 2));   // one tick per pulse in the pattern
  for (let i = 0; i < n; i++) setTimeout(iosTick, i * 140);
};

// NOT VALID / ALREADY IN: the door must notice. A long triple buzz, three low-high alarm notes, and the red screen
// flashes three times (the flash works even on silent mode with no haptics).
function alarm() {
  buzz([300, 120, 300, 120, 300]);
  try {
    if (audio) [0, 0.22, 0.44].forEach((t, i) => {
      const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + t;
      o.type = 'square'; o.frequency.setValueAtTime(i % 2 ? 180 : 140, at); o.frequency.linearRampToValueAtTime(i % 2 ? 140 : 180, at + 0.18);
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.16, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
      o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.21);
    });
  } catch { /* no audio */ }
  const r = $('result');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    r.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(1.9)' }, { filter: 'brightness(1)' }], { duration: 220, iterations: 3, easing: 'ease-out' });
  }
}

// ---------------- checking a code ----------------
let inFlight = false;
let lastCode = '';
let lastAt = 0;
let pending = '';   // TREATS code waiting for staff to say who is holding it
const at = (iso) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });

async function check(raw, ladies) {
  const code = String(raw || '').trim().toUpperCase();
  if (!code || inFlight) return;
  inFlight = true;
  lastCode = code; lastAt = Date.now();
  try {
    const r = await adminApi('/api/admin/checkin', { method: 'POST', body: { code, ladies, eventSlug } });
    if (r.result === 'verify') {
      pending = code;
      show('verify', {
        word: 'Ladies ticket',
        sub: `${r.tierName} · ${r.code}. Check who is holding it.`,
        actions: `<button class="btn result-btn result-btn--lady" type="button" data-ladies="lady">Lady: admit</button>
          <button class="btn result-btn result-btn--guy" type="button" data-ladies="upgraded">Guy: collect ${money(r.upgradeFee)}</button>
          <button class="btn result-btn result-btn--cancel" type="button" data-ladies="cancel">Don't admit</button>`,
      });
    } else if (r.result === 'admitted') {
      pending = '';
      if (r.upgraded) show('verify', { word: `Collect ${money(r.upgradeFee)}`, name: r.guest ? `Bought by ${r.guest}` : '', sub: `${r.tierName} → guys' price · ${r.code}. Take the money, then let him in.`, actions: `<button class="btn result-btn result-btn--guy" type="button" data-sq-upgrade="${esc(r.code)}" data-amount="${r.upgradeFee}">Charge ${money(r.upgradeFee)} on Square</button>
        <button class="btn result-btn result-btn--lady" type="button" data-done="1">Paid cash · next guest</button>` });
      else if (r.comp) show('vip', { word: 'Admit · VIP', name: r.guest || '', sub: `${r.tierName} · Complimentary · ${r.code}`, auto: true });
      else show('ok', { word: 'Admit', name: r.guest || '', sub: `${r.tierName} · ${r.code}`, auto: true });
    } else {
      pending = '';
      show('dup', { word: 'Already in', name: r.guest || '', sub: `${r.tierName} · ${r.code} · scanned at ${at(r.checkedInAt)}${r.checkedInBy ? ` by ${r.checkedInBy}` : ''}. Don't admit twice.` });
    }
    refresh().catch(() => {});
  } catch (err) {
    pending = '';
    if (err.status === 404) show('bad', { word: 'Not valid', sub: `No paid ticket matches ${code}. Offer Last Call at the door.` });
    else if (err.status === 409) show('bad', { word: 'Wrong night', sub: err.message });
    else if (err.status === 410) show('bad', { word: 'Not valid', sub: err.message });
    else if (err.status === 400) show('signal', { word: 'Reload', sub: err.message });
    else show('signal', { word: 'No signal', sub: `Couldn't reach the ticket list. Check the connection and scan ${code} again.` });
  } finally {
    inFlight = false;
  }
}
async function ladiesChoice(choice, b) {
  const code = pending;
  if (!code) return closeResult();
  if (choice === 'cancel') {
    pending = '';
    show('bad', { word: 'Not admitted', sub: `${code} was not used. Scan it again when ready.` });
    return;
  }
  b.disabled = true;
  pending = '';
  await check(code, choice);
}

// Lost QR: look the buyer up by email, then admit ticket by ticket.
$('lookup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = $('lookup-results');
  box.innerHTML = '<p class="muted" style="margin:12px 0 0">Searching…</p>';
  try {
    const { orders } = await adminApi(`/api/admin/lookup?email=${encodeURIComponent($('lookup').value)}`);
    if (!orders.length) { box.innerHTML = '<p class="muted" style="margin:12px 0 0">No paid orders for that email on this site. Eventbrite buyers are in the Eventbrite app.</p>'; return; }
    box.innerHTML = orders.map((o) => `
      <div style="margin-top:14px;border:1px solid var(--line);border-radius:var(--r);padding:12px 14px">
        <div class="muted" style="font-size:13px">${o.status === 'refunded' ? '<b style="color:var(--bad)">REFUNDED: not valid</b>' : `Paid ${money(o.total)}`}</div>
        ${o.tickets.map((tk) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:8px">
            <span><code style="letter-spacing:.06em">${esc(tk.code)}</code> <span class="muted">· ${esc(tk.tierName)}</span></span>
            ${o.status !== 'paid' ? '' : tk.checkedInAt
              ? '<span class="badge">Already in</span>'
              : `<button class="btn btn--primary btn--sm" type="button" data-admit="${esc(tk.code)}">Admit</button>`}
          </div>`).join('')}
      </div>`).join('');
  } catch (err) {
    box.innerHTML = `<p style="color:var(--bad);margin:12px 0 0">${esc(err.message)}</p>`;
  }
});
$('lookup-results').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-admit]');
  if (!b) return;
  await check(b.dataset.admit);
  if (!pending) b.replaceWith(Object.assign(document.createElement('span'), { className: 'badge', textContent: 'Admitted' }));
});

// ---------------- the full-screen scanner ----------------
let scanner = null;
let wake = null;
async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch { wake = null; }
}

$('cam-btn').addEventListener('click', async () => {
  const btn = $('cam-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Starting camera…';
  // one tap unlocks camera, sound and the screen wake lock (iPhone only allows them from a tap)
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume?.(); } catch { audio = null; }
  $('scanner').hidden = false;          // Safari only feeds frames to a visible video
  try {
    scanner = await startScanner($('video'), onScan);
    scanning = true;
    document.documentElement.classList.add('is-scanning');
    keepAwake();
  } catch (err) {
    $('scanner').hidden = true;
    show('signal', { word: 'Camera off', sub: cameraErrorMessage(err) });
  } finally {
    btn.disabled = false;
    btn.innerHTML = `${icons.camera} Start scanning`;
  }
});

function onScan(text) {
  const code = text.trim().toUpperCase();
  // while a result is up, or the same ticket is still in front of the lens, ignore it
  if (resultOpen || inFlight) return;
  if (code === lastCode && Date.now() - lastAt < 4000) return;
  check(code);
}

let torchOn = false;
$('torch').addEventListener('click', async () => {
  if (!scanner) return;
  const ok = await scanner.torch(!torchOn);
  if (ok) { torchOn = !torchOn; $('torch').setAttribute('aria-pressed', String(torchOn)); }
  else $('scanner-tip').textContent = "This phone's browser won't switch the light on.";
});
$('cam-close').addEventListener('click', stopCam);

function stopCam() {
  scanning = false;
  scanner?.stop();
  scanner = null;
  torchOn = false;
  $('torch').setAttribute('aria-pressed', 'false');
  $('scanner').hidden = true;
  document.documentElement.classList.remove('is-scanning');
  try { wake?.release(); } catch { /* already gone */ }
  wake = null;
}

// The camera and the wake lock drop when the phone sleeps or switches app.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && scanning) stopCam();
});


// ---------------- Square at the door ----------------
// Opens the Square Point of Sale app with the amount filled in (Square's Point of Sale API for mobile web). The guest
// pays in the Square app (Tap to Pay or a reader); Square sends the result back to /door, where it is recorded once:
// a paid walk-in also counts +1 inside. The pending sale lives on this phone so it survives the trip to Square and back.
const SQUARE_APP_ID = 'sq0idp-GXzogm-NHLyDsQuyeokIhg';   // public application id (not a secret)
const CALLBACK = `${location.origin}/door`;
const PENDING = 'ge-sq-pending', RESULT = 'ge-sq-result', SHOWN = 'ge-sq-shown';
const keep = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};
const isAndroid = /Android/i.test(navigator.userAgent);

async function chargeOnSquare({ kind, amount, code = '' }) {
  if (!(amount > 0)) return;
  let state;
  try {
    ({ state } = await adminApi('/api/admin/doorsale/start', { method: 'POST', body: { eventSlug, kind, amount, code } }));
  } catch (err) {
    show('signal', { word: 'No signal', sub: `Couldn't start the Square sale (${err.message}). Nothing was charged.` });
    return;
  }
  const label = kind === 'upgrade' ? `guy on ladies ticket ${code}` : 'walk-in';
  const note = `${$('ev-name').textContent.split(' · ')[0] || 'Ghost'} · ${label} · ${staff}`.slice(0, 120);
  keep.set(PENDING, { state, kind, amount, code, at: Date.now() });
  waitBar();
  if (scanning) stopCam();
  if (isAndroid) {
    const p = [
      'action=com.squareup.pos.action.CHARGE', 'package=com.squareup',
      `S.com.squareup.pos.WEB_CALLBACK_URI=${encodeURIComponent(CALLBACK)}`,
      `S.com.squareup.pos.CLIENT_ID=${SQUARE_APP_ID}`, 'S.com.squareup.pos.API_VERSION=v2.0',
      `i.com.squareup.pos.TOTAL_AMOUNT=${amount}`, 'S.com.squareup.pos.CURRENCY_CODE=CAD',
      'S.com.squareup.pos.TENDER_TYPES=com.squareup.pos.TENDER_CARD,com.squareup.pos.TENDER_CASH',
      `S.com.squareup.pos.REQUEST_METADATA=${state}`, `S.com.squareup.pos.NOTE=${encodeURIComponent(note)}`,
    ];
    location.href = `intent:#Intent;${p.join(';')};end`;
    return;
  }
  const data = {
    amount_money: { amount, currency_code: 'CAD' },
    callback_url: CALLBACK, client_id: SQUARE_APP_ID, version: '1.3', notes: note, state,
    options: { supported_tender_types: ['CREDIT_CARD', 'CASH'], auto_return: true, skip_receipt: true },
  };
  location.href = `square-commerce-v1://payment/create?data=${encodeURIComponent(JSON.stringify(data))}`;
}

$('sq-walkin').addEventListener('click', () => chargeOnSquare({ kind: 'walkin', amount: doorPrice }));
$('sq-other').addEventListener('click', () => {
  const v = prompt('Amount to charge on Square ($)', String(doorPrice / 100));
  const amount = Math.round(parseFloat(String(v || '').replace(/[$,]/g, '')) * 100);
  if (amount > 0) chargeOnSquare({ kind: 'walkin', amount });
});
$('result').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sq-upgrade]');
  if (b) { e.stopImmediatePropagation(); e.preventDefault(); chargeOnSquare({ kind: 'upgrade', amount: Number(b.dataset.amount), code: b.dataset.sqUpgrade }); }
}, true);

// Square sent us back: read the result from the address (iOS: ?data={json}; Android: com.squareup.pos.* params),
// keep it on the phone and clean the address so a reload can't count it twice.
(function readSquareReturn() {
  const q = new URLSearchParams(location.search);
  let res = null;
  if (q.has('data')) {
    try {
      const d = JSON.parse(q.get('data'));
      res = { ok: d.status === 'ok', state: d.state || '', tx: d.transaction_id || '', clientTx: d.client_transaction_id || '', error: d.error_code || '' };
    } catch { res = { ok: false, state: '', error: 'data_invalid' }; }
  } else if (q.has('com.squareup.pos.REQUEST_METADATA') || q.has('com.squareup.pos.ERROR_CODE') || q.has('com.squareup.pos.CLIENT_TRANSACTION_ID')) {
    const err = q.get('com.squareup.pos.ERROR_CODE') || '';
    res = { ok: !err, state: q.get('com.squareup.pos.REQUEST_METADATA') || '', tx: q.get('com.squareup.pos.SERVER_TRANSACTION_ID') || '',
      clientTx: q.get('com.squareup.pos.CLIENT_TRANSACTION_ID') || '', error: err };
  }
  if (!res) return;
  keep.set(RESULT, res);
  history.replaceState(null, '', '/door');
})();

const SQ_ERRORS = {
  payment_canceled: 'Cancelled in Square. Nothing was charged.', TRANSACTION_CANCELED: 'Cancelled in Square. Nothing was charged.',
  'com.squareup.pos.ERROR_TRANSACTION_CANCELED': 'Cancelled in Square. Nothing was charged.',
  not_logged_in: 'Sign in to the Square app on this phone first, then try again.', user_not_active: 'This Square account is not active on this phone.',
  no_network_connection: 'Square had no connection. Nothing was charged.', NO_NETWORK: 'Square had no connection. Nothing was charged.',
  could_not_perform: 'Square still has an unfinished sale open. Finish or cancel it in the Square app, then try again.',
  amount_too_small: 'Square says that amount is too small.', amount_too_large: 'Square says that amount is too large.',
  currency_code_mismatch: 'Square is set to a different currency than CAD.', unsupported_tender_type: 'Card payments are not turned on in this Square app.',
  client_not_authorized_for_user: 'This Square account has not allowed the website yet.', user_id_mismatch: 'A different Square account is signed in on this phone.',
};

function showSquare(r, here) {
  if (r.ok) {
    const back = here ? '' : ' If you started in the Ghost Staff app, switch back to it.';
    if (r.kind === 'upgrade') show('ok', { word: 'Paid on Square', name: money(r.amount), sub: `Difference paid for ${r.code}. Let him in.${back}` });
    else show('ok', { word: 'Paid · admit', name: money(r.amount), sub: `${r.duplicate ? 'Already counted.' : `Walk-in paid on Square and counted inside (${r.walkins} walk-in${r.walkins === 1 ? '' : 's'} tonight).`}${back}` });
  } else {
    show('bad', { word: 'Not paid', sub: `${SQ_ERRORS[r.error] || `Square said: ${r.error || 'unknown error'}.`} Don't let them in until it's paid.` });
  }
}

// Square came back to this page: report the result by its sale id (works even when this is Safari and the sale was
// started in the installed app, or nobody is signed in here).
async function finishSquare() {
  const res = keep.get(RESULT);
  if (!res) return;
  keep.del(RESULT);
  const pend = keep.get(PENDING);
  const here = !!(pend && pend.state === res.state);
  if (!res.state) {
    show('verify', { word: 'Check Square', sub: 'Square sent a result without a sale id. Check the Square app before letting anyone in.' });
    return;
  }
  try {
    const r = await api('/api/doorsale/return', { method: 'POST', body: { state: res.state, ok: res.ok, tx: res.tx, clientTx: res.clientTx, error: res.error } });
    keep.set(SHOWN, res.state);           // this phone already showed the result: the app only refreshes its numbers
    if (here) keep.del(PENDING);
    showSquare(r, here);
    if (key) refresh().catch(() => {});
  } catch (err) {
    if (err.status === 404 || err.status === 410) show('verify', { word: 'Check Square', sub: `${err.message} Don't let anyone in until you've checked.` });
    else show('signal', { word: res.ok ? 'Paid, not saved' : 'Not paid', sub: res.ok ? `Square took the payment, but the door list didn't save it (${err.message}). Tap +1 walk-in by hand.` : `${SQ_ERRORS[res.error] || 'Square did not take the payment.'}` });
  }
}
finishSquare();

// Back in the app after paying in Square (Square returned to Safari): ask for the result of the waiting sale,
// and always reload the numbers when the app comes back on screen (iPhone pauses it while you're in Square).
const WAIT_MAX = 15 * 60 * 1000;
function waitBar() {
  const pend = keep.get(PENDING);
  const bar = $('sq-wait');
  if (!bar) return;
  if (!pend) { bar.hidden = true; return; }
  bar.hidden = false;
  $('sq-wait-text').textContent = `Waiting for Square · ${money(pend.amount)} ${pend.kind === 'upgrade' ? `(${pend.code})` : 'walk-in'}`;
}
async function checkWaitingSale() {
  waitBar();
  const pend = keep.get(PENDING);
  if (!pend || !key || resultOpen) return;
  try {
    const r = await adminApi(`/api/admin/doorsale/status?state=${encodeURIComponent(pend.state)}`);
    if (r.pending && !r.old && Date.now() - pend.at < WAIT_MAX) return;   // still in Square
    keep.del(PENDING);
    waitBar();
    refresh().catch(() => {});
    if (r.unknown || r.pending || r.old) return;
    if (keep.get(SHOWN) === pend.state) return;  // already shown on this phone (Safari)
    keep.set(SHOWN, pend.state);
    showSquare(r, true);
  } catch { /* try again next time */ }
}
function backOnScreen() {
  if (document.hidden || !key) return;
  refresh().catch(() => {});
  setTimeout(checkWaitingSale, 400);
}
document.addEventListener('visibilitychange', backOnScreen);
addEventListener('pageshow', backOnScreen);
addEventListener('focus', backOnScreen);
setInterval(() => { if (!document.hidden && keep.get(PENDING)) checkWaitingSale(); }, 4000);
$('sq-wait-cancel').addEventListener('click', () => {
  if (!confirm('Stop waiting for this Square payment? Only do this if it was NOT paid in Square.')) return;
  keep.del(PENDING);
  waitBar();
});
waitBar();
