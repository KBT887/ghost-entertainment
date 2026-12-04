// Ghost Staff app: the motion and sheets for the Liquid Glass redesign (Nov 12).
// Works alongside the page scripts (door.js etc.) without changing them: it watches the numbers they write
// and animates them, opens the bottom sheets, and slides the tab bar's bubble from the last tab to this one.
(function () {
  document.body.classList.add('staff');
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // the entrance plays once per session per screen; staff open these screens all night (frequency of use)
  try {
    var seenKey = 'ge-seen:' + location.pathname;
    if (sessionStorage.getItem(seenKey)) document.documentElement.classList.add('seen');
    else sessionStorage.setItem(seenKey, '1');
  } catch (e) { /* storage blocked: just animate */ }

  // ---- bottom sheets: any [data-sheet="id"] opens <dialog id>; Done, the backdrop or a swipe down closes it
  function close(d) {
    if (!d.open) return;
    if (reduce) return d.close();
    d.classList.add('is-closing');
    setTimeout(function () { d.classList.remove('is-closing'); d.close(); }, 210);
  }
  document.addEventListener('click', function (e) {
    var open = e.target.closest('[data-sheet]');
    if (open) { var d = document.getElementById(open.dataset.sheet); if (d && !d.open) d.showModal(); return; }
    if (e.target.closest('[data-close]')) return close(e.target.closest('dialog'));
    if (e.target.matches('dialog.sheet')) close(e.target);   // a tap on the dimmed area outside the sheet
  });
  document.querySelectorAll('dialog.sheet').forEach(function (d) {
    d.addEventListener('cancel', function (e) { e.preventDefault(); close(d); });
    var y0 = null;   // swipe down on the grab bar or title to dismiss
    d.addEventListener('touchstart', function (e) { if (e.target.closest('.sheet-grab, .sheet-head')) y0 = e.touches[0].clientY; }, { passive: true });
    d.addEventListener('touchmove', function (e) { if (y0 !== null) d.style.transform = 'translateY(' + Math.max(0, e.touches[0].clientY - y0) + 'px)'; }, { passive: true });
    d.addEventListener('touchend', function (e) {
      if (y0 === null) return;
      var dy = e.changedTouches[0].clientY - y0; y0 = null; d.style.transform = '';
      if (dy > 90) close(d);
    });
  });

  // a scan result (ADMIT / STOP...) must show above everything: close any open sheet when it appears
  var result = document.getElementById('result');
  if (result) new MutationObserver(function () {
    if (!result.hidden) document.querySelectorAll('dialog.sheet[open]').forEach(function (d) { d.close(); });
  }).observe(result, { attributes: true, attributeFilter: ['hidden'] });

  // ---- Door: bump the count and float "+1"/"−1" when it changes; fill the ring from sold / limit
  var num = document.getElementById('k-inside');
  if (num) {
    var last = parseInt(num.textContent, 10) || 0, first = true;
    new MutationObserver(function () {
      var now = parseInt(num.textContent, 10) || 0;
      if (first) { first = false; last = now; return; }   // the first load isn't a change
      if (now === last) return;
      var diff = now - last; last = now;
      if (reduce) return;
      num.classList.remove('is-bump'); void num.offsetWidth; num.classList.add('is-bump');
      var pop = document.createElement('span');
      pop.className = 'dk-pop' + (diff < 0 ? ' is-minus' : '');
      pop.textContent = (diff > 0 ? '+' : '−') + Math.abs(diff);
      num.parentElement.appendChild(pop);
      setTimeout(function () { pop.remove(); }, 950);
    }).observe(num, { childList: true, characterData: true, subtree: true });
  }
  var ring = document.getElementById('dk-ring'), sold = document.getElementById('k-sold'), cap = document.getElementById('k-cap');
  if (ring && sold && cap) {
    var drawn = false;
    var fill = function () {
      var s = parseInt(sold.textContent, 10) || 0, c = parseInt(cap.textContent, 10) || 0;
      var f = c ? Math.min(1, s / c) : 0;
      ring.style.strokeDashoffset = String(314.16 * (1 - f));
      // the first real numbers are drawn instantly; only later changes animate
      if (c && !drawn) { drawn = true; requestAnimationFrame(function () { requestAnimationFrame(function () { ring.closest('.dk-ring').classList.add('is-live'); }); }); }
    };
    new MutationObserver(fill).observe(sold, { childList: true, characterData: true, subtree: true });
    new MutationObserver(fill).observe(cap, { childList: true, characterData: true, subtree: true });
    fill();
  }

  // ---- tab bar: a glass bubble that slides from the last tab to this one
  function bubble() {
    var bar = document.querySelector('.app-tabs');
    if (!bar || bar.querySelector('.tab-bubble')) return !!bar;
    var links = [].slice.call(bar.querySelectorAll('a'));
    var here = links.findIndex(function (a) { return a.getAttribute('aria-current') === 'page'; });
    if (here < 0) return true;
    var b = document.createElement('i'); b.className = 'tab-bubble no-anim'; b.setAttribute('aria-hidden', 'true');
    var from = here; try { from = parseInt(sessionStorage.getItem('ge-tab'), 10); if (isNaN(from)) from = here; } catch (e) { /* ignore */ }
    b.style.setProperty('--to', from);
    bar.prepend(b);
    requestAnimationFrame(function () { requestAnimationFrame(function () { b.classList.remove('no-anim'); b.style.setProperty('--to', here); }); });
    try { sessionStorage.setItem('ge-tab', here); } catch (e) { /* ignore */ }
    links.forEach(function (a, i) { a.addEventListener('click', function () { b.style.setProperty('--to', i); try { sessionStorage.setItem('ge-tab', here); } catch (e) {} }); });
    return true;
  }
  if (!bubble()) { var tries = 0, t = setInterval(function () { if (bubble() || ++tries > 20) clearInterval(t); }, 100); }

  // ================= every staff page: same entrance, folding cards, rolling numbers =================
  var page = (location.pathname.replace(/\/$/, '').split('/').pop() || 'door').replace(/\.html$/, '');
  document.body.classList.add('page-' + page);
  var app = document.getElementById('app');

  // entrance: each block of the screen rises in, one after another (first visit per session only, see .seen)
  if (app && page !== 'door') {
    [].slice.call(app.children).forEach(function (el, i) {
      if (el.tagName === 'SCRIPT') return;
      el.classList.add('enter');
      el.style.animationDelay = Math.min(i * 35, 175) + 'ms';
    });
  }

  // folding cards: the title becomes a button; the rest slides open and shut (grid rows, so heights animate smoothly)
  function foldable(panel, open, label) {
    var h = panel.querySelector(':scope > h2');
    if (!h || panel.querySelector(':scope > .fold-head')) return;
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'fold-head'; btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    var chev = document.createElement('span'); chev.className = 'fold-chev'; chev.setAttribute('aria-hidden', 'true');
    panel.insertBefore(btn, h); btn.appendChild(h); btn.appendChild(chev);
    var body = document.createElement('div'); body.className = 'fold-body';
    var inner = document.createElement('div'); inner.className = 'fold-inner';
    body.appendChild(inner);
    while (btn.nextSibling) inner.appendChild(btn.nextSibling);
    panel.appendChild(body);
    if (!open) { panel.classList.add('is-folded'); inner.inert = true; }
    btn.addEventListener('click', function () { set(panel, panel.classList.contains('is-folded')); });
    if (label) btn.setAttribute('aria-label', label);
  }
  function set(panel, open) {
    panel.classList.toggle('is-folded', !open);
    var b = panel.querySelector(':scope > .fold-head'), inner = panel.querySelector('.fold-inner');
    if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (inner) inner.inert = !open;
  }
  if (app && page === 'revenue') {
    // the big numbers stay out; Profit opens; every other section folds
    app.querySelectorAll('.panel').forEach(function (p) {
      if (p.classList.contains('rev-hero') || p.closest('#cap-slot')) return;
      foldable(p, p.id === 'ins-profit');
    });
  }
  if (app && page === 'admin') {
    var form = document.getElementById('promo-form');
    if (form) {
      foldable(form, false);
      // tapping Edit on a code fills the form: open it and bring it into view
      var title = document.getElementById('form-title');
      if (title) new MutationObserver(function () {
        if (/edit/i.test(title.textContent)) { set(form, true); form.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); }
      }).observe(title, { childList: true, characterData: true, subtree: true });
    }
  }
  if (app && page === 'access') {
    var panels = app.querySelectorAll('.panel');
    if (panels[1]) foldable(panels[1], false);
  }

  // rolling numbers: the big money figures count up from 0 the first time they arrive
  function roll(el) {
    if (!el || reduce) return;
    var seenOnce = false, busy = false;
    new MutationObserver(function () {
      if (busy || seenOnce) return;
      var txt = el.textContent, m = txt.match(/-?[\d,]+(\.\d+)?/);
      if (!m) return;
      var target = parseFloat(m[0].replace(/,/g, ''));
      if (!target) return;
      seenOnce = true; busy = true;
      var dec = (m[1] || '').length - 1, pre = txt.slice(0, m.index), post = txt.slice(m.index + m[0].length), t0 = performance.now(), D = 900;
      var mine = null;
      (function step(now) {
        if (mine !== null && el.textContent !== mine) { busy = false; return; }   // the page wrote a newer number: it wins
        var k = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - k, 3);
        var v = target * e;
        mine = k < 1 ? pre + v.toLocaleString('en-CA', { minimumFractionDigits: Math.max(0, dec), maximumFractionDigits: Math.max(0, dec) }) + post : txt;
        el.textContent = mine;
        if (k < 1) requestAnimationFrame(step); else busy = false;
      })(t0);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  }
  ['r-total', 'p-profit', 'r-tickets', 'r-in'].forEach(function (id) { roll(document.getElementById(id)); });
  // the top bar turns to frosted glass once the page scrolls (iOS large-title behaviour)
  var onScroll = function () { document.body.classList.toggle('is-scrolled', window.scrollY > 6); };
  addEventListener('scroll', onScroll, { passive: true }); onScroll();
})();
