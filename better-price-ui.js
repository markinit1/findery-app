// "Find a better price" sheet (Drop 8). Used by the app (your own items) and
// by the share page (items on a list you're viewing, signed in only).
//
// window.FinderyBetterPrice.open({
//   itemId, shareId?, itemName, itemUrl?,
//   getToken: async () => Firebase ID token,
//   onTrack?:       async (result) => {}   // "Track this one instead" (own items)
//   onUpdatePrice?: async (result) => {}   // "Update price" for the same store (own items)
//   allowKeySetup?: true                   // show "Use your own Claude key"
// })
window.FinderyBetterPrice = (function () {
  const API = '/.netlify/functions/better-price';
  let opts = null;
  let status = null;
  let overlay = null;
  let sheet = null;
  let busy = false;

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function money(n) {
    return typeof n === 'number' ? '$' + n.toFixed(2) : '';
  }

  function timeAgo(ms) {
    if (!ms) return '';
    const mins = Math.round((Date.now() - ms) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs} hr${hrs === 1 ? '' : 's'} ago`;
    const days = Math.round(hrs / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }

  function host(u) {
    try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; }
  }

  function sameSite(a, b) {
    const ha = host(a); const hb = host(b);
    if (!ha || !hb) return false;
    const amazon = (h) => h === 'a.co' || h.endsWith('amazon.com');
    if (amazon(ha) && amazon(hb)) return true;
    return ha === hb || ha.endsWith('.' + hb) || hb.endsWith('.' + ha);
  }

  async function call(action, extra) {
    const token = await opts.getToken();
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, itemId: opts.itemId, shareId: opts.shareId || undefined, ...extra })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'request_failed');
      err.reason = data.error;
      err.data = data;
      throw err;
    }
    return data;
  }

  function errorText(err) {
    switch (err && err.reason) {
      case 'daily_limit': return `You've used your ${status ? status.dailyLimit : 5} free searches for today. They reset tomorrow${opts.allowKeySetup ? ', or add your own Claude key below' : ''}.`;
      case 'no_key': return opts.allowKeySetup ? 'Add a Claude key below to search.' : 'Price search isn’t set up yet.';
      case 'bad_key': return 'Your Claude key didn’t work. Check it, or remove it to use the free searches.';
      case 'no_credit': return 'Your Claude account is out of credit. Add credit at console.anthropic.com, or remove your key to use the free searches.';
      case 'shared_key_problem': return 'Price search is having trouble right now. Try again later.';
      case 'timeout': return 'The search took too long. Try again; it’s usually quicker the second time.';
      case 'claude_busy': return 'Claude is busy right now. Try again in a minute.';
      case 'no_name': return 'Give this item a name first, so there’s something to search for.';
      case 'sign_in_required': return 'Sign in to search for prices.';
      default: return 'Something went wrong. Check your connection and try again.';
    }
  }

  function ensureDom() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'bp-overlay hidden';
    overlay.innerHTML = '<div class="bp-sheet" role="dialog" aria-modal="true" aria-label="Find a better price"></div>';
    document.body.appendChild(overlay);
    sheet = overlay.querySelector('.bp-sheet');
    overlay.addEventListener('click', (e) => { if (e.target === overlay && !busy) close(); });
  }

  function close() {
    overlay.classList.add('hidden');
    document.body.classList.remove('bp-open');
  }

  function quotaLine() {
    if (!status) return '';
    if (status.hasOwnKey) return 'Using your own Claude key.';
    if (!status.sharedAvailable) return '';
    const left = Math.max(0, status.dailyLimit - status.usedToday);
    return `${left} of ${status.dailyLimit} free searches left today.`;
  }

  function keyHtml() {
    if (!opts.allowKeySetup || !status) return '';
    if (status.hasOwnKey) return '<button type="button" class="link-btn bp-key-link" data-act="remove-key">Remove my Claude key</button>';
    return `<button type="button" class="link-btn bp-key-link" data-act="key">Use your own Claude key</button>
      <div class="bp-key-form hidden">
        <p class="bp-small">Searches with your own key have no daily limit and are billed to your Claude account (usually a few cents each). Get a key at console.anthropic.com.</p>
        <input type="password" class="field-input" placeholder="sk-ant-…" autocomplete="off" spellcheck="false">
        <button type="button" class="btn-primary btn-small" data-act="save-key">Save key</button>
      </div>`;
  }

  function frame(inner) {
    sheet.innerHTML = `
      <div class="bp-head">
        <h3>Find a better price</h3>
        <button type="button" class="bp-close" data-act="close" aria-label="Close">✕</button>
      </div>
      <p class="bp-item">${esc(opts.itemName)}</p>
      <div class="bp-body">${inner}</div>
      <div class="bp-foot">
        <p class="bp-small bp-quota">${esc(quotaLine())}</p>
        ${keyHtml()}
      </div>`;
    sheet.querySelector('[data-act="close"]').addEventListener('click', () => { if (!busy) close(); });
    wireKey();
  }

  function wireKey() {
    const keyBtn = sheet.querySelector('[data-act="key"]');
    if (keyBtn) keyBtn.addEventListener('click', () => {
      sheet.querySelector('.bp-key-form').classList.toggle('hidden');
      const input = sheet.querySelector('.bp-key-form input');
      if (input) input.focus();
    });
    const save = sheet.querySelector('[data-act="save-key"]');
    if (save) save.addEventListener('click', async () => {
      const input = sheet.querySelector('.bp-key-form input');
      save.disabled = true;
      try {
        await call('saveKey', { apiKey: input.value });
        status.hasOwnKey = true;
        sheet.querySelector('.bp-quota').textContent = quotaLine();
        sheet.querySelector('.bp-key-form').outerHTML = '';
        keyBtn.outerHTML = '<button type="button" class="link-btn bp-key-link" data-act="remove-key">Remove my Claude key</button>';
        wireKey();
      } catch (err) {
        save.disabled = false;
        input.classList.add('bp-input-bad');
        input.value = '';
        input.placeholder = err.reason === 'bad_key_format' ? 'That doesn’t look like a Claude key (sk-ant-…)' : 'Couldn’t save. Try again.';
      }
    });
    const remove = sheet.querySelector('[data-act="remove-key"]');
    if (remove) remove.addEventListener('click', async () => {
      if (!confirm('Remove your Claude key? You’ll go back to the free daily searches.')) return;
      try {
        await call('removeKey');
        status.hasOwnKey = false;
        const q = sheet.querySelector('.bp-quota');
        q.textContent = quotaLine();
        remove.outerHTML = keyHtml();
        wireKey();
      } catch (err) { /* leave it */ }
    });
  }

  function renderIntro(message) {
    const canSearch = status && (status.hasOwnKey || status.sharedAvailable);
    if (!message && status && !canSearch) {
      message = opts.allowKeySetup
        ? 'Free searches aren\u2019t turned on right now. Add your own Claude key below to search.'
        : 'Price search isn\u2019t available right now. Try again later.';
    }
    frame(`
      ${message ? `<p class="bp-error">${esc(message)}</p>` : ''}
      <p class="bp-text">Claude searches the web for this item at other stores and lists the prices it finds, cheapest first. Findery then checks each link to confirm the price.</p>
      ${canSearch ? '<button type="button" class="btn-primary bp-go" data-act="search">\u{1F50D} Search prices</button>' : ''}`);
    const go = sheet.querySelector('[data-act="search"]');
    if (go) go.addEventListener('click', runSearch);
  }

  function renderWorking(text) {
    frame(`<div class="bp-working"><span class="bp-spinner" aria-hidden="true"></span><p>${esc(text)}</p></div>`);
  }

  // When nothing turns up, say what the search actually did, so a screenshot
  // tells us whether Claude found nothing or Findery threw results away.
  function diagLine(search) {
    const d = search.diag;
    const others = (search.results || []).filter(r => !r.original).length;
    if (!d || others) return '';
    const parts = [`${d.searches || 0} web search${d.searches === 1 ? '' : 'es'}`, `${d.pagesFound || 0} pages found`];
    if (d.parsed === false) parts.push('no store list came back' + (d.stopReason ? ` (${d.stopReason})` : ''));
    else parts.push(`${d.listed || 0} store${d.listed === 1 ? '' : 's'} listed`, `${d.kept || 0} kept`);
    if (d.droppedAfterCheck) parts.push(`${d.droppedAfterCheck} link${d.droppedAfterCheck === 1 ? '' : 's'} didn\u2019t open`);
    return `<p class="bp-small bp-diag">Search details: ${esc(parts.join(' \u00b7 '))}</p>`;
  }

  function renderResults(search, checking) {
    const results = search.results || [];
    const rows = results.map((r, i) => {
      const same = r.original || (opts.itemUrl && sameSite(r.url, opts.itemUrl));
      let actions = `<a class="btn-ghost btn-small" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open</a>`;
      if (same && opts.onUpdatePrice && typeof r.price === 'number') actions += `<button type="button" class="btn-primary btn-small" data-update="${i}">Update price</button>`;
      if (!same && opts.onTrack && typeof r.price === 'number') actions += `<button type="button" class="link-btn" data-track="${i}">Track this one instead</button>`;
      const check = checking && r.confirmed == null
        ? '<span class="bp-tag bp-tag-wait">Checking…</span>'
        : r.confirmed ? '<span class="bp-tag bp-tag-ok">✓ Price confirmed</span>' : '<span class="bp-tag">Price from search</span>';
      return `<li class="bp-row">
        <div class="bp-row-top">
          <span class="bp-store">${esc(r.store)}${same ? ` <span class="bp-here">(${esc(opts.originLabel || 'where you found it')})</span>` : ''}</span>
          <span class="bp-price">${typeof r.price === 'number' ? money(r.price) : '\u2014'}</span>
        </div>
        ${r.title ? `<p class="bp-title">${esc(r.title)}</p>` : ''}
        <div class="bp-tags">
          <span class="bp-tag ${r.match === 'same' ? 'bp-tag-same' : 'bp-tag-similar'}">${r.match === 'same' ? 'Same item' : 'Similar'}</span>
          ${r.onSale ? '<span class="bp-tag bp-tag-sale">On sale</span>' : ''}
          ${check}
        </div>
        <div class="bp-actions">${actions}</div>
      </li>`;
    }).join('');
    frame(`
      ${results.length
        ? `${search.summary ? `<p class="bp-text">${esc(search.summary)}</p>` : ''}${results.every(r => r.original) ? '<p class="bp-text">Claude didn\u2019t find this item at other stores. Try again later, or make the name more specific (brand and model help).</p>' : ''}<ul class="bp-list">${rows}</ul>`
        : '<p class="bp-text">Claude didn’t find this item at any stores. Try again later, or edit the name to be more specific (brand and model help).</p>'}
      ${diagLine(search)}
      <p class="bp-small">Searched ${esc(timeAgo(search.searchedAtMs))}. Prices change, so check the store before you buy.
        ${checking ? '' : '<button type="button" class="link-btn" data-act="again">Search again</button>'}</p>`);
    const again = sheet.querySelector('[data-act="again"]');
    if (again) again.addEventListener('click', runSearch);
    sheet.querySelectorAll('[data-track]').forEach(b => b.addEventListener('click', async () => {
      const r = results[Number(b.dataset.track)];
      if (!confirm(`Track ${r.store} instead? Findery will watch this link and price (${money(r.price)}) from now on. Your price history stays.`)) return;
      b.disabled = true;
      try {
        await opts.onTrack(r);
        opts.itemUrl = r.url;
        renderResults(search, false);
      } catch (err) {
        b.disabled = false;
        alert('Couldn’t switch stores. Check your connection and try again.');
      }
    }));
    sheet.querySelectorAll('[data-update]').forEach(b => b.addEventListener('click', async () => {
      const r = results[Number(b.dataset.update)];
      b.disabled = true;
      try {
        await opts.onUpdatePrice(r);
        b.textContent = 'Updated ✓';
      } catch (err) {
        b.disabled = false;
        alert('Couldn’t update the price. Try again.');
      }
    }));
  }

  async function runSearch() {
    if (busy) return;
    busy = true;
    renderWorking('Searching stores… this can take up to 30 seconds.');
    let search;
    try {
      const data = await call('search');
      search = data.search;
      if (data.usedShared && status) status.usedToday += 1;
    } catch (err) {
      busy = false;
      if (err.reason === 'daily_limit' && status) status.usedToday = status.dailyLimit;
      renderIntro(errorText(err));
      return;
    }
    if (!search.results.length) {
      busy = false;
      renderResults(search, false);
      return;
    }
    renderResults(search, true);
    try {
      const data = await call('verify');
      search = data.search;
    } catch (err) {
      search.results.forEach(r => { if (r.confirmed == null) r.confirmed = false; });
    }
    busy = false;
    renderResults(search, false);
  }

  async function open(options) {
    opts = options;
    busy = false;
    ensureDom();
    overlay.classList.remove('hidden');
    document.body.classList.add('bp-open');
    renderWorking('Loading…');
    try {
      const [st, cached] = await Promise.all([call('status'), call('cached')]);
      status = st;
      if (cached.search) {
        if (cached.search.results.length && !cached.search.verifiedAtMs) {
          // The price check didn't finish last time; finish it now.
          renderResults(cached.search, true);
          busy = true;
          let s = cached.search;
          try { s = (await call('verify')).search; } catch (e) { s.results.forEach(r => { if (r.confirmed == null) r.confirmed = false; }); }
          busy = false;
          renderResults(s, false);
        } else {
          renderResults(cached.search, false);
        }
      } else {
        renderIntro('');
      }
    } catch (err) {
      status = status || null;
      renderIntro(errorText(err));
    }
  }

  return { open, close, _sameSite: sameSite };
})();
