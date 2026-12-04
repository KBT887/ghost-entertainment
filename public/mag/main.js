// Concept 07 "The Ghost issue". No framework: cover video, contents preview, the night scrubber, in-view video, phone dock, section reveals.
document.documentElement.classList.replace('no-js', 'js');
// ?shot: fixed-height hero for full-page review screenshots (a very tall window would stretch it)
const shotH = new URLSearchParams(location.search).get('shot');
if (shotH) document.documentElement.style.setProperty('--shot-h', shotH + 'px');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');

// ---- hero: pick the file for the screen shape, then play (poster stays if autoplay is refused)
const hero = document.querySelector('[data-hero]');
if (hero) {
  const tall = matchMedia('(max-aspect-ratio: 4/5)').matches;
  const small = innerWidth < 1100;
  // the inline script under the video already picked the file; only pick here if it didn't run
  // the file comes from the <source> list in the HTML (no script needed)
  // Safari can refuse the first play() on a fresh visit (still loading, slow network, Low Power Mode).
  // Keep asking until it actually plays: when data arrives, when the page shows again, on the first touch or scroll.
  hero.muted = true; hero.defaultMuted = true; hero.playsInline = true;
  const kick = () => { if (!reduce.matches && hero.paused) hero.play().catch(() => {}); };
  ['loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough', 'stalled', 'suspend'].forEach((ev) => hero.addEventListener(ev, kick));
  addEventListener('pageshow', kick);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
  const firstTouch = () => { kick(); if (!hero.paused) ['touchstart', 'pointerdown', 'scroll', 'keydown'].forEach((ev) => removeEventListener(ev, firstTouch)); };
  ['touchstart', 'pointerdown', 'scroll', 'keydown'].forEach((ev) => addEventListener(ev, firstTouch, { passive: true }));
  let tries = 0;
  const retry = setInterval(() => { if (!hero.paused || ++tries > 20) clearInterval(retry); else kick(); }, 500);
  kick();

}

// ---- other videos only play while on screen
const vids = document.querySelectorAll('video[data-inview]');
const vio = new IntersectionObserver((es) => es.forEach((e) => {
  const v = e.target;
  if (e.isIntersecting && !reduce.matches) { v.preload = 'auto'; v.play().catch(() => {}); } else v.pause();
}), { threshold: 0.25 });
vids.forEach((v) => vio.observe(v));

