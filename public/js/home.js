import { api, esc, money, fmtDay, fmtTime, initChrome, hydrateIcons, initReveal, countdown, contestHtml } from './common.js';

initChrome();

const IG = 'https://www.instagram.com/ghost_.entertainment';
const feature = document.getElementById('feature');
const pastList = document.getElementById('past-list');

try {
  const { events, pastEvents } = await api('/api/events');
  const upcoming = events.filter((x) => !x.ended).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const last = events.filter((x) => x.ended).sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt))[0];
  if (upcoming.length) renderFeature(upcoming[0]);
  else renderNextDrop(last);
  pastList.innerHTML = pastEvents
    .map((p, i) => `
      <li class="past-card reveal" data-delay="${Math.min(i, 3)}">
        <figure>
          <${p.recap ? `button type="button" class="past-flyer past-open" data-recap="${i}" aria-haspopup="dialog" aria-label="${esc(p.name)}: ${p.recap.video || p.recap.videos ? 'watch the recap' : 'see the photos'}"` : 'div class="past-flyer"'}>
            <img src="${esc(p.image)}" alt="${esc(p.imageAlt)}" width="${p.imageWidth}" height="${p.imageHeight}" loading="lazy" decoding="async">
            ${/sold/i.test(p.stat) ? '<span class="stamp" aria-hidden="true">Sold out</span>' : ''}
            ${p.recap ? `<span class="past-play" aria-hidden="true">${p.recap.video || p.recap.videos ? 'Watch the recap' : 'See the photos'}</span>` : ''}
          </${p.recap ? 'button' : 'div'}>
          <figcaption>
            <span class="past-name">${esc(p.name)}</span>
            <span class="past-meta">${esc(p.kind)}, ${esc(p.date)}${/sold/i.test(p.stat) ? '. <strong>Sold out</strong>' : ''}</span>
          </figcaption>
        </figure>
      </li>`)
    .join('');
  initReveal(pastList);
  initRecaps(pastEvents);
} catch {
  feature.innerHTML = '<p class="muted">Events could not load. Refresh to try again.</p>';
}

// Tap a past flyer: what happened that day or night. One <dialog>, filled per event.
function initRecaps(past) {
  const dlg = document.getElementById('recap');
  if (!dlg || typeof dlg.showModal !== 'function') return;
  const reels = dlg.querySelector('.recap-videos');
  const photos = dlg.querySelector('.recap-photos');
  pastList.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-recap]');
    if (!btn) return;
    const p = past[+btn.dataset.recap];
    dlg.querySelector('#recap-title').textContent = p.name;
    dlg.querySelector('.recap-meta').textContent = `${p.kind}, ${p.date}`;
    dlg.querySelector('.recap-line').textContent = p.recap.line;
    const facts = dlg.querySelector('.recap-facts');
    facts.textContent = p.recap.facts || '';
    facts.hidden = !p.recap.facts;
    // one video, or several with a label each (BBQ: the day, then the after party)
    const vids = p.recap.videos || (p.recap.video ? [{ src: p.recap.video, poster: p.recap.poster }] : []);
    reels.innerHTML = vids.map((v) => `<figure>${v.label ? `<figcaption>${esc(v.label)}</figcaption>` : ''}
      <video src="${esc(v.src)}"${v.poster ? ` poster="${esc(v.poster)}"` : ''} muted loop playsinline controls preload="metadata"></video></figure>`).join('');
    reels.classList.toggle('is-pair', vids.length > 1);
    reels.hidden = !vids.length;
    photos.innerHTML = p.recap.photos.map((ph) => `<li><img src="${esc(ph.src)}" alt="${esc(ph.alt)}" loading="lazy" decoding="async"></li>`).join('');
    photos.hidden = !p.recap.photos.length;
    photos.classList.toggle('is-feature', p.recap.layout === 'feature');
    dlg.showModal();
    dlg.scrollTop = 0;
    reels.querySelector('video')?.play().catch(() => {});
  });
  dlg.querySelector('.recap-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });   // tap outside the panel
  dlg.addEventListener('close', () => { reels.querySelectorAll('video').forEach((v) => v.pause()); reels.innerHTML = ''; });
}

// Nothing on sale: thank the crowd, keep the costume contest visible, point at Instagram for the next drop.
function renderNextDrop(last) {
  feature.classList.add('feature--solo');
  feature.innerHTML = `
    <div class="reveal">
      <h2 class="h2" id="next-title">Next drop: soon.</h2>
      <p class="lede">${last ? `${esc(last.name)} is in the books. Sold out, packed out. Thank you, Windsor.` : 'Thank you, Windsor.'} The next one drops on Instagram first.</p>
      ${contestHtml(last)}
      <div class="feature-cta">
        <a class="btn btn--primary" href="${IG}" target="_blank" rel="noopener"><span data-icon="instagram"></span>Follow for the next drop<span class="visually-hidden"> (opens in a new tab)</span></a>
        <a class="btn btn--ghost" href="#past">Past nights</a>
      </div>
    </div>`;
  hydrateIcons(feature);
  initReveal(feature);
}

