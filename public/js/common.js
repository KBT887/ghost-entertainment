// Shared helpers for every page.

const p = (d) => `<path d="${d}"/>`;
const svg = (body) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

// Lucide icon paths (ISC licence).
export const icons = {
  calendar: svg('<rect x="3" y="4" width="18" height="18" rx="2"/>' + p('M16 2v4M8 2v4M3 10h18')),
  clock: svg('<circle cx="12" cy="12" r="10"/>' + p('M12 6v6l4 2')),
  pin: svg(p('M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z') + '<circle cx="12" cy="10" r="3"/>'),
  trophy: svg(p('M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22M18 2H6v7a6 6 0 0 0 12 0V2Z')),
  minus: svg(p('M5 12h14')),
  plus: svg(p('M5 12h14M12 5v14')),
  arrow: svg(p('M5 12h14M12 5l7 7-7 7')),
  check: svg(p('M20 6 9 17l-5-5')),
  x: svg(p('M18 6 6 18M6 6l12 12')),
  alert: svg(p('m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3ZM12 9v4M12 17h.01')),
  shield: svg(p('M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z') + p('m9 12 2 2 4-4')),
  zap: svg(p('M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14Z')),
  receipt: svg(p('M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z') + p('M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11')),
  instagram: svg('<rect x="2" y="2" width="20" height="20" rx="5"/>' + p('M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37ZM17.5 6.5h.01')),
  mail: svg('<rect x="2" y="4" width="20" height="16" rx="2"/>' + p('m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7')),
  camera: svg(p('M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z') + '<circle cx="12" cy="13" r="3"/>'),
  ticket: svg(p('M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z') + p('M13 5v2M13 17v2M13 11v2')),
  send: svg(p('m22 2-7 20-4-9-9-4Z') + p('M22 2 11 13')),
  link: svg(p('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71') + p('M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71')),
  download: svg(p('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3')),
  search: svg('<circle cx="11" cy="11" r="8"/>' + p('m21 21-4.3-4.3')),
  list: svg(p('M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01')),
  printer: svg(p('M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2') + p('M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6') + '<rect x="6" y="14" width="12" height="8" rx="1"/>'),
};

export const TZ = 'America/Toronto';

export const money = (cents) =>
  '$' + (cents / 100).toLocaleString('en-CA', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });

export const fmtDate = (iso, opts) => new Date(iso).toLocaleString('en-CA', { timeZone: TZ, ...opts });
export const fmtDay = (iso) => fmtDate(iso, { weekday: 'short', month: 'short', day: 'numeric' });
export const fmtTime = (iso) => fmtDate(iso, { hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\s?([ap])\.?m\.?/i, (_, x) => x.toUpperCase() + 'M');

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Something went wrong.');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// Staff sign-in: trades the password for a 7-day token. Pages keep only the token, never the password.
export const signIn = (password, staff = '') =>
  api('/api/admin/login', { method: 'POST', body: { password }, headers: { 'x-door-staff': staff } }).then((r) => r.token);

export function toast(msg, ms = 3600) {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('is-on'), ms);
}

// Fill any <span data-icon="name"></span> placeholders.
export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (!el.firstChild) el.innerHTML = icons[el.dataset.icon] || '';
  });
}

export function initReveal(root = document) {
  const els = root.querySelectorAll('.reveal:not(.is-in)');
  if (reducedMotion() || !('IntersectionObserver' in window)) {
    els.forEach((el) => el.classList.add('is-in'));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }),
    { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
  );
  els.forEach((el) => io.observe(el));
}

export async function initChrome() {
  hydrateIcons();
  const header = document.querySelector('.site-header');
  if (header) {
    const onScroll = () => header.classList.toggle('is-scrolled', scrollY > 8);
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
  const year = document.querySelector('[data-year]');
  if (year) year.textContent = new Date().getFullYear();
  initReveal();
  try {
    const config = await api('/api/config');
    const { demoMode } = config;
    if (demoMode && !document.querySelector('.notice') && !document.body.hasAttribute('data-no-notice')) {
      const n = document.createElement('div');
      n.className = 'notice';
      n.innerHTML = '<strong>Demo mode.</strong> No Stripe key is set, so checkout skips payment and nothing is charged.';
      document.body.prepend(n);
    }
    return config;
  } catch {
    return { demoMode: false, salesOpen: false };
  }
}

// Live countdown. Writes static text for screen readers and reduced motion.
export function countdown(el, iso) {
  const target = Date.parse(iso);
  const units = [['d', 86400], ['h', 3600], ['m', 60], ['s', 1]];
  const labels = { d: 'days', h: 'hrs', m: 'min', s: 'sec' };
  el.innerHTML = units.map(([u]) => `<div><b data-u="${u}">00</b><small>${labels[u]}</small></div>`).join('');
  el.setAttribute('aria-label', `Starts ${fmtDay(iso)} at ${fmtTime(iso)}`);
  el.setAttribute('role', 'timer');
  const tick = () => {
    let left = Math.max(0, Math.floor((target - Date.now()) / 1000));
    for (const [u, size] of units) {
      const v = Math.floor(left / size);
      left -= v * size;
      el.querySelector(`[data-u="${u}"]`).textContent = String(v).padStart(2, '0');
    }
  };
  tick();
  if (!reducedMotion()) setInterval(tick, 1000);
  else setInterval(tick, 60000);
}

// After the night: where the $250 costume contest stands (entries, then the Instagram poll, then the winner).
// Returns '' once it's over, so pages just stop mentioning it.
export function contestHtml(e, now = Date.now()) {
  const c = e?.contest;
  if (!c || now >= Date.parse(c.showUntil)) return '';
  const ig = '<a href="https://www.instagram.com/ghost_.entertainment" target="_blank" rel="noopener">@ghost_.entertainment</a>';
  let step;
  if (now < Date.parse(c.entriesClose)) {
    step = `Post your costume photo from the night (post or story) and tag ${ig} by <b>${fmtDay(c.entriesClose)}, 11:59PM</b>. You must be following ${ig} to win, and your account has to be public so we can see the tag. The top 4 go to a poll on our story <b>${fmtDay(c.pollStart)}, ${fmtTime(c.pollStart)} to ${fmtTime(c.pollEnd)}</b>.`;
  } else if (now < Date.parse(c.pollStart)) {
    step = `Entries are closed. We're picking the top 4 now (you must be following ${ig} to win). Vote on our Instagram story <b>${fmtDay(c.pollStart)}, ${fmtTime(c.pollStart)} to ${fmtTime(c.pollEnd)}</b>.`;
  } else if (now < Date.parse(c.pollEnd)) {
    step = `<b>Voting is open now</b> on our Instagram story until ${fmtTime(c.pollEnd)}. Go pick your favourite: ${ig}.`;
  } else if (now < Date.parse(c.winner)) {
    step = `Voting is closed. The winner is announced on ${ig} at <b>${fmtTime(c.winner)}</b>.`;
  } else {
    step = `The winner has been announced on ${ig}. They have 24 hours to DM us, or the $250 goes to the runner-up. Winners must be following ${ig}.`;
  }
  return `<div class="contest"><p class="contest-title"><span data-icon="trophy"></span>$250 best costume</p><p>${step}</p></div>`;
}
