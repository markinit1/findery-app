// Festive decorations for occasion pages and their share links.
// Used by both the app (index.html) and the public share page (share.html).
//
//   FinderyDecor.decorate(headerEl, theme, { snowHost })
//     headerEl  – the element that gets the garland/bunting along its bottom edge
//     theme     – 'classic' | 'christmas' | 'birthday'
//     snowHost  – optional element that gets falling snow (Christmas only)
//   FinderyDecor.clear(headerEl, snowHost)
//   FinderyDecor.suggestTheme(name) – guesses a theme from an occasion name
//
// Motion is gentle, skipped entirely for people with "reduce motion" turned
// on, and the snow can be switched off (remembered on this device).
(function () {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SNOW_KEY = 'findery-snow';
  const BULB_COLORS = ['#B23A2E', '#E8C158', '#2F6B45', '#E8C158', '#B23A2E', '#C9763A'];
  const BUNTING_COLORS = ['#8A3B2E', '#D4A32C', '#DCEAEE', '#6B4429', '#E8C158'];

  function reduceMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function snowWanted() {
    try { return localStorage.getItem(SNOW_KEY) !== 'off'; } catch (e) { return true; }
  }

  function setSnowWanted(on) {
    try { localStorage.setItem(SNOW_KEY, on ? 'on' : 'off'); } catch (e) { /* storage blocked */ }
  }

  function el(name, attrs) {
    const node = document.createElementNS(SVG_NS, name);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }

  // A drooping swag: scallops between hang points, `sag` px deep.
  function swagPath(width, swags, top, sag) {
    const step = width / swags;
    let d = `M0 ${top}`;
    for (let i = 0; i < swags; i++) {
      const x0 = i * step;
      d += ` Q${x0 + step / 2} ${top + sag * 2} ${x0 + step} ${top}`;
    }
    return d;
  }

  // Point on the quadratic swag curve at fraction t of a given swag.
  function swagPoint(width, swags, top, sag, swagIndex, t) {
    const step = width / swags;
    const x0 = swagIndex * step;
    const cx = x0 + step / 2, cy = top + sag * 2, x1 = x0 + step;
    const x = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cx + t * t * x1;
    const y = (1 - t) * (1 - t) * top + 2 * (1 - t) * t * cy + t * t * top;
    return { x, y };
  }

  // compactHeight: draw the same garland scaled down to that many pixels tall.
  function buildChristmas(width, compactHeight) {
    const height = 58;
    if (compactHeight) {
      const svgFull = buildChristmas(Math.round(width * height / compactHeight));
      svgFull.setAttribute('height', compactHeight);
      return svgFull;
    }
    const swags = Math.max(3, Math.round(width / 120));
    const top = 9, sag = 13;
    const svg = el('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', height, 'aria-hidden': 'true', class: 'decor-svg' });

    // Pine garland: a dark rope underneath, then hundreds of small needle
    // tufts in three greens scattered along the swag so it looks full.
    const d = swagPath(width, swags, top, sag);
    svg.appendChild(el('path', { d, fill: 'none', stroke: '#173B25', 'stroke-width': 13, 'stroke-linecap': 'round' }));
    const greens = ['#1F4A2F', '#2F6B45', '#3E8A58', '#275C3B'];
    // Seeded so the garland looks the same each time it's drawn.
    let seed = 7;
    const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const tufts = el('g', {});
    for (let s = 0; s < swags; s++) {
      for (let t = 0; t <= 1.0001; t += 0.035) {
        const p = swagPoint(width, swags, top, sag, s, t);
        for (let k = 0; k < 3; k++) {
          const x = p.x + (rand() - 0.5) * 6;
          const y = p.y + (rand() - 0.5) * 9;
          const angle = Math.round(rand() * 180);
          tufts.appendChild(el('ellipse', {
            cx: x.toFixed(1), cy: y.toFixed(1), rx: (4 + rand() * 3).toFixed(1), ry: 1.4,
            fill: greens[Math.floor(rand() * greens.length)],
            transform: `rotate(${angle} ${x.toFixed(1)} ${y.toFixed(1)})`
          }));
        }
      }
      // A few brass berries tucked into each swag.
      for (const t of [0.35, 0.65]) {
        const p = swagPoint(width, swags, top, sag, s, t);
        tufts.appendChild(el('circle', { cx: p.x.toFixed(1), cy: (p.y - 2).toFixed(1), r: 1.8, fill: '#D4A32C' }));
      }
    }
    svg.appendChild(tufts);

    // String lights hanging below the garland.
    let n = 0;
    for (let s = 0; s < swags; s++) {
      for (const t of [0.2, 0.5, 0.8]) {
        const p = swagPoint(width, swags, top, sag, s, t);
        const color = BULB_COLORS[n % BULB_COLORS.length];
        svg.appendChild(el('rect', { x: p.x - 2.5, y: p.y + 5, width: 5, height: 4, rx: 1, fill: '#B8860B' }));
        const bulb = el('ellipse', { cx: p.x, cy: p.y + 14, rx: 4, ry: 6, fill: color, class: 'decor-bulb' });
        bulb.style.animationDelay = `${(n * 0.37) % 2.4}s`;
        svg.appendChild(bulb);
        svg.appendChild(el('ellipse', { cx: p.x - 1.3, cy: p.y + 12, rx: 1, ry: 2, fill: '#FFFFFF', opacity: 0.35 }));
        n++;
      }
    }

    // Red velvet bows where the swags are hung.
    for (let i = 0; i <= swags; i++) {
      const x = (width / swags) * i;
      const bow = el('g', { transform: `translate(${x.toFixed(1)} ${top})` });
      bow.appendChild(el('path', { d: 'M-1 2 L-5 14 L-2 13 L0 15 Z', fill: '#8A2A22' }));
      bow.appendChild(el('path', { d: 'M1 2 L5 14 L2 13 L0 15 Z', fill: '#8A2A22' }));
      bow.appendChild(el('ellipse', { cx: -5.5, cy: -1, rx: 6, ry: 4, fill: '#B23A2E', transform: 'rotate(-18 -5.5 -1)' }));
      bow.appendChild(el('ellipse', { cx: 5.5, cy: -1, rx: 6, ry: 4, fill: '#B23A2E', transform: 'rotate(18 5.5 -1)' }));
      bow.appendChild(el('circle', { cx: 0, cy: 0, r: 2.8, fill: '#8A2A22' }));
      svg.appendChild(bow);
    }
    return svg;
  }

  function buildBirthday(width) {
    const height = 40;
    const swags = Math.max(2, Math.round(width / 150));
    const top = 4, sag = 8;
    const svg = el('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', height, 'aria-hidden': 'true', class: 'decor-svg' });
    svg.appendChild(el('path', { d: swagPath(width, swags, top, sag), fill: 'none', stroke: '#4A2E1C', 'stroke-width': 1.5 }));
    let n = 0;
    for (let s = 0; s < swags; s++) {
      for (const t of [0.12, 0.3, 0.5, 0.7, 0.88]) {
        const p = swagPoint(width, swags, top, sag, s, t);
        svg.appendChild(el('path', {
          d: `M${p.x - 8} ${p.y} L${p.x + 8} ${p.y} L${p.x} ${p.y + 17} Z`,
          fill: BUNTING_COLORS[n % BUNTING_COLORS.length], stroke: 'rgba(74,46,28,0.35)', 'stroke-width': 0.75
        }));
        n++;
      }
    }
    // A sprinkle of still confetti.
    for (let i = 0; i < Math.round(width / 25); i++) {
      const x = Math.random() * width, y = 20 + Math.random() * 18;
      svg.appendChild(el('rect', {
        x, y, width: 3, height: 6, rx: 1,
        fill: BUNTING_COLORS[i % BUNTING_COLORS.length],
        transform: `rotate(${Math.round(Math.random() * 90 - 45)} ${x} ${y})`, opacity: 0.8
      }));
    }
    return svg;
  }

  function addSnow(host, howMany) {
    if (!host || reduceMotion() || !snowWanted()) return;
    const layer = document.createElement('div');
    layer.className = 'decor-snow';
    layer.setAttribute('aria-hidden', 'true');
    const count = howMany || 22;
    for (let i = 0; i < count; i++) {
      const f = document.createElement('span');
      f.textContent = '❄︎';
      f.style.left = `${Math.random() * 100}%`;
      f.style.fontSize = `${8 + Math.random() * 9}px`;
      f.style.animationDuration = `${9 + Math.random() * 9}s`;
      f.style.animationDelay = `${-Math.random() * 16}s`;
      f.style.opacity = (0.55 + Math.random() * 0.4).toFixed(2);
      layer.appendChild(f);
    }
    host.appendChild(layer);
  }

  function clear(headerEl, snowHost) {
    if (headerEl) {
      headerEl.querySelectorAll('.decor-strip, .decor-snow-toggle').forEach(n => n.remove());
      headerEl.classList.remove('theme-christmas', 'theme-birthday', 'theme-christmas-compact');
      if (headerEl._decorResize) {
        window.removeEventListener('resize', headerEl._decorResize);
        headerEl._decorResize = null;
      }
    }
    if (snowHost) snowHost.querySelectorAll(':scope > .decor-snow').forEach(n => n.remove());
  }

  function decorate(headerEl, theme, opts) {
    const snowHost = opts && opts.snowHost;
    const compact = !!(opts && opts.compact);
    clear(headerEl, snowHost);
    if (!headerEl || (theme !== 'christmas' && theme !== 'birthday')) return;

    headerEl.classList.add(theme === 'christmas' ? (compact ? 'theme-christmas-compact' : 'theme-christmas') : 'theme-birthday');
    const strip = document.createElement('div');
    strip.className = 'decor-strip';
    headerEl.appendChild(strip);

    const draw = () => {
      const width = Math.max(240, Math.round(strip.clientWidth || headerEl.clientWidth || 360));
      strip.innerHTML = '';
      strip.appendChild(theme === 'christmas' ? buildChristmas(width, compact ? 30 : 0) : buildBirthday(width));
    };
    draw();
    let timer = null;
    headerEl._decorResize = () => { clearTimeout(timer); timer = setTimeout(draw, 150); };
    window.addEventListener('resize', headerEl._decorResize);

    if (theme === 'christmas' && snowHost) {
      addSnow(snowHost);
      if (!reduceMotion() && !(opts && opts.noSnowToggle)) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'decor-snow-toggle';
        const label = () => { toggle.textContent = snowWanted() ? 'Snow: on' : 'Snow: off'; };
        label();
        toggle.addEventListener('click', () => {
          setSnowWanted(!snowWanted());
          snowHost.querySelectorAll(':scope > .decor-snow').forEach(n => n.remove());
          addSnow(snowHost);
          label();
        });
        headerEl.appendChild(toggle);
      }
    }
  }

  function suggestTheme(name) {
    const s = String(name || '').toLowerCase();
    if (/christmas|xmas|x-mas|holiday|noel|advent/.test(s)) return 'christmas';
    if (/birthday|b-day|bday|turning \d+/.test(s)) return 'birthday';
    return 'classic';
  }

  window.FinderyDecor = { decorate, clear, suggestTheme, addSnow };
})();
