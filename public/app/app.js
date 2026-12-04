// Ghost Staff app. Loaded first on /door, /revenue and /admin.
// Installed to the home screen it opens full screen; this script then:
//  - keeps the staff member signed in until they tap Lock (the pages keep a sign-in token, never the password, in sessionStorage,
//    which an app loses every time it is closed, so it is mirrored to this phone's storage, in the app only);
//  - adds a bottom tab bar (Door · Revenue · Promos · Admin) within thumb reach; Lock stays at the top;
//    staff on the door password only get the Door page (no bottom bar);
//  - registers the service worker that makes the staff pages open instantly and survive a weak signal.
// In a normal browser tab nothing changes except the service worker.
(function () {
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var root = document.documentElement;
  if (standalone) root.classList.add('is-app');
  try { if (localStorage.getItem('ge-role') === 'door') root.classList.add('role-door'); } catch (e) { /* ignore */ }

  if (standalone) {
    try {
      var KEY = 'ge-door', KEEP = 'ge-door-keep';
      var saved = localStorage.getItem(KEEP);
      if (saved && !sessionStorage.getItem(KEY)) sessionStorage.setItem(KEY, saved);
      var set = Storage.prototype.setItem, rm = Storage.prototype.removeItem;
      Storage.prototype.setItem = function (k, v) {
        set.call(this, k, v);
        if (this === sessionStorage && k === KEY) set.call(localStorage, KEEP, v);
      };
      Storage.prototype.removeItem = function (k) {
        rm.call(this, k);
        if (this === sessionStorage && k === KEY) rm.call(localStorage, KEEP);   // Lock or a refused password signs the app out
      };
    } catch (e) { /* storage blocked: the app just asks for the password each time */ }
  }

  function tabs() {
    if (!standalone || document.querySelector('.app-tabs')) return;
    var here = location.pathname.replace(/\/$/, '') || '/door';
    var items = [
      ['/door', 'Door', '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10"/>'],
      ['/revenue', 'Revenue', '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'],
      ['/admin', 'Promos', '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>'],
      ['/access', 'Admin', '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'],
    ];
    var nav = document.createElement('nav');
    nav.className = 'app-tabs';
    nav.setAttribute('aria-label', 'Staff app');
    nav.innerHTML = items.map(function (t) {
      return '<a href="' + t[0] + '"' + (here === t[0] ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + t[2] + '</svg><span>' + t[1] + '</span></a>';
    }).join('');
    document.body.appendChild(nav);
    // Lock lives at the top of the app (the header's own Lock button); signing out also forgets the role
    var lock = document.getElementById('lock');
    if (lock) lock.addEventListener('click', function () {
      try { localStorage.removeItem('ge-door-keep'); localStorage.removeItem('ge-role'); } catch (e) { /* ignore */ }
    }, true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tabs); else tabs();

  // ---- launch splash: only when the app is opened fresh,
  // never between tabs. Starts on the exact frame of the iPhone launch image (/app/launch-*.png: black, dim logo),
  // so there is no flash. 0-1.6 s the chrome logo lights up and rises; two shines cross it (1.2 s, 3.6 s);
  // STAFF settles in; a glass bar fills while the Ghost glow slowly circles; at ~5.7 s it all lifts away (0.6 s)
  // and the screen rises in behind it. A tap skips it. Transform and opacity only, so it stays smooth on iPhones.
  // ?splash=1 forces it (for testing).
  var forceSplash = /[?&]splash=1/.test(location.search);
  var splashing = false;
  try {
    if (forceSplash || (standalone && !sessionStorage.getItem('ge-splash'))) {
      splashing = true; root.classList.add('splashing'); sessionStorage.setItem('ge-splash', '1');
    }
  } catch (e) { /* storage blocked: no splash */ }
  if (splashing) {
    var E = 'cubic-bezier(.23,1,.32,1)', S = 'cubic-bezier(.45,0,.2,1)';
    var css = document.createElement('style');
    css.textContent =
      'html.splashing{background:#050506}html.splashing body{visibility:hidden}html.splashing .enter{animation-play-state:paused}' +
      '.gs-splash{position:fixed;inset:0;z-index:2147483000;display:grid;place-content:center;justify-items:center;background:#050506;overflow:hidden;cursor:pointer;' +
        'transition:opacity 600ms ' + E + '}' +
      /* the glow: two soft light pools (pre-softened gradients, no live blur) that bloom, then slowly circle */
      '.gs-orbit{position:absolute;left:50%;top:46%;width:0;height:0;animation:gs-spin 14s linear infinite}' +
      '.gs-glow{position:absolute;width:120vmax;height:120vmax;margin:-60vmax 0 0 -60vmax;border-radius:50%;opacity:0;will-change:transform,opacity;' +
        'transform:translate(var(--x),var(--y)) scale(.55);animation:gs-bloom 2.4s ' + E + ' var(--d) forwards}' +
      '.gs-glow--a{--x:-34vmax;--y:-30vmax;--d:150ms;background:radial-gradient(circle,rgba(255,122,26,.62) 0%,rgba(255,122,26,.22) 30%,rgba(255,122,26,0) 60%)}' +
      '.gs-glow--b{--x:34vmax;--y:32vmax;--d:450ms;background:radial-gradient(circle,rgba(139,77,255,.6) 0%,rgba(139,77,255,.2) 30%,rgba(139,77,255,0) 60%)}' +
      '@keyframes gs-bloom{to{opacity:1;transform:translate(var(--x),var(--y)) scale(1)}}' +
      '@keyframes gs-spin{to{transform:rotate(360deg)}}' +
      /* the logo */
      '.gs-mark{position:relative;width:min(72vw,340px);margin-top:-6vh;opacity:.35;will-change:transform,opacity;animation:gs-light 1.6s ' + E + ' 200ms forwards}' +
      '.gs-mark img{display:block;width:100%;height:auto}' +
      '@keyframes gs-light{0%{opacity:.35;transform:translateY(8px) scale(.98)}100%{opacity:1;transform:translateY(0) scale(1.02)}}' +
      '.gs-shine{position:absolute;inset:0;mix-blend-mode:screen;-webkit-mask:url(/app/splash-logo.webp) center/100% 100% no-repeat;mask:url(/app/splash-logo.webp) center/100% 100% no-repeat;overflow:hidden}' +
      '.gs-shine::before{content:"";position:absolute;top:-20%;bottom:-20%;left:0;width:45%;transform:translateX(-120%) skewX(-18deg);' +
        'background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.95),rgba(255,255,255,0));' +
        'animation:gs-sweep 1.1s ' + S + ' 1.2s forwards,gs-sweep2 1.1s ' + S + ' 3.6s forwards}' +
      '@keyframes gs-sweep{from{transform:translateX(-120%) skewX(-18deg)}to{transform:translateX(260%) skewX(-18deg)}}' +
      '@keyframes gs-sweep2{from{transform:translateX(-120%) skewX(-18deg)}to{transform:translateX(260%) skewX(-18deg)}}' +
      '.gs-word{margin:24px 0 0;font:700 13px/1 "Instrument Sans",system-ui,-apple-system,sans-serif;letter-spacing:.7em;text-indent:.7em;color:rgba(245,245,246,.88);' +
        'opacity:0;transform:translateY(6px);animation:gs-word 900ms ' + E + ' 1.8s forwards}' +
      '@keyframes gs-word{to{opacity:1;transform:none}}' +
      /* the glass loading bar */
      '.gs-bar{position:relative;width:min(46vw,200px);height:6px;margin-top:44px;border-radius:99px;overflow:hidden;opacity:0;' +
        'background:rgba(255,255,255,.1);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),0 0 0 1px rgba(255,255,255,.08);animation:gs-word 700ms ' + E + ' 2.3s forwards}' +
      '.gs-bar i{position:absolute;inset:0;border-radius:inherit;transform-origin:left;transform:scaleX(0);' +
        'background:linear-gradient(90deg,#ff7a1a,#ffb070 60%,#fff);box-shadow:0 0 12px rgba(255,122,26,.8);animation:gs-fill 3.1s ' + S + ' 2.4s forwards}' +
      '@keyframes gs-fill{to{transform:scaleX(1)}}' +
      /* leaving: the whole scene lifts and opens onto the app */
      '.gs-splash.is-out{opacity:0}' +
      '.gs-splash.is-out .gs-mark{transition:transform 600ms ' + E + ',opacity 500ms;transform:translateY(-14px) scale(1.12);opacity:0}' +
      '.gs-splash.is-out .gs-word,.gs-splash.is-out .gs-bar{transition:opacity 300ms;opacity:0}' +
      '@media (prefers-reduced-motion:reduce){.gs-orbit,.gs-glow,.gs-mark,.gs-shine::before,.gs-word,.gs-bar,.gs-bar i{animation:none}' +
        '.gs-glow{opacity:.8;transform:translate(var(--x),var(--y))}.gs-mark,.gs-word,.gs-bar{opacity:1}.gs-mark{transform:none}.gs-bar i{transform:scaleX(1)}' +
        '.gs-splash.is-out .gs-mark{transform:none}}';
    document.head.appendChild(css);
    var startSplash = function () {
      var s = document.createElement('div');
      s.className = 'gs-splash'; s.setAttribute('aria-hidden', 'true');
      s.innerHTML = '<div class="gs-orbit"><i class="gs-glow gs-glow--a"></i><i class="gs-glow gs-glow--b"></i></div>' +
        '<div class="gs-mark"><img src="/app/splash-logo.webp" alt=""><span class="gs-shine"></span></div>' +
        '<p class="gs-word">STAFF</p><div class="gs-bar"><i></i></div>';
      root.appendChild(s);
      var done = false;
      var finish = function () {
        if (done) return; done = true;
        root.classList.remove('splashing');   // the page shows and its entrance plays as the splash lifts away
        s.classList.add('is-out');
        setTimeout(function () { s.remove(); css.remove(); }, 650);
      };
      s.addEventListener('click', finish);
      var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
      setTimeout(finish, reduce ? 2500 : 5700);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startSplash); else startSplash();
  }

  if ('serviceWorker' in navigator) {
    addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
  }
})();
