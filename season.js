// Christmas season look (Drop 9). Loaded on the app (index.html) and the share
// page (share.html), after theme-decor.js.
//
// The season runs from Thanksgiving Day (fourth Thursday of November) through
// January 2, worked out fresh each year. During it:
//   - the app header gets a slim garland with lights, gentle snow, holly on the
//     Findery arch and red-and-gold accents;
//   - the share page gets the full garland (unless the list has its own theme);
//   - the first time the app opens each day, a short festive welcome shows.
// "Holiday look" (People screen) turns it all off on this device.
//
// Preview outside the season: add ?season=on to the address (?season=off to stop).
//
//   FinderySeason.inSeason(date?)   FinderySeason.enabled()   FinderySeason.setEnabled(bool)
//   FinderySeason.apply()           FinderySeason.greeting(date?)
window.FinderySeason = (function () {
  const LOOK_KEY = 'findery-holiday-look';
  const WELCOME_KEY = 'findery-welcome-day';
  const PREVIEW_KEY = 'findery-season-preview';

  function store(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (e) { /* storage blocked */ }
  }
  function read(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  // ?season=on / ?season=off for previewing; remembered on this device.
  (function capturePreview() {
    const params = new URLSearchParams(window.location.search);
    const v = params.get('season');
    if (v === 'on') store(PREVIEW_KEY, 'on');
    if (v === 'off') store(PREVIEW_KEY, null);
    if (v) {
      params.delete('season');
      const rest = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
    }
  })();

  function thanksgiving(year) {
    const nov1 = new Date(year, 10, 1);
    const firstThu = 1 + ((4 - nov1.getDay() + 7) % 7);
    return new Date(year, 10, firstThu + 21);
  }

  function inSeason(date) {
    const d = date || new Date();
    if (!date && read(PREVIEW_KEY) === 'on') return true;
    const m = d.getMonth(); const day = d.getDate();
    if (m === 0 && day <= 2) return true;
    if (m === 11) return true;
    if (m === 10) {
      const t = thanksgiving(d.getFullYear());
      return day >= t.getDate();
    }
    return false;
  }

  function enabled() {
    return read(LOOK_KEY) !== 'off';
  }

  function active() {
    return inSeason() && enabled();
  }

  function greeting(date) {
    const d = date || new Date();
    const m = d.getMonth(); const day = d.getDate();
    if (m === 10 && day === thanksgiving(d.getFullYear()).getDate()) {
      return { title: 'Happy Thanksgiving', sub: 'The Christmas season starts today.' };
    }
    if (m === 0) return { title: 'Happy New Year', sub: 'Thanks for a wonderful Christmas season.' };
    if (m === 11 && day === 24) return { title: 'Merry Christmas Eve', sub: 'Christmas is tomorrow!' };
    if (m === 11 && day === 25) return { title: 'Merry Christmas!', sub: 'Peace on earth, good will toward all.' };
    if (m === 11 && day > 25) return { title: 'Happy Holidays', sub: 'Hope Christmas was a joy.' };
    const xmas = new Date(d.getFullYear(), 11, 25);
    const today = new Date(d.getFullYear(), m, day);
    const days = Math.round((xmas - today) / 86400000);
    return { title: 'Merry Christmas', sub: `${days} days until Christmas` };
  }

  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  function reduceMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // Holly sprig on the arch logo(s).
  const HOLLY = `
    <g class="season-holly" aria-hidden="true">
      <path d="M50 14 C40 4 30 8 27 16 C33 15 36 19 35 24 C41 20 46 20 50 14 Z" fill="#2F6B45" stroke="#1F4A2F" stroke-width="1.2"/>
      <path d="M50 14 C60 4 70 8 73 16 C67 15 64 19 65 24 C59 20 54 20 50 14 Z" fill="#3E8A58" stroke="#1F4A2F" stroke-width="1.2"/>
      <circle cx="45" cy="16" r="4.2" fill="#B23A2E"/>
      <circle cx="55" cy="16" r="4.2" fill="#B23A2E"/>
      <circle cx="50" cy="11" r="4.2" fill="#C8473A"/>
      <circle cx="49" cy="9.6" r="1.2" fill="#FFFFFF" opacity="0.5"/>
    </g>`;

  function addHolly(root) {
    (root || document).querySelectorAll('svg.brand-mark').forEach(svg => {
      if (svg.querySelector('.season-holly')) return;
      svg.insertAdjacentHTML('beforeend', HOLLY);
    });
  }
  function removeHolly() {
    document.querySelectorAll('.season-holly').forEach(n => n.remove());
  }

  function appHeader() { return document.querySelector('.app-header'); }

  function applyApp() {
    const header = appHeader();
    if (!header || !window.FinderyDecor) return;
    if (active()) {
      document.body.classList.add('season-christmas');
      addHolly();
      window.FinderyDecor.decorate(header, 'christmas', { snowHost: header, compact: true, noSnowToggle: true });
    } else {
      document.body.classList.remove('season-christmas');
      removeHolly();
      window.FinderyDecor.clear(header, header);
      header.classList.remove('theme-christmas-compact');
    }
  }

  // Share page: only when the list has no theme of its own.
  function applyShare() {
    const header = document.getElementById('share-page-header');
    const page = document.querySelector('.share-page');
    if (!header || !window.FinderyDecor) return;
    const ownTheme = header.classList.contains('theme-christmas') || header.classList.contains('theme-birthday');
    if (active()) {
      document.body.classList.add('season-christmas');
      addHolly();
      if (!ownTheme) {
        if (page) page.classList.add('has-snow');
        window.FinderyDecor.decorate(header, 'christmas', { snowHost: page });
        header.dataset.seasonDecor = '1';
      }
    } else if (header.dataset.seasonDecor) {
      document.body.classList.remove('season-christmas');
      removeHolly();
      window.FinderyDecor.clear(header, page);
      delete header.dataset.seasonDecor;
    }
  }

  let lastState = null;
  function apply(force) {
    const now = active();
    if (!force && now === lastState) return;
    lastState = now;
    if (appHeader()) applyApp();
    else applyShare();
  }

  function setEnabled(on) {
    store(LOOK_KEY, on ? 'on' : 'off');
    apply(true);
  }

  // ---------- Daily welcome (app only) ----------
  function showWelcome() {
    if (!active() || read(WELCOME_KEY) === todayKey()) return;
    store(WELCOME_KEY, todayKey());
    const g = greeting();
    const wrap = document.createElement('div');
    wrap.className = 'season-welcome';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', g.title);
    wrap.innerHTML = `
      <div class="season-welcome-inner">
        <svg viewBox="0 0 100 100" class="brand-mark season-welcome-mark" aria-hidden="true">
          <path d="M20 88 L20 42 A30 30 0 0 1 80 42 L80 88 Z" fill="#6B4429" stroke="#4A2E1C" stroke-width="2"/>
          <path d="M27 82 L27 44 A23 23 0 0 1 73 44 L73 82 Z" fill="#DCEAEE" fill-opacity="0.9"/>
          <circle cx="50" cy="60" r="8" fill="#D4A32C"/>
          ${HOLLY}
        </svg>
        <p class="season-welcome-title">${g.title}</p>
        <p class="season-welcome-sub">${g.sub}</p>
        <p class="season-welcome-tap">Tap to continue</p>
      </div>`;
    document.body.appendChild(wrap);
    if (!reduceMotion() && window.FinderyDecor && window.FinderyDecor.addSnow) window.FinderyDecor.addSnow(wrap, 30);
    requestAnimationFrame(() => wrap.classList.add('show'));
    let gone = false;
    const dismiss = () => {
      if (gone) return;
      gone = true;
      wrap.classList.remove('show');
      setTimeout(() => wrap.remove(), 500);
    };
    wrap.addEventListener('click', dismiss);
    setTimeout(dismiss, 3200);
  }

  function watchAppShell() {
    const shell = document.getElementById('app-shell');
    if (!shell) return;
    const check = () => {
      if (!shell.classList.contains('hidden')) {
        showWelcome();
        obs.disconnect();
      }
    };
    const obs = new MutationObserver(check);
    obs.observe(shell, { attributes: true, attributeFilter: ['class'] });
    check();
  }

  function init() {
    apply(true);
    watchAppShell();
    // Re-check hourly so the season starts or ends without a reload.
    setInterval(() => apply(false), 60 * 60 * 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  return { inSeason, enabled, setEnabled, apply, greeting, thanksgiving, active };
})();
