// ===== Circles & occasions (Drop 2) =====
// Loaded after app.js, so it can use app.js's shared globals: db, auth,
// currentUser, firebase, showToast, openSharedListsModal, openCreateSharePanel.
//
// Circle data is read straight from Firestore (members are allowed to read
// their own circles), but every change, and anything involving other people's
// lists, goes through the /circles and /circle-overview Netlify functions.

window.FinderyCircles = (function () {
  const JOIN_KEY = 'findery-pending-join';

  const circlesModal = document.getElementById('circles-modal');
  const circlesCard = document.getElementById('circles-card');
  const circlesBody = document.getElementById('circles-body');
  const circlesBtn = document.getElementById('circles-btn');
  const nameModal = document.getElementById('name-modal');
  const nameInput = document.getElementById('name-input');
  const nameSave = document.getElementById('name-save');
  const nameError = document.getElementById('name-error');
  const authJoinNote = document.getElementById('auth-join-note');

  const OPEN_KEY = 'findery-open-occasion';

  const state = {
    circles: [],          // [{ id, name, memberCount }]
    myName: null,
    notifyFamily: true,   // users/{uid}.notifyFamily (alerts for claims and occasions)
    hasPushToken: false,  // notifications turned on for this account on some device
    overview: null,       // last circle-overview response
    nameResolve: null     // resolves when the name prompt is saved
  };

  // ---------- helpers ----------
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtDate(ymd, long) {
    const [y, m, d] = String(ymd || '').split('-').map(Number);
    if (!y || !m || !d) return '';
    return new Date(y, m - 1, d).toLocaleDateString('en-US', {
      month: long ? 'long' : 'short', day: 'numeric', year: 'numeric'
    });
  }

  async function api(path, options) {
    const token = await currentUser.getIdToken();
    const opts = options || {};
    const res = await fetch(`/.netlify/functions/${path}`, {
      method: opts.body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(opts.body ? { 'Content-Type': 'application/json' } : {})
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    let data = {};
    try { data = await res.json(); } catch (e) { data = { success: false, reason: `status_${res.status}` }; }
    if (!data.success) {
      const err = new Error(data.reason || 'request_failed');
      err.reason = data.reason;
      throw err;
    }
    return data;
  }

  function friendlyError(err) {
    switch (err && err.reason) {
      case 'invite_not_found': return "That invite link isn't working anymore. Ask for a new one.";
      case 'not_a_member': return "You're not in that circle anymore.";
      case 'circle_not_found': return 'That circle no longer exists.';
      case 'missing_name': return 'Give it a name first.';
      default: return "Something went wrong. Check your connection and try again.";
    }
  }

  function inviteUrl(code) {
    return `${window.location.origin}/?join=${encodeURIComponent(code)}`;
  }

  function openModal() {
    circlesModal.classList.remove('hidden');
  }

  function closeModal() {
    circlesModal.classList.add('hidden');
    clearDecor();
  }

  function clearDecor() {
    if (window.FinderyDecor) {
      const hero = circlesBody.querySelector('.occasion-hero');
      if (hero) window.FinderyDecor.clear(hero, hero);
    }
  }

  function setBody(html) {
    clearDecor();
    circlesBody.innerHTML = html;
    circlesCard.scrollTop = 0;
  }

  function showLoading(text) {
    setBody(`<p class="circles-status">${esc(text || 'Loading…')}</p>`);
  }

  function showFailure(message, backFn) {
    setBody(`
      <p class="circles-status">${esc(message)}</p>
      <div class="modal-actions"><button type="button" class="btn-ghost" data-act="back">Back</button></div>`);
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', backFn || renderList);
  }

  // ---------- data ----------
  async function loadMyCircles() {
    if (!currentUser) return [];
    try {
      const snap = await db.collection('circles').where('memberIds', 'array-contains', currentUser.uid).get();
      state.circles = snap.docs.map(doc => ({
        id: doc.id,
        name: doc.data().name || 'Circle',
        memberCount: (doc.data().memberIds || []).length
      })).sort((a, b) => a.name.localeCompare(b.name));
    } catch (err) {
      console.error('Error loading circles:', err);
      state.circles = [];
    }
    return state.circles;
  }

  // ---------- your name ----------
  function askForName(force) {
    return new Promise((resolve) => {
      state.nameResolve = resolve;
      nameInput.value = state.myName || '';
      nameError.classList.add('hidden');
      nameModal.classList.remove('hidden');
      nameModal.dataset.force = force ? '1' : '';
      setTimeout(() => nameInput.focus(), 50);
    });
  }

  async function saveName() {
    const name = nameInput.value.replace(/\s+/g, ' ').trim();
    if (!name) {
      nameError.textContent = 'Enter the name your family knows you by.';
      nameError.classList.remove('hidden');
      return;
    }
    nameSave.disabled = true;
    try {
      const data = await api('circles', { body: { action: 'setName', name } });
      state.myName = data.name;
      nameModal.classList.add('hidden');
      if (state.nameResolve) { state.nameResolve(state.myName); state.nameResolve = null; }
    } catch (err) {
      nameError.textContent = friendlyError(err);
      nameError.classList.remove('hidden');
    } finally {
      nameSave.disabled = false;
    }
  }

  nameSave.addEventListener('click', saveName);
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveName(); });
  nameModal.addEventListener('click', (e) => {
    // The first-time prompt can't be dismissed by tapping outside; renaming can.
    if (e.target === nameModal && !nameModal.dataset.force) nameModal.classList.add('hidden');
  });

  // ---------- invite links ----------
  // A link like findery-app.netlify.app/?join=ABCD... is remembered on this
  // device until the person is signed in and has a name, then joined.
  function capturePendingJoin() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('join');
    if (code) {
      try { localStorage.setItem(JOIN_KEY, code); } catch (e) { /* storage blocked */ }
      params.delete('join');
      const rest = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
    }
    let pending = null;
    try { pending = localStorage.getItem(JOIN_KEY); } catch (e) { pending = code; }
    if (authJoinNote) authJoinNote.classList.toggle('hidden', !pending);
    return pending;
  }

  async function handlePendingJoin() {
    let code = null;
    try { code = localStorage.getItem(JOIN_KEY); } catch (e) { code = null; }
    if (!code) return;
    try {
      const data = await api('circles', { body: { action: 'join', code } });
      try { localStorage.removeItem(JOIN_KEY); } catch (e) { /* ignore */ }
      if (authJoinNote) authJoinNote.classList.add('hidden');
      await loadMyCircles();
      openModal();
      await renderCircle(data.circleId);
      showToast(data.alreadyMember ? `You're already in ${data.name}` : `You joined ${data.name}`, '');
    } catch (err) {
      try { localStorage.removeItem(JOIN_KEY); } catch (e) { /* ignore */ }
      if (authJoinNote) authJoinNote.classList.add('hidden');
      showToast("Couldn't join that circle", friendlyError(err));
    }
  }

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
      if (btn) {
        const original = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = original; }, 1500);
      }
    } catch (err) {
      window.prompt('Copy this:', text);
    }
  }

  // ---------- screens ----------
  function renderList() {
    const rows = state.circles.map(c => `
      <li><button type="button" class="circle-row" data-circle="${esc(c.id)}">
        <span class="circle-row-name">${esc(c.name)}</span>
        <span class="circle-row-meta">${c.memberCount} ${c.memberCount === 1 ? 'person' : 'people'} ›</span>
      </button></li>`).join('');

    setBody(`
      <h3>Circles</h3>
      <p class="share-result-sub">Share lists with family and friends, and plan occasions like Christmas together.</p>
      ${state.circles.length
        ? `<ul class="circles-ul">${rows}</ul>`
        : `<p class="circles-empty">You're not in any circles yet. Start one, then send the invite link to your family.</p>`}
      <p class="circles-myname">You appear as <strong>${esc(state.myName || '—')}</strong> · <button type="button" class="link-btn" data-act="rename">Change</button></p>
      <div class="alerts-row">
        <span class="alerts-row-text">Family alerts
          <small>${state.hasPushToken
            ? 'When someone claims a gift, starts an occasion, or adds a list.'
            : 'Turn on notifications with the bell button first to get these.'}</small>
        </span>
        <button type="button" class="switch" role="switch" aria-label="Family alerts" aria-checked="${state.notifyFamily ? 'true' : 'false'}" data-act="alerts"></button>
      </div>
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="close">Close</button>
        <button type="button" class="btn-primary btn-small" data-act="new">+ New circle</button>
      </div>`);

    circlesBody.querySelectorAll('[data-circle]').forEach(btn =>
      btn.addEventListener('click', () => renderCircle(btn.dataset.circle)));
    circlesBody.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    circlesBody.querySelector('[data-act="new"]').addEventListener('click', renderCreate);
    const alertsSwitch = circlesBody.querySelector('[data-act="alerts"]');
    alertsSwitch.addEventListener('click', async () => {
      const next = !state.notifyFamily;
      alertsSwitch.setAttribute('aria-checked', next ? 'true' : 'false');
      try {
        await db.collection('users').doc(currentUser.uid).set({ notifyFamily: next }, { merge: true });
        state.notifyFamily = next;
      } catch (err) {
        alertsSwitch.setAttribute('aria-checked', state.notifyFamily ? 'true' : 'false');
        showToast("Couldn't change that setting", 'Check your connection and try again.');
      }
    });
    circlesBody.querySelector('[data-act="rename"]').addEventListener('click', async () => {
      await askForName(false);
      renderList();
    });
  }

  function renderCreate() {
    setBody(`
      <h3>New circle</h3>
      <label class="field-label" for="circle-name-input">Circle name</label>
      <input type="text" id="circle-name-input" class="field-input" placeholder="Family" maxlength="40">
      <p class="share-date-hint">You'll get an invite link to send to the people you want in it.</p>
      <p class="auth-error hidden" data-role="error"></p>
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="back">Back</button>
        <button type="button" class="btn-primary btn-small" data-act="create">Create circle</button>
      </div>`);
    const input = circlesBody.querySelector('#circle-name-input');
    const errEl = circlesBody.querySelector('[data-role="error"]');
    const createBtn = circlesBody.querySelector('[data-act="create"]');
    setTimeout(() => input.focus(), 50);
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', renderList);
    const submit = async () => {
      const name = input.value.trim();
      if (!name) { errEl.textContent = 'Give your circle a name.'; errEl.classList.remove('hidden'); return; }
      createBtn.disabled = true;
      try {
        const data = await api('circles', { body: { action: 'create', name } });
        await loadMyCircles();
        await renderCircle(data.circleId);
      } catch (err) {
        errEl.textContent = friendlyError(err);
        errEl.classList.remove('hidden');
        createBtn.disabled = false;
      }
    };
    createBtn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  }

  async function fetchOverview(circleId) {
    const data = await api(`circle-overview?circleId=${encodeURIComponent(circleId)}`);
    state.overview = data;
    return data;
  }

  async function renderCircle(circleId) {
    showLoading();
    let ov;
    try {
      ov = await fetchOverview(circleId);
    } catch (err) {
      await loadMyCircles();
      showFailure(friendlyError(err), renderList);
      return;
    }

    const members = ov.members.map(m =>
      `<span class="member-chip">${esc(m.name)}${m.isMe ? ' (you)' : ''}</span>`).join('');

    const occasionRows = ov.occasions.map(o => {
      const count = new Set(ov.lists.filter(l => l.occasionIds.includes(o.id)).map(l => l.ownerId)).size;
      return `<li><button type="button" class="circle-row occasion-row occasion-row-${esc(o.theme)}" data-occasion="${esc(o.id)}">
        <span class="circle-row-name">${esc(o.name)}</span>
        <span class="circle-row-meta">${o.date ? esc(fmtDate(o.date)) + ' · ' : ''}${count} of ${ov.members.length} lists ›</span>
      </button></li>`;
    }).join('');

    const looseLists = ov.lists.filter(l => l.occasionIds.length === 0)
      .sort((a, b) => (a.eventDate || '9999').localeCompare(b.eventDate || '9999'));
    const listRows = looseLists.map(l => `
      <li><a class="circle-row" href="share.html?id=${encodeURIComponent(l.id)}">
        <span class="circle-row-name">${esc(l.isMine ? 'Your list' : l.ownerName)} · ${esc(l.name)}</span>
        <span class="circle-row-meta">${l.eventDate ? esc(fmtDate(l.eventDate)) + ' · ' : ''}${l.itemCount} item${l.itemCount === 1 ? '' : 's'} ›</span>
      </a></li>`).join('');

    setBody(`
      <button type="button" class="back-link" data-act="back">‹ Circles</button>
      <h3>${esc(ov.circle.name)}</h3>
      <div class="member-chips">${members}</div>

      <div class="invite-box">
        <p class="field-label">Invite people</p>
        <p class="share-date-hint" style="margin-top:0">Anyone with this link can join once they're signed into Findery.</p>
        <div class="share-link-row">
          <input type="text" class="field-input" readonly value="${esc(inviteUrl(ov.circle.inviteCode || ''))}">
          <button type="button" class="btn-parse" data-act="copy-invite">Copy</button>
        </div>
        <div class="invite-actions">
          ${navigator.share ? '<button type="button" class="link-btn" data-act="share-invite">Send invite…</button>' : ''}
          <button type="button" class="link-btn" data-act="new-invite">Make a new link</button>
        </div>
      </div>

      <p class="field-label circles-section-label">Occasions</p>
      ${ov.occasions.length ? `<ul class="circles-ul">${occasionRows}</ul>`
        : '<p class="circles-empty">Plan something everyone shares a list for, like Christmas.</p>'}
      <button type="button" class="btn-ghost btn-start-occasion" data-act="start-occasion">+ Start an occasion</button>

      <p class="field-label circles-section-label">Other shared lists</p>
      ${looseLists.length ? `<ul class="circles-ul">${listRows}</ul>`
        : '<p class="circles-empty">Lists like birthdays show up here. To share one, open Shared lists, tap Edit, and tick this circle.</p>'}

      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost btn-danger-text" data-act="leave">Leave circle</button>
        <button type="button" class="btn-ghost" data-act="close">Close</button>
      </div>`);

    const q = (sel) => circlesBody.querySelector(sel);
    q('[data-act="back"]').addEventListener('click', async () => { await loadMyCircles(); renderList(); });
    q('[data-act="close"]').addEventListener('click', closeModal);
    q('[data-act="copy-invite"]').addEventListener('click', (e) => copyText(inviteUrl(ov.circle.inviteCode), e.currentTarget));
    const shareBtn = q('[data-act="share-invite"]');
    if (shareBtn) {
      shareBtn.addEventListener('click', () => {
        navigator.share({
          title: `Join ${ov.circle.name} on Findery`,
          text: `Join my "${ov.circle.name}" circle on Findery so we can share wishlists:`,
          url: inviteUrl(ov.circle.inviteCode)
        }).catch(() => { /* person cancelled the share sheet */ });
      });
    }
    q('[data-act="new-invite"]').addEventListener('click', async () => {
      if (!confirm('Make a new invite link? The old link will stop working.')) return;
      try {
        await api('circles', { body: { action: 'newInvite', circleId } });
        renderCircle(circleId);
      } catch (err) {
        showToast("Couldn't make a new link", friendlyError(err));
      }
    });
    q('[data-act="start-occasion"]').addEventListener('click', () => renderStartOccasion(circleId));
    q('[data-act="leave"]').addEventListener('click', async () => {
      if (!confirm(`Leave ${ov.circle.name}? Your lists will stop being shared with it.`)) return;
      try {
        await api('circles', { body: { action: 'leave', circleId } });
        await loadMyCircles();
        renderList();
      } catch (err) {
        showToast("Couldn't leave the circle", friendlyError(err));
      }
    });
    circlesBody.querySelectorAll('[data-occasion]').forEach(btn =>
      btn.addEventListener('click', () => renderOccasion(circleId, btn.dataset.occasion)));
  }

  function renderStartOccasion(circleId) {
    setBody(`
      <button type="button" class="back-link" data-act="back">‹ ${esc(state.overview.circle.name)}</button>
      <h3>Start an occasion</h3>
      <p class="share-result-sub">Everyone in ${esc(state.overview.circle.name)} can add their own list to it.</p>
      <label class="field-label" for="occ-name">Occasion</label>
      <input type="text" id="occ-name" class="field-input" placeholder="Christmas ${new Date().getFullYear()}" maxlength="50">
      <label class="field-label" for="occ-date" style="margin-top:14px;">Date <span class="field-optional">(optional)</span></label>
      <input type="date" id="occ-date" class="field-input">
      <label class="field-label" for="occ-theme" style="margin-top:14px;">Decorations</label>
      <select id="occ-theme" class="field-input">
        <option value="classic">Classic</option>
        <option value="christmas">Christmas: garland, lights and snow</option>
        <option value="birthday">Birthday: bunting and confetti</option>
      </select>
      <label class="santa-toggle-row" style="margin-top:16px;">
        <input type="checkbox" id="occ-santa">
        <span><strong>Make it a Secret Santa</strong><small>Everyone draws one person to buy for. You'll draw names when everyone has joined.</small></span>
      </label>
      <div id="occ-santa-limit-row" class="hidden" style="margin-top:10px;">
        <label class="field-label" for="occ-santa-limit">Spending limit <span class="field-optional">(optional)</span></label>
        <div class="limit-input"><span>$</span><input type="number" id="occ-santa-limit" class="field-input" min="1" max="10000" step="1" inputmode="numeric" placeholder="50"></div>
      </div>
      <p class="auth-error hidden" data-role="error"></p>
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="cancel">Cancel</button>
        <button type="button" class="btn-primary btn-small" data-act="start">Start occasion</button>
      </div>`);

    const nameEl = circlesBody.querySelector('#occ-name');
    const dateEl = circlesBody.querySelector('#occ-date');
    const themeEl = circlesBody.querySelector('#occ-theme');
    const errEl = circlesBody.querySelector('[data-role="error"]');
    const startBtn = circlesBody.querySelector('[data-act="start"]');
    const santaEl = circlesBody.querySelector('#occ-santa');
    const santaLimitRow = circlesBody.querySelector('#occ-santa-limit-row');
    const santaLimitEl = circlesBody.querySelector('#occ-santa-limit');
    santaEl.addEventListener('change', () => santaLimitRow.classList.toggle('hidden', !santaEl.checked));
    let themeTouched = false;
    themeEl.addEventListener('change', () => { themeTouched = true; });
    nameEl.addEventListener('input', () => {
      if (!themeTouched && window.FinderyDecor) themeEl.value = window.FinderyDecor.suggestTheme(nameEl.value);
    });
    setTimeout(() => nameEl.focus(), 50);

    const back = () => renderCircle(circleId);
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="cancel"]').addEventListener('click', back);
    startBtn.addEventListener('click', async () => {
      const name = nameEl.value.trim();
      if (!name) { errEl.textContent = 'Name the occasion, like "Christmas 2026".'; errEl.classList.remove('hidden'); return; }
      startBtn.disabled = true;
      try {
        const data = await api('circles', {
          body: {
            action: 'startOccasion', circleId, name, date: dateEl.value || null, theme: themeEl.value,
            santa: { enabled: santaEl.checked, limit: santaLimitEl.value ? Number(santaLimitEl.value) : null }
          }
        });
        await fetchOverview(circleId);
        renderOccasion(circleId, data.occasionId, true);
      } catch (err) {
        errEl.textContent = friendlyError(err);
        errEl.classList.remove('hidden');
        startBtn.disabled = false;
      }
    });
  }

  async function renderOccasion(circleId, occasionId, fresh) {
    let ov = state.overview;
    if (!fresh || !ov || ov.circle.id !== circleId) {
      showLoading();
      try { ov = await fetchOverview(circleId); } catch (err) { showFailure(friendlyError(err), renderList); return; }
    }
    const occ = ov.occasions.find(o => o.id === occasionId);
    if (!occ) { showFailure('That occasion was removed.', () => renderCircle(circleId)); return; }

    const listsIn = ov.lists.filter(l => l.occasionIds.includes(occasionId));
    const withList = new Set(listsIn.map(l => l.ownerId));
    const me = ov.members.find(m => m.isMe);

    // Me first, then (in a drawn Secret Santa) the person I'm buying for,
    // then everyone else alphabetically.
    const giftee = occ.santa && occ.santa.myGiftee ? occ.santa.myGiftee : null;
    const others = ov.members.filter(m => !m.isMe).sort((a, b) => a.name.localeCompare(b.name));
    if (giftee) others.sort((a, b) => (a.uid === giftee.uid ? -1 : b.uid === giftee.uid ? 1 : 0));
    const ordered = [me, ...others].filter(Boolean);
    const rows = ordered.map(m => {
      const theirs = listsIn.filter(l => l.ownerId === m.uid);
      if (!theirs.length) {
        return m.isMe
          ? `<div class="occasion-missing occasion-missing-me">You haven't added a list yet</div>`
          : `<div class="occasion-missing">${esc(m.name)} hasn't added a list yet</div>`;
      }
      const highlight = giftee && m.uid === giftee.uid ? ' occasion-list-row-santa' : '';
      return theirs.map(l => `
        <a class="occasion-list-row${highlight}" href="share.html?id=${encodeURIComponent(l.id)}">
          <span class="circle-row-name">${m.isMe ? 'Your list' : `${esc(m.name)}'s list`}${theirs.length > 1 ? ` · ${esc(l.name)}` : ''}</span>
          <span class="circle-row-meta">${l.itemCount} item${l.itemCount === 1 ? '' : 's'} ›</span>
        </a>`).join('');
    }).join('');

    const subtitle = [occ.date ? fmtDate(occ.date, true) : null, `${withList.size} of ${ov.members.length} lists added`]
      .filter(Boolean).join(' · ');

    setBody(`
      <button type="button" class="back-link" data-act="back">‹ ${esc(ov.circle.name)}</button>
      <div class="occasion-hero">
        <p class="occasion-hero-circle">${esc(ov.circle.name)} circle</p>
        <p class="occasion-hero-name">${esc(occ.name)}</p>
        <p class="occasion-hero-date">${esc(subtitle)}</p>
      </div>
      ${santaCardHtml(occ, ov, listsIn)}
      <div class="occasion-lists">${rows}</div>
      <p class="share-date-hint occasion-hint">Tap someone's list to see it and claim gifts. Claims stay hidden from the person whose list it is.</p>
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="close">Close</button>
        <button type="button" class="btn-primary btn-small" data-act="add">${withList.has(me && me.uid) ? 'Add another list' : 'Add my list'}</button>
      </div>`);

    // Snow falls inside the dark banner only, not across the white card.
    if (window.FinderyDecor) {
      const hero = circlesBody.querySelector('.occasion-hero');
      window.FinderyDecor.decorate(hero, occ.theme, { snowHost: hero });
    }

    circlesBody.querySelector('[data-act="back"]').addEventListener('click', () => renderCircle(circleId));
    circlesBody.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    circlesBody.querySelector('[data-act="add"]').addEventListener('click', () => renderAddList(circleId, occ));
    wireSantaCard(circleId, occ);
  }

  // ---------- Secret Santa ----------
  function santaCardHtml(occ, ov, listsIn) {
    const s = occ.santa || {};
    const limitText = s.limit ? ` \u00b7 $${s.limit} limit` : '';
    if (!s.enabled) {
      return occ.isMine
        ? `<button type="button" class="link-btn santa-enable-link" data-act="santa-settings">\ud83c\udf85 Make this a Secret Santa</button>`
        : '';
    }
    const settingsLink = occ.isMine ? '<button type="button" class="link-btn" data-act="santa-settings">Settings</button>' : '';
    if (!s.drawn) {
      const enough = ov.members.length >= 3;
      const body = occ.isMine
        ? (enough
          ? `<p>Draw names once everyone has joined the circle. ${ov.members.length} people are in right now.</p>
             <button type="button" class="btn-primary btn-small" data-act="santa-draw">Draw names</button>`
          : `<p>Secret Santa needs at least 3 people in the circle. Send the invite link to the rest of the family.</p>`)
        : `<p>Waiting for ${esc(occ.createdByName || 'the organizer')} to draw names.</p>`;
      return `<div class="santa-card"><p class="santa-title">\ud83c\udf85 Secret Santa${esc(limitText)}</p>${body}<div class="santa-links">${settingsLink}</div></div>`;
    }
    if (!s.inDraw || !s.myGiftee) {
      return `<div class="santa-card"><p class="santa-title">\ud83c\udf85 Secret Santa${esc(limitText)}</p>
        <p>Names were drawn before you joined. ${occ.isMine ? 'Redraw to include everyone.' : `Ask ${esc(occ.createdByName || 'the organizer')} to redraw so you're included.`}</p>
        <div class="santa-links">${occ.isMine ? '<button type="button" class="link-btn" data-act="santa-redraw">Redraw names</button>' : ''}${settingsLink}</div></div>`;
    }
    const g = s.myGiftee;
    const theirList = listsIn.find(l => l.ownerId === g.uid);
    const action = theirList
      ? `<a class="btn-primary btn-small santa-see-list" href="share.html?id=${encodeURIComponent(theirList.id)}">See ${esc(g.name)}'s list</a>`
      : `<p class="santa-note">${esc(g.name)} hasn't added a list yet.</p>`;
    return `<div class="santa-card santa-card-drawn">
      <p class="santa-title">\ud83c\udf85 Secret Santa${esc(limitText)}</p>
      <p class="santa-you-buy">You're buying for</p>
      <p class="santa-giftee">${esc(g.name)}</p>
      ${action}
      <p class="santa-note">Keep it secret! Your claims on ${esc(g.name)}'s list show as \u201cSecret Santa\u201d to everyone else.</p>
      <div class="santa-links">${occ.isMine ? '<button type="button" class="link-btn" data-act="santa-redraw">Redraw names</button>' : ''}${settingsLink}</div>
    </div>`;
  }

  function wireSantaCard(circleId, occ) {
    const q = (sel) => circlesBody.querySelector(sel);
    const settings = q('[data-act="santa-settings"]');
    if (settings) settings.addEventListener('click', () => renderSantaSettings(circleId, occ));
    const draw = async (btn, redraw) => {
      if (redraw && !confirm('Draw names again? Everyone will get a new person, and the old picks are gone.')) return;
      btn.disabled = true;
      try {
        await api('circles', { body: { action: 'drawNames', circleId, occasionId: occ.id } });
        await fetchOverview(circleId);
        renderOccasion(circleId, occ.id, true);
        showToast(redraw ? 'Names drawn again' : 'Names drawn!', 'Everyone has been told to check who they\u2019re buying for.');
      } catch (err) {
        btn.disabled = false;
        showToast("Couldn't draw names", err.reason === 'need_three' ? 'You need at least 3 people in the circle.' : friendlyError(err));
      }
    };
    const drawBtn = q('[data-act="santa-draw"]');
    if (drawBtn) drawBtn.addEventListener('click', () => draw(drawBtn, false));
    const redrawBtn = q('[data-act="santa-redraw"]');
    if (redrawBtn) redrawBtn.addEventListener('click', () => draw(redrawBtn, true));
  }

  function renderSantaSettings(circleId, occ) {
    const s = occ.santa || {};
    setBody(`
      <button type="button" class="back-link" data-act="back">\u2039 ${esc(occ.name)}</button>
      <h3>Secret Santa</h3>
      <label class="santa-toggle-row">
        <input type="checkbox" id="santa-on" ${s.enabled ? 'checked' : ''}>
        <span><strong>Secret Santa for ${esc(occ.name)}</strong><small>Everyone draws one person to buy for.${s.drawn ? ' Turning it off forgets the names that were drawn.' : ''}</small></span>
      </label>
      <label class="field-label" for="santa-limit" style="margin-top:14px;">Spending limit <span class="field-optional">(optional)</span></label>
      <div class="limit-input"><span>$</span><input type="number" id="santa-limit" class="field-input" min="1" max="10000" step="1" inputmode="numeric" placeholder="50" value="${s.limit || ''}"></div>
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="cancel">Cancel</button>
        <button type="button" class="btn-primary btn-small" data-act="save">Save</button>
      </div>`);
    const back = () => renderOccasion(circleId, occ.id);
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="cancel"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
      const enabled = circlesBody.querySelector('#santa-on').checked;
      if (!enabled && s.drawn && !confirm('Turn off Secret Santa? The names that were drawn will be forgotten.')) return;
      e.currentTarget.disabled = true;
      const limitVal = circlesBody.querySelector('#santa-limit').value;
      try {
        await api('circles', { body: { action: 'santaSettings', circleId, occasionId: occ.id, enabled, limit: limitVal ? Number(limitVal) : null } });
        back();
      } catch (err) {
        e.currentTarget.disabled = false;
        showToast("Couldn't save that", friendlyError(err));
      }
    });
  }

  async function renderAddList(circleId, occ) {
    showLoading();
    const ref = `${circleId}/${occ.id}`;
    let mine = [];
    try {
      const snap = await db.collection('sharedLists').where('ownerId', '==', currentUser.uid).get();
      mine = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .filter(l => !(Array.isArray(l.occasionRefs) && l.occasionRefs.includes(ref)))
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    } catch (err) {
      console.error('Error loading your lists:', err);
    }

    const options = mine.map((l, i) => `
      <label class="pick-row">
        <input type="radio" name="pick-list" value="${esc(l.id)}" ${i === 0 ? 'checked' : ''}>
        <span><span class="circle-row-name">${esc(l.name || 'Untitled list')}</span>
        <span class="circle-row-meta">${(l.itemIds || []).length} items${l.eventDate ? ' · ' + esc(fmtDate(l.eventDate)) : ''}</span></span>
      </label>`).join('');

    setBody(`
      <button type="button" class="back-link" data-act="back">‹ ${esc(occ.name)}</button>
      <h3>Add your list to ${esc(occ.name)}</h3>
      ${mine.length ? `<p class="field-label">Use a list you already made</p><div class="pick-list">${options}</div>` : ''}
      <p class="auth-error hidden" data-role="error"></p>
      <div class="add-list-actions">
        ${mine.length ? '<button type="button" class="btn-primary btn-small" data-act="use">Add this list</button>' : ''}
        <button type="button" class="${mine.length ? 'btn-ghost' : 'btn-primary btn-small'}" data-act="make">Make a new list for ${esc(occ.name)}</button>
      </div>`);

    circlesBody.querySelector('[data-act="back"]').addEventListener('click', () => renderOccasion(circleId, occ.id));
    const useBtn = circlesBody.querySelector('[data-act="use"]');
    if (useBtn) {
      useBtn.addEventListener('click', async () => {
        const picked = circlesBody.querySelector('input[name="pick-list"]:checked');
        if (!picked) return;
        const list = mine.find(l => l.id === picked.value);
        useBtn.disabled = true;
        try {
          const update = {
            circleIds: firebase.firestore.FieldValue.arrayUnion(circleId),
            occasionRefs: firebase.firestore.FieldValue.arrayUnion(ref),
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
          };
          if (!list.eventDate && occ.date) update.eventDate = occ.date;
          await db.collection('sharedLists').doc(list.id).update(update);
          announceLists(list.id);
          await fetchOverview(circleId);
          renderOccasion(circleId, occ.id, true);
        } catch (err) {
          console.error('Error adding list to occasion:', err);
          const errEl = circlesBody.querySelector('[data-role="error"]');
          errEl.textContent = "Couldn't add that list. Please try again.";
          errEl.classList.remove('hidden');
          useBtn.disabled = false;
        }
      });
    }
    circlesBody.querySelector('[data-act="make"]').addEventListener('click', async () => {
      closeModal();
      await openSharedListsModal();
      openCreateSharePanel(null, {
        name: occ.name,
        eventDate: occ.date,
        circleId,
        occasionRef: ref,
        occasionLabel: `${occ.name} · ${state.overview.circle.name}`
      });
    });
  }

  // Tell the circle a list was added to an occasion (the server sends each
  // announcement once). Fire-and-forget: it never blocks the screen.
  function announceLists(listId) {
    if (!currentUser || !listId) return;
    api('circles', { body: { action: 'announceLists', listId } }).catch(err =>
      console.warn('announceLists failed:', err.message));
  }

  // Notifications link to /?circle=...&occasion=... to open that occasion.
  function captureOccasionLink() {
    const params = new URLSearchParams(window.location.search);
    const circle = params.get('circle');
    const occasion = params.get('occasion');
    if (circle && occasion) {
      try { sessionStorage.setItem(OPEN_KEY, JSON.stringify({ circle, occasion })); } catch (e) { /* ignore */ }
      params.delete('circle');
      params.delete('occasion');
      const rest = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
    }
  }

  async function openPendingOccasion() {
    let target = null;
    try { target = JSON.parse(sessionStorage.getItem(OPEN_KEY) || 'null'); } catch (e) { target = null; }
    if (!target) return;
    try { sessionStorage.removeItem(OPEN_KEY); } catch (e) { /* ignore */ }
    openModal();
    await renderOccasion(target.circle, target.occasion);
  }

  // ---------- hooks used by app.js ----------
  async function onSignedIn() {
    try {
      const userDoc = await db.collection('users').doc(currentUser.uid).get();
      const u = userDoc.exists ? userDoc.data() : {};
      state.myName = u.displayName || null;
      state.notifyFamily = u.notifyFamily !== false;
      state.hasPushToken = !!u.fcmToken;
    } catch (err) {
      state.myName = null;
    }
    if (!state.myName) await askForName(true);
    await loadMyCircles();
    await handlePendingJoin();
    await openPendingOccasion();
  }

  function onSignedOut() {
    state.circles = [];
    state.myName = null;
    state.overview = null;
    closeModal();
    nameModal.classList.add('hidden');
  }

  // Occasion names for the "part of" tags in the list editor.
  async function describeOccasionRef(ref) {
    const [circleId, occId] = String(ref).split('/');
    const circle = state.circles.find(c => c.id === circleId);
    try {
      const occ = await db.collection('circles').doc(circleId).collection('occasions').doc(occId).get();
      return { ref, circleId, label: `${occ.exists ? occ.data().name : 'Occasion'}${circle ? ' · ' + circle.name : ''}` };
    } catch (err) {
      return { ref, circleId, label: circle ? `An occasion in ${circle.name}` : 'An occasion' };
    }
  }

  circlesBtn.addEventListener('click', async () => {
    openModal();
    showLoading();
    await loadMyCircles();
    renderList();
  });
  circlesModal.addEventListener('click', (e) => { if (e.target === circlesModal) closeModal(); });

  capturePendingJoin();
  captureOccasionLink();

  return {
    announceLists,
    onSignedIn,
    onSignedOut,
    getCircles: () => state.circles.slice(),
    describeOccasionRef,
    esc
  };
})();