// ---- index: a picture of the night follows the pointer (mouse only)
const index = document.querySelector('[data-index]');
if (index && finePointer.matches) {
  const peek = new Image();
  peek.className = 'index-peek';
  peek.alt = '';
  peek.setAttribute('aria-hidden', 'true');
  index.after(peek);
  let x = 0, y = 0, raf = 0;
  const move = () => { peek.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -60%)`; raf = 0; };
  index.querySelectorAll('a').forEach((a) => {
    const src = a.dataset.preview;
    new Image().src = src;
    a.addEventListener('pointerenter', () => { peek.src = src; peek.classList.add('on'); });
    a.addEventListener('pointerleave', () => peek.classList.remove('on'));
  });
  index.addEventListener('pointermove', (e) => {
    const r = index.parentElement.getBoundingClientRect();
    x = e.clientX - r.left; y = e.clientY - r.top;
    if (!raf) raf = requestAnimationFrame(move);
  });
}

// ---- Tricks or Treats: scrub the night by the camera's own clock (times read from the clips' metadata).
// Seen through a camcorder viewfinder: REC, a running date stamp, a flash and a small zoom settle on each new
// shot, digits that roll, and a timeline whose ticks sit at the real camera times.
const MOMENTS = [
  ['tot-3019-1302', '00:32:34', 'Hands up by the speakers.'],
  ['tot-3019-1500', '00:32:54', 'Boots on the red floor.'],
  ['tot-3021-0029', '00:50:52', 'The court goes dark.'],
  ['tot-3022-0012', '00:52:04', 'The GHOST laptop at the booth.'],
  ['tot-3022-0184', '00:52:21', 'Hands up in the blue light.'],
  ['tot-3022-0493', '00:52:52', 'Costumes on the floor.'],
  ['tot-3023-0125', '00:53:18', 'Glow paint and top hats.'],
  ['tot-3023-0212', '00:53:26', 'A circle opens up.'],
  ['tot-3023-0461', '00:53:51', 'Wall to wall.'],
  ['tot-3024-0123', '00:54:27', 'The fog rolls in.'],
  ['tot-3024-0208', '00:54:36', 'Lasers through the fog.'],
  ['tot-3024-0491', '00:55:04', 'Everyone moving.'],
  ['tot-3026-0235', '01:07:00', 'Bunny ears and glow sticks.'],
  ['tot-3027-0236', '01:09:00', 'Red lasers, white fog.'],
  ['tot-3028-0203', '01:10:08', 'On the decks.'],
  ['tot-3733-0004', '01:28:33', 'Laser silhouettes.'],
  ['tot-3733-0419', '01:29:15', 'Purple, full blast.'],
  ['tot-3733-0502', '01:29:23', 'Still dancing at half past one.'],
  ['tot-3734-0003', '01:30:58', 'And still going.'],
];
const scrub = document.querySelector('[data-scrub]');
if (scrub) {
  const $ = (k) => scrub.querySelector(`[data-${k}]`);
  const frame = $('frames'), range = $('range'), clock = $('clock'), what = $('what');
  const fill = $('fill'), flash = $('flash'), stamp = $('stamp'), count = $('count'), play = $('play');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const big = innerWidth > 900;
  const secs = (hms) => { const [h, m, s] = hms.split(':').map(Number); return h * 3600 + m * 60 + s; };
  const T = MOMENTS.map((m) => secs(m[1]));
  const t0 = T[0], t1 = T[T.length - 1];
  const at = (t) => ((t - t0) / (t1 - t0)) * 100;                    // % along the timeline
  const label = (hms) => { const [h, m, s] = hms.split(':').map(Number); return [`${h % 12 || 12}:${String(m).padStart(2, '0')}`, `:${String(s).padStart(2, '0')}`, h < 12 ? 'AM' : 'PM']; };

  frame.innerHTML = '';
  const imgs = MOMENTS.map(([f, , w], i) => {
    const im = new Image(1920, 1080);
    im.alt = w.replace(/\.$/, '');
    im.decoding = 'async';
    im.src = `/mag/img/${f}${big ? '' : '-sm'}.webp`;
    if (i) im.loading = 'lazy';
    frame.append(im);
    return im;
  });
  // ticks at the real camera times, hour marks underneath
  $('ticks').innerHTML = T.map((t) => `<i style="left:${at(t)}%"></i>`).join('');
  $('hours').innerHTML = [['00:35:00', '12:35'], ['01:00:00', '1:00'], ['01:30:00', '1:30 AM']]
    .map(([hms, txt]) => `<span style="left:${at(secs(hms))}%">${txt}</span>`).join('');

  // clock digits that roll: each changed character slides up into place
  const setClock = (txt) => {
    const old = clock.textContent;
    clock.innerHTML = [...txt].map((ch) => `<span>${ch}</span>`).join('');
    if (still.matches || !old) return;
    [...clock.children].forEach((sp, k) => {
      if (old[k] !== txt[k]) sp.animate([{ transform: 'translateY(55%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)', delay: k * 18 });
    });
  };

  let cur = -1;
  const show = (i, fromTime) => {
    if (!fromTime) range.value = T[i];
    fill.style.transform = `scaleX(${(range.value - t0) / (t1 - t0)})`;
    if (i === cur) return;
    const prev = imgs[cur];
    if (prev) prev.classList.remove('on');
    imgs[i].classList.add('on');
    if (!still.matches && cur >= 0) {
      imgs[i].animate([{ transform: 'scale(1.06)', opacity: 0.4 }, { transform: 'scale(1)', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
      flash.animate([{ opacity: 0.55 }, { opacity: 0 }], { duration: 170, easing: 'ease-out' });
      what.animate([{ transform: 'translateY(30%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
    cur = i;
    const [hm, s, ap] = label(MOMENTS[i][1]);
    setClock(hm);
    scrub.querySelector('[data-ampm]').textContent = ap;
    what.textContent = MOMENTS[i][2];
    stamp.textContent = `OCT 31 2026  ${hm}${s} ${ap}`;
    count.textContent = `${String(i + 1).padStart(2, '0')}/${MOMENTS.length}`;
    range.setAttribute('aria-valuetext', `${hm} ${ap}, ${MOMENTS[i][2]}`);
  };
  // the slider runs on real seconds; it snaps the picture to the nearest moment
  const nearest = (t) => T.reduce((b, x, k) => (Math.abs(x - t) < Math.abs(T[b] - t) ? k : b), 0);
  range.min = t0; range.max = t1; range.step = 1;
  range.hidden = false;
  range.addEventListener('input', () => { stop(); show(nearest(+range.value), true); });
  range.addEventListener('change', () => show(nearest(+range.value)));   // settle the thumb on the moment on release
  frame.addEventListener('click', () => { stop(); show((cur + 1) % MOMENTS.length); });

  // Play the night: steps through every moment, then stops on the last one
  let timer = 0;
  function stop() { clearInterval(timer); timer = 0; play.textContent = 'Play the night'; play.setAttribute('aria-pressed', 'false'); }
  play.hidden = false;
  play.addEventListener('click', () => {
    if (timer) return stop();
    if (cur === MOMENTS.length - 1) show(0);
    play.textContent = 'Pause'; play.setAttribute('aria-pressed', 'true');
    timer = setInterval(() => { if (cur >= MOMENTS.length - 1) return stop(); show(cur + 1); }, 1300);
  });

  new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { imgs.forEach((im) => { im.loading = 'eager'; }); o.disconnect(); } },
    { rootMargin: '600px' }).observe(scrub);
  show(0);
}

// ---- phone dock: hide while the hero or the closing section is on screen (they carry the same button)
const dock = document.querySelector('[data-dock]');
if (dock) {
  const seen = new Set();
  const dio = new IntersectionObserver((es) => {
    es.forEach((e) => (e.isIntersecting ? seen.add(e.target) : seen.delete(e.target)));
    dock.classList.toggle('on', seen.size === 0);
  }, { threshold: 0.15 });
  document.querySelectorAll('.cover, .close').forEach((s) => dio.observe(s));
}

// ---- someone sits on the hero for 8 seconds without touching anything: glide down to the contents
// Counts only while the tab is visible and the page is still at the top; any scroll, tap, click or key cancels it. Once per visit.
(() => {
  const target = document.getElementById('nights');
  if (!target || location.hash) return;
  const WAIT = 8000;
  let left = WAIT, started = 0, timer = 0, done = false;
  const evts = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'scroll'];
  const cancel = () => { done = true; clearTimeout(timer); evts.forEach((e) => removeEventListener(e, onUser, { passive: true })); document.removeEventListener('visibilitychange', onVis); };
  const onUser = (e) => { if (e.type === 'scroll' && scrollY < 4) return; cancel(); };
  const go = () => {
    if (done || scrollY > 4) return cancel();
    cancel();
    // land on the "Contents" title itself (the section opens with a tall empty margin), a small even gap above it;
    // the top bar scrolls away with the cover, so it isn't subtracted
    const title = document.getElementById('nights-title') || target;
    const gap = () => Math.round(Math.min(120, Math.max(48, innerHeight * 0.1)));
    const dest = () => Math.max(0, Math.round(title.getBoundingClientRect().top + scrollY - gap()));
    if (reduce.matches) { scrollTo({ top: dest(), behavior: 'instant' }); return; }
    // own glide instead of the browser's smooth scroll (that one drifted ~70px on phones when layout moved mid-way):
    // the target is re-measured every frame, so it always lands exactly; any touch, wheel or key stops it
    const from = scrollY, dur = 1400, t0 = performance.now();
    const ease = (x) => 1 - Math.pow(1 - x, 3);
    let stop = false;
    const halt = () => { stop = true; ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach((e) => removeEventListener(e, halt)); };
    ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach((e) => addEventListener(e, halt, { passive: true }));
    const step = (now) => {
      if (stop) return;
      const k = Math.min(1, (now - t0) / dur);
      scrollTo({ top: Math.round(from + (dest() - from) * ease(k)), behavior: 'instant' });
      if (k < 1) requestAnimationFrame(step); else { scrollTo({ top: dest(), behavior: 'instant' }); halt(); }
    };
    requestAnimationFrame(step);
  };
  const run = () => { started = Date.now(); timer = setTimeout(go, left); };
  const onVis = () => {
    if (document.hidden) { clearTimeout(timer); left -= Date.now() - started; }
    else run();
  };
  evts.forEach((e) => addEventListener(e, onUser, { passive: true }));
  document.addEventListener('visibilitychange', onVis);
  if (!document.hidden) run();
})();

// ---- each block settles in once as it comes on screen (a 12px rise; reduced motion keeps only the fade)
const rio = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); rio.unobserve(e.target); } }),
  { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
document.querySelectorAll('.rise').forEach((el) => rio.observe(el));
