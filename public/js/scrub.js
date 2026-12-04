// Scroll-scrubbed hero: maps scroll progress through the tall .scrub track to the
// video's currentTime. No autoplay, no loop, no audio. Holds the last frame at the end.

const track = document.querySelector('.scrub');
const video = document.getElementById('scrub-video');
const header = document.getElementById('site-header');
const endbar = document.getElementById('endbar');
const copies = [...document.querySelectorAll('.scrub-copy')];

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ramp = (p, [a, b]) => clamp((p - a) / (b - a));
const parse = (el, attr) => (el.getAttribute(attr) || '').split(/\s+/).filter(Boolean).map(Number);

// Phones held upright get a dedicated vertical cut of the video: sharper than
// cropping the middle out of the wide version and stretching it.
const portrait = matchMedia('(max-width: 899px) and (orientation: portrait)').matches;
if (portrait) {
  video.poster = video.dataset.posterMobile;
  video.classList.add('scrub-video--portrait');
}

const fades = [...copies, endbar].map((el) => ({
  el,
  fadeIn: parse(el, 'data-fade-in'),
  fadeOut: parse(el, 'data-fade-out'),
}));

function progress() {
  const r = track.getBoundingClientRect();
  const span = track.offsetHeight - innerHeight;
  return span > 0 ? clamp(-r.top / span) : 1;
}

function opacityAt(f, p) {
  let o = f.fadeIn.length ? ramp(p, f.fadeIn) : 1;
  if (f.fadeOut.length) o *= 1 - ramp(p, f.fadeOut);
  return o;
}

function paintOverlays(p) {
  const heroLeft = track.getBoundingClientRect().bottom <= innerHeight * 0.5;
  for (const f of fades) {
    const o = opacityAt(f, p);
    if (f.el === endbar) {
      endbar.classList.toggle('is-on', o > 0.5 && !heroLeft);
      continue;
    }
    f.el.style.opacity = o.toFixed(3);
    f.el.style.translate = `0 ${((1 - o) * 14).toFixed(1)}px`;
    f.el.style.visibility = o < 0.02 ? 'hidden' : ''; // faded-out copy (and its button) can't be clicked or tabbed to
  }
  header.classList.toggle('is-solid', heroLeft || track.getBoundingClientRect().bottom <= header.offsetHeight);
}

// ---------- Reduced motion: still frame, final copy, no scrubbing ----------
if (reduced.matches) {
  video.removeAttribute('src');
  video.querySelectorAll('source').forEach((s) => s.remove());
  video.poster = portrait ? video.dataset.endMobile : video.dataset.end;
  video.load();
  const end = copies.find((c) => c.classList.contains('scrub-copy--end'));
  copies.forEach((c) => { c.style.opacity = c === end ? '1' : '0'; c.style.visibility = c === end ? '' : 'hidden'; });
  const onScroll = () => {
    const past = track.getBoundingClientRect().bottom <= header.offsetHeight;
    header.classList.toggle('is-solid', past);
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
} else {
  startScrub();
}

function startScrub() {
  // Smaller file on phones and slow connections.
  const small = matchMedia('(max-width: 899px)').matches || navigator.connection?.saveData;
  const src = portrait ? video.dataset.srcMobile : small ? video.dataset.srcSd : video.dataset.srcHd;

  let duration = 0;
  let shown = 0; // smoothed time actually displayed
  let running = false;

  const ready = () => { duration = video.duration || 0; };
  video.addEventListener('loadedmetadata', ready);
  if (video.readyState >= 1) ready();

  // Download the whole clip once so every scroll position can seek instantly.
  // The <video> keeps preload="metadata" until this finishes.
  fetch(src)
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(r.status))))
    .then((blob) => {
      video.querySelectorAll('source').forEach((s) => s.remove());
      video.src = URL.createObjectURL(blob);
      video.load();
    })
    .catch(() => { /* streaming source still works, just less smooth */ });

  // iOS only paints seeks after the video has been "played" once by a gesture.
  const prime = () => {
    const pr = video.play();
    if (pr) pr.then(() => video.pause()).catch(() => {});
    removeEventListener('touchstart', prime);
  };
  addEventListener('touchstart', prime, { passive: true, once: true });

  function frame() {
    const p = progress();
    if (duration) {
      const target = p * (duration - 1 / 24); // stop on the last real frame
      shown += (target - shown) * 0.2;
      if (Math.abs(target - shown) < 0.002) shown = target;
      if (!video.seeking && Math.abs(video.currentTime - shown) > 1 / 60) {
        video.currentTime = shown;
      }
    }
    paintOverlays(p);
    if (running) requestAnimationFrame(frame);
  }

  // Only run the loop while the hero is on screen.
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting && !running) { running = true; requestAnimationFrame(frame); }
    else if (!e.isIntersecting) { running = false; paintOverlays(progress()); }
  }).observe(track);

  addEventListener('scroll', () => { if (!running) paintOverlays(progress()); }, { passive: true });
  paintOverlays(progress());
}