function renderFeature(e) {
  const onSale = e.tiers.filter((t) => t.state === 'on_sale');
  const early = e.tiers.find((t) => t.id === 'first-blood');
  const earlyOn = early && early.state === 'on_sale' && early.left != null;
  const earlyNote = earlyOn
    ? `<span class="sold-count" id="early-left"><i class="live-dot" aria-hidden="true"></i><strong>${early.left}</strong> early bird ticket${early.left === 1 ? '' : 's'} left at ${money(early.price)}</span>`
    : '';

  // The tiers someone can buy right now (the sold-out early bird is left out), and what opens next.
  const buyable = onSale.filter((t) => t.id !== 'first-blood');
  const next = e.tiers.find((t) => t.state === 'scheduled' && t.opensWhen);
  const limit = buyable.length && buyable.every((t) => t.quantity === buyable[0].quantity) ? buyable[0].quantity : null;
  const prices = buyable.length
    ? `<p class="price-line">${buyable.map((t) => `<span>${esc(t.name)} · ${esc(t.label)}<strong>${money(t.price)}</strong></span>`).join('')}</p>
       ${next ? `<p class="price-note">${limit ? `Only ${limit} of each. ` : ''}<b>Then it's ${money(next.price)}.</b></p>` : ''}`
    : '';

  feature.innerHTML = `
    <a class="feature-media feature-media--poster reveal" href="/events/${esc(e.slug)}" aria-label="${esc(e.name)} tickets">
      <img src="${esc(e.image)}" alt="${esc(e.imageAlt)}" width="${e.imageWidth}" height="${e.imageHeight}" loading="lazy" decoding="async">
    </a>
    <div class="reveal" data-delay="1">
      <h2 class="h2" id="next-title">${esc(e.name)}</h2>
      <p class="tagline">${esc(e.tagline)}</p>
      ${e.venueChanged ? `<p class="venue-changed" role="status"><span data-icon="pin"></span><span>${esc(e.venueChanged)}</span></p>` : ''}
      <ul class="facts">
        <li><span data-icon="calendar"></span><span><strong>${fmtDay(e.startsAt)}</strong> · ${fmtTime(e.startsAt)} till late</span></li>
        <li><span data-icon="pin"></span><span><strong>${esc(e.venue)}</strong>, ${esc(e.city)}</span></li>
        <li><span data-icon="trophy"></span><span><strong>${esc(e.prize)}</strong></span></li>
      </ul>
      ${prices}
      <p class="countdown-label">Doors open in</p>
      <div class="countdown" id="cd"></div>
      <div class="feature-cta">
        <a class="btn btn--primary" href="/events/${esc(e.slug)}">${e.soldOut ? 'Sold out' : 'Get tickets'} <span data-icon="arrow"></span></a>
        <span class="cta-note">Instant QR tickets. Apple Pay and Google Pay.</span>
      </div>
      ${earlyNote}
    </div>`;
  hydrateIcons(feature);
  initReveal(feature);
  countdown(document.getElementById('cd'), e.startsAt);

  // The closing section points at the same night.
  const closeSub = document.getElementById('close-sub');
  if (closeSub) closeSub.textContent = `${e.name} · ${fmtDay(e.startsAt)} · ${fmtTime(e.startsAt)} till late · ${e.venue}, ${e.city.replace(/, ON$/, '')}.`;
  document.querySelectorAll('#close-cta, #hero-cta').forEach((a) => { a.href = `/events/${e.slug}`; a.removeAttribute('target'); });
  document.getElementById('hero-cta').innerHTML = `${esc(e.name)} · Get tickets <span data-icon="arrow"></span>`;
  document.getElementById('close-cta').innerHTML = 'Get tickets <span data-icon="arrow"></span>';
  const closeTitle = document.getElementById('close-title');
  if (closeTitle) closeTitle.textContent = `See you on the ${new Date(e.startsAt).toLocaleString('en-CA', { timeZone: 'America/Toronto', day: 'numeric' })}.`;
  const navCta = document.querySelector('.nav-cta');
  if (navCta) { navCta.hidden = false; navCta.href = `/events/${e.slug}`; }
  hydrateIcons(document.getElementById('intro'));
  hydrateIcons(document.getElementById('close'));

  // Keep the early-bird count fresh while the page is open.
  setInterval(async () => {
    try {
      const fresh = await api(`/api/events/${encodeURIComponent(e.slug)}`);
      const fb = fresh.tiers.find((t) => t.id === 'first-blood');
      const el = document.getElementById('early-left');
      if (!el || !fb) return;
      if (fb.state !== 'on_sale' || !fb.left) el.remove();
      else el.querySelector('strong').textContent = fb.left;
    } catch { /* keep the last number */ }
  }, 60_000);
}
