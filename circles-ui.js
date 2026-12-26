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
  const FRIEND_KEY = 'findery-pending-friend';

  const state = {
    circles: [],          // [{ id, name, memberCount }]
    myName: null,
    notifyFamily: true,   // users/{uid}.notifyFamily (alerts for claims and occasions)
    hasPushToken: false,  // notifications turned on for this account on some device
    friends: [],          // [{ uid, name }]
    inbox: [],            // [{ id, type, fromUid, fromName, note, item?, listId?, listName?, sentAtMs }]
    inboxUnsub: null,
    friendCode: null,
    circleMembers: {},    // uid -> name, for everyone in my circles (not me)
    chats: [],            // givers' chats I'm in: [{ listId, listName, ownerName, lastMs, lastText, lastBy, unread }]
    chatUnread: {},       // listId -> unread count
    chatUnreadTotal: 0,
    occasionUnread: {},   // "circleId/occasionId" -> unread givers' chat messages
    occasions: [],        // every occasion in my circles: [{ circleId, circleName, id, name, date, theme }]
    myOccasionRefs: new Set(),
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
      case 'not_connected': return 'You can only send to friends and people in your circles.';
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
    setActiveTab('finds');
  }

  // ---------- My sizes (Drop 16) ----------
  const SIZE_FIELDS = [
    ['shirt', 'Shirt / top', 'e.g. L, Men\u2019s M'],
    ['pants', 'Pants', 'e.g. 32x30, 10'],
    ['shoe', 'Shoe', 'e.g. 10.5 men\u2019s'],
    ['hat', 'Hat', 'e.g. L/XL, 7 3/8'],
    ['ring', 'Ring', 'e.g. 7'],
    ['other', 'Anything else', 'e.g. Gloves L, prefers earth tones']
  ];
  function sizesSummary() {
    const s = state.mySizes || {};
    return SIZE_FIELDS.filter(([k]) => s[k]).slice(0, 3).map(([k, label]) => `${label.split(' ')[0]} ${s[k]}`).join(' \u00b7 ');
  }
  function renderMySizes() {
    const s = state.mySizes || {};
    setBody(`<button type="button" class="back-link" data-act="back">\u2039 People</button>
      <h3>My sizes</h3>
      <p class="share-result-sub">Shown at the top of every list you share, so family can shop for you without asking. Leave any blank.</p>
      ${SIZE_FIELDS.map(([k, label, ph]) => `<label class="field-label" for="size-${k}">${esc(label)}</label>
        <input type="text" id="size-${k}" class="field-input" maxlength="60" placeholder="${esc(ph)}" value="${esc(s[k] || '')}" autocomplete="off">`).join('')}
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="cancel">Cancel</button>
        <button type="button" class="btn-primary btn-small" data-act="save">Save</button>
      </div>`);
    const back = () => renderList();
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="cancel"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
      const sizes = {};
      SIZE_FIELDS.forEach(([k]) => { const v = circlesBody.querySelector(`#size-${k}`).value.trim().slice(0, 60); if (v) sizes[k] = v; });
      e.currentTarget.disabled = true;
      try {
        await db.collection('users').doc(currentUser.uid).set({ sizes }, { merge: true });
        // merge keeps old keys; write the whole map so cleared ones go away
        await db.collection('users').doc(currentUser.uid).update({ sizes });
        state.mySizes = sizes;
        showToast('Sizes saved', 'They\u2019ll show on the lists you share.');
        renderList();
      } catch (err) {
        e.currentTarget.disabled = false;
        showToast("Couldn't save your sizes", 'Check your connection and try again.');
      }
    });
  }

  // ---------- Bottom tabs (Drop 15) ----------
  const tabBar = document.getElementById('tab-bar');
  function setActiveTab(tab) {
    if (!tabBar) return;
    tabBar.querySelectorAll('.tab-btn').forEach(b => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  }
  if (tabBar) tabBar.addEventListener('click', async (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn || !currentUser) return;
    if (btn.dataset.tab === 'finds') { closeModal(); return; }
    openModal();
    if (btn.dataset.tab === 'occasions') {
      await renderOccasionsTab();
    } else {
      setActiveTab('people');
      showLoading();
      await Promise.all([loadMyCircles(), loadFriends()]);
      renderList();
    }
  });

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
      state.circleMembers = {};
      snap.docs.forEach(doc => {
        const d = doc.data();
        (d.memberIds || []).forEach(id => {
          if (id !== currentUser.uid) state.circleMembers[id] = (d.members && d.members[id] && d.members[id].name) || 'Someone';
        });
      });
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
    setActiveTab('people');
    const rows = state.circles.map(c => `
      <li><button type="button" class="circle-row" data-circle="${esc(c.id)}">
        <span class="circle-row-name">${esc(c.name)}</span>
        <span class="circle-row-meta">${c.memberCount} ${c.memberCount === 1 ? 'person' : 'people'} ›</span>
      </button></li>`).join('');

    setBody(`
      <h3>People</h3>
      ${inboxHtml()}
      <p class="field-label circles-section-label" style="margin-top:6px !important">Circles</p>
      <p class="share-date-hint" style="margin-top:0">Share lists and plan occasions like Christmas together.</p>
      ${state.circles.length
        ? `<ul class="circles-ul">${rows}</ul>`
        : `<p class="circles-empty">You're not in any circles yet. Start one, then send the invite link to your family.</p>`}
      ${friendsHtml()}
      <p class="circles-myname">You appear as <strong>${esc(state.myName || '—')}</strong> · <button type="button" class="link-btn" data-act="rename">Change</button></p>
      <button type="button" class="my-sizes-row" data-act="sizes">
        <span><span class="circle-row-name">\u{1F4CF} My sizes</span>
          <span class="circle-row-meta my-sizes-summary">${esc(sizesSummary()) || 'Shown on your shared lists so family can shop without asking'}</span></span>
        <span class="occ-chev">\u203a</span>
      </button>
      <div class="alerts-row">
        <span class="alerts-row-text">Family alerts
          <small>${state.hasPushToken
            ? 'When someone claims a gift, starts an occasion, or adds a list.'
            : 'Turn on notifications with the bell button first to get these.'}</small>
        </span>
        <button type="button" class="switch" role="switch" aria-label="Family alerts" aria-checked="${state.notifyFamily ? 'true' : 'false'}" data-act="alerts"></button>
      </div>
      ${window.FinderySeason && window.FinderySeason.inSeason() ? `<div class="alerts-row">
        <span class="alerts-row-text">Holiday look
          <small>Garland, snow and a Christmas welcome until January 2. Just on this device.</small>
        </span>
        <button type="button" class="switch" role="switch" aria-label="Holiday look" aria-checked="${window.FinderySeason.enabled() ? 'true' : 'false'}" data-act="holiday"></button>
      </div>` : ''}
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="close">Close</button>
        <button type="button" class="btn-primary btn-small" data-act="new">+ New circle</button>
      </div>`);

    wireInbox();
    wireFriends();
    circlesBody.querySelectorAll('[data-circle]').forEach(btn =>
      btn.addEventListener('click', () => renderCircle(btn.dataset.circle)));
    circlesBody.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    circlesBody.querySelector('[data-act="new"]').addEventListener('click', renderCreate);
    const holidaySwitch = circlesBody.querySelector('[data-act="holiday"]');
    if (holidaySwitch) holidaySwitch.addEventListener('click', () => {
      const on = holidaySwitch.getAttribute('aria-checked') !== 'true';
      holidaySwitch.setAttribute('aria-checked', on ? 'true' : 'false');
      window.FinderySeason.setEnabled(on);
    });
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
    circlesBody.querySelector('[data-act="sizes"]').addEventListener('click', renderMySizes);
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

  // Link to a list page that remembers where you came from, so its back link
  // returns to this circle or occasion instead of your own home page.
  function listHref(listId, circleId, occasionId) {
    const back = occasionId ? `circle=${circleId}&occasion=${occasionId}` : `circle=${circleId}`;
    return `share.html?id=${encodeURIComponent(listId)}&back=${encodeURIComponent(back)}`;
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
      <li><a class="circle-row" href="${listHref(l.id, circleId)}">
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

  // Edit occasion: the starter can change the name, date and decorations.
  function renderEditOccasion(circleId, occ) {
    const theme = occ.theme || 'classic';
    setBody(`
      <button type="button" class="back-link" data-act="back">\u2039 ${esc(occ.name)}</button>
      <h3>Edit occasion</h3>
      <label class="field-label" for="occ-name">Occasion</label>
      <input type="text" id="occ-name" class="field-input" maxlength="50" value="${esc(occ.name)}">
      <label class="field-label" for="occ-date" style="margin-top:14px;">Date <span class="field-optional">(optional)</span></label>
      <input type="date" id="occ-date" class="field-input" value="${esc(occ.date || '')}">
      <label class="santa-toggle-row hidden" id="occ-fill-row" style="margin-top:12px;">
        <input type="checkbox" id="occ-fill" checked>
        <span><strong>Use this date on lists without one</strong><small>Lists in this occasion that have no date get this one, so their countdown and Reveal work. Lists that already have a date stay as they are.</small></span>
      </label>
      <label class="field-label" for="occ-theme" style="margin-top:14px;">Decorations</label>
      <select id="occ-theme" class="field-input">
        <option value="classic"${theme === 'classic' ? ' selected' : ''}>Classic</option>
        <option value="christmas"${theme === 'christmas' ? ' selected' : ''}>Christmas: garland, lights and snow</option>
        <option value="birthday"${theme === 'birthday' ? ' selected' : ''}>Birthday: bunting and confetti</option>
      </select>
      <p class="auth-error hidden" data-role="error"></p>
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="cancel">Cancel</button>
        <button type="button" class="btn-primary btn-small" data-act="save">Save</button>
      </div>`);
    const nameEl = circlesBody.querySelector('#occ-name');
    const dateEl = circlesBody.querySelector('#occ-date');
    const themeEl = circlesBody.querySelector('#occ-theme');
    const fillRow = circlesBody.querySelector('#occ-fill-row');
    const fillEl = circlesBody.querySelector('#occ-fill');
    const errEl = circlesBody.querySelector('[data-role="error"]');
    const saveBtn = circlesBody.querySelector('[data-act="save"]');
    const syncFill = () => fillRow.classList.toggle('hidden', !dateEl.value);
    dateEl.addEventListener('input', syncFill);
    dateEl.addEventListener('change', syncFill);
    syncFill();
    const back = () => renderOccasion(circleId, occ.id);
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="cancel"]').addEventListener('click', back);
    saveBtn.addEventListener('click', async () => {
      const name = nameEl.value.trim();
      if (!name) { errEl.textContent = 'The occasion needs a name.'; errEl.classList.remove('hidden'); return; }
      saveBtn.disabled = true;
      try {
        const data = await api('circles', {
          body: {
            action: 'editOccasion', circleId, occasionId: occ.id, name,
            date: dateEl.value || null, theme: themeEl.value,
            fillListDates: !!dateEl.value && fillEl.checked
          }
        });
        showToast('Occasion saved', data.filled
          ? `${data.filled} list${data.filled === 1 ? '' : 's'} now use${data.filled === 1 ? 's' : ''} this date.` : '');
        await fetchOverview(circleId);
        renderOccasion(circleId, occ.id, true);
      } catch (err) {
        errEl.textContent = friendlyError(err);
        errEl.classList.remove('hidden');
        saveBtn.disabled = false;
      }
    });
    setTimeout(() => nameEl.focus(), 50);
  }

  async function renderOccasion(circleId, occasionId, fresh) {
    setActiveTab('occasions');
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
      return theirs.map(l => {
        const unread = state.chatUnread[l.id] || 0;
        const meta = !m.isMe && typeof l.claimedCount === 'number'
          ? `${l.claimedCount} of ${l.itemCount} claimed`
          : `${l.itemCount} item${l.itemCount === 1 ? '' : 's'}`;
        return `<div class="occasion-person">
          <a class="occasion-list-row${highlight}" href="${listHref(l.id, circleId, occasionId)}">
            <span class="circle-row-name">${m.isMe ? 'Your list' : `${esc(m.name)}'s list`}${theirs.length > 1 ? ` · ${esc(l.name)}` : ''}</span>
            <span class="circle-row-meta">${meta} ›</span>
          </a>
          ${m.isMe ? '' : `<button type="button" class="occasion-chat-btn${unread ? ' has-new' : ''}" data-chat="${esc(l.id)}" data-name="${esc(m.name)}" aria-label="Givers' chat about ${esc(m.name)}'s gifts">\u{1F4AC} ${unread ? `${unread} new` : 'Chat'}</button>`}
        </div>`;
      }).join('');
    }).join('');

    const subtitle = [occ.date ? fmtDate(occ.date, true) : null, `${withList.size} of ${ov.members.length} lists added`]
      .filter(Boolean).join(' · ');

    setBody(`
      <div class="occasion-topbar">
        <button type="button" class="back-link" data-act="back">‹ Occasions</button>
        ${occ.isMine ? '<button type="button" class="occasion-edit-btn" data-act="edit-occ">\u270F\uFE0F Edit occasion</button>' : ''}
      </div>
      <div class="occasion-hero">
        <p class="occasion-hero-circle">${esc(ov.circle.name)} circle</p>
        <p class="occasion-hero-name">${esc(occ.name)}</p>
        <p class="occasion-hero-date">${esc(subtitle)}</p>
      </div>
      ${santaCardHtml(occ, ov, listsIn, circleId, occasionId)}
      <button type="button" class="shop-entry" data-act="shopping">\u{1F6CD} <span>My shopping list for ${esc(occ.name)}</span><span class="occ-chev">\u203a</span></button>
      <div class="occasion-lists">${rows}</div>
      <p class="share-date-hint occasion-hint">Tap someone's list to claim gifts, or \u{1F4AC} to plan with the other givers. They never see their own claims or chat.</p>
      ${occ.isMine ? `<div class="alerts-row occasion-setting">
          <span class="alerts-row-text">Hide claimed items while shopping
            <small>Items someone is getting disappear from everyone else\u2019s view until ${occ.date ? 'the day after' : 'you turn this off'}.</small>
          </span>
          <button type="button" class="switch" role="switch" aria-label="Hide claimed items while shopping" aria-checked="${occ.hideClaimed ? 'true' : 'false'}" data-act="hide-claimed"></button>
        </div>`
        : occ.hideClaimed ? '<p class="share-date-hint occasion-hint">\u{1F648} Items someone is already getting are hidden while everyone shops.</p>' : ''}
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="close">Close</button>
        <button type="button" class="btn-primary btn-small" data-act="add">${withList.has(me && me.uid) ? 'Add another list' : 'Add my list'}</button>
      </div>`);

    // Snow falls inside the dark banner only, not across the white card.
    if (window.FinderyDecor) {
      const hero = circlesBody.querySelector('.occasion-hero');
      window.FinderyDecor.decorate(hero, occ.theme, { snowHost: hero });
    }

    circlesBody.querySelector('[data-act="back"]').addEventListener('click', renderOccasionsTab);
    circlesBody.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    circlesBody.querySelector('[data-act="add"]').addEventListener('click', () => renderAddList(circleId, occ));
    circlesBody.querySelectorAll('[data-chat]').forEach(b => b.addEventListener('click', () =>
      openAppChat(b.dataset.chat, b.dataset.name, { circleId, occasionId })));
    circlesBody.querySelector('[data-act="shopping"]').addEventListener('click', () =>
      renderShopping({ circleId, occasionId, occasionName: occ.name }));
    const editOccBtn = circlesBody.querySelector('[data-act="edit-occ"]');
    if (editOccBtn) editOccBtn.addEventListener('click', () => renderEditOccasion(circleId, occ));
    const hideSwitch = circlesBody.querySelector('[data-act="hide-claimed"]');
    if (hideSwitch) hideSwitch.addEventListener('click', async () => {
      const next = hideSwitch.getAttribute('aria-checked') !== 'true';
      hideSwitch.setAttribute('aria-checked', next ? 'true' : 'false');
      try {
        await api('circles', { body: { action: 'occasionSettings', circleId, occasionId, hideClaimed: next } });
        occ.hideClaimed = next;
        showToast(next ? 'Claimed items are now hidden' : 'Claimed items are showing again', next ? 'Givers only see what\u2019s still open.' : '');
      } catch (err) {
        hideSwitch.setAttribute('aria-checked', next ? 'false' : 'true');
        showToast("Couldn't change that", friendlyError(err));
      }
    });
    wireSantaCard(circleId, occ);
  }

  // ---------- Occasions tab (Drop 15) ----------
  function daysUntil(ymd) {
    const [y, m, d] = String(ymd || '').split('-').map(Number);
    if (!y || !m || !d) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((new Date(y, m - 1, d) - today) / 86400000);
  }
  function whenText(o) {
    const days = daysUntil(o.date);
    if (days === null) return 'No date set';
    if (days === 0) return 'Today!';
    if (days === 1) return 'Tomorrow';
    if (days > 1) return `in ${days} days`;
    if (days === -1) return 'Yesterday';
    return fmtDate(o.date, true);
  }
  function occEmoji(o) {
    return o.theme === 'christmas' ? '\u{1F384}' : o.theme === 'birthday' ? '\u{1F382}' : '\u{1F381}';
  }
  function isUpcoming(o) {
    const days = daysUntil(o.date);
    return days === null || days >= -1;
  }

  async function loadOccasions() {
    if (!currentUser) return [];
    const out = [];
    await Promise.all(state.circles.map(async (c) => {
      try {
        const snap = await db.collection('circles').doc(c.id).collection('occasions').get();
        snap.docs.forEach(d => out.push({ circleId: c.id, circleName: c.name, id: d.id, ...d.data() }));
      } catch (err) { /* skip this circle */ }
    }));
    state.occasions = out;
    try {
      const mine = await db.collection('sharedLists').where('ownerId', '==', currentUser.uid).get();
      state.myOccasionRefs = new Set();
      mine.docs.forEach(d => (d.data().occasionRefs || []).forEach(r => state.myOccasionRefs.add(r)));
    } catch (err) { /* keep the old set */ }
    refreshHomeCard();
    return out;
  }

  function occasionRowHtml(o) {
    const unread = state.occasionUnread[`${o.circleId}/${o.id}`] || 0;
    return `<button type="button" class="occ-row" data-occ="${esc(o.id)}" data-circle="${esc(o.circleId)}">
      <span class="occ-emoji" aria-hidden="true">${occEmoji(o)}</span>
      <span class="occ-main">
        <span class="occ-name">${esc(o.name || 'Occasion')}</span>
        <span class="occ-sub">${esc(o.circleName)} · ${esc(whenText(o))}</span>
      </span>
      ${unread ? `<span class="chat-count">\u{1F4AC} ${unread}</span>` : ''}
      <span class="occ-chev" aria-hidden="true">›</span>
    </button>`;
  }

  async function renderOccasionsTab() {
    setActiveTab('occasions');
    showLoading();
    await loadMyCircles();
    await Promise.all([loadOccasions(), loadChats()]);
    const sortKey = (o) => { const d = daysUntil(o.date); return d === null ? 99999 : d; };
    const upcoming = state.occasions.filter(isUpcoming).sort((a, b) => sortKey(a) - sortKey(b));
    const past = state.occasions.filter(o => !isUpcoming(o)).sort((a, b) => sortKey(b) - sortKey(a));

    let body;
    if (!state.circles.length) {
      body = `<p class="circles-empty">Occasions like Christmas happen inside a circle, the group you share lists with. Start a circle for your family first, then start an occasion in it.</p>
        <button type="button" class="btn-primary btn-small" data-act="to-people">Start a circle</button>`;
    } else {
      body = (upcoming.length ? `<div class="occ-list">${upcoming.map(occasionRowHtml).join('')}</div>`
        : '<p class="circles-empty">No upcoming occasions. Start one, like Christmas or a birthday, and everyone in the circle can add their list.</p>') +
        `<button type="button" class="btn-ghost btn-start-occasion" data-act="start">+ Start an occasion</button>` +
        (past.length ? `<details class="occ-past"><summary>Past occasions (${past.length})</summary><div class="occ-list">${past.map(occasionRowHtml).join('')}</div></details>` : '');
    }
    setBody(`<h3>Occasions</h3>
      <p class="share-result-sub">Christmas, birthdays and more, from all your circles.</p>
      <button type="button" class="shop-entry shop-entry-main" data-act="shopping">\u{1F6CD} <span>My shopping list<small class="shop-entry-count">Everything you\u2019re getting, in one place</small></span><span class="occ-chev">\u203a</span></button>
      ${body}
      <div class="modal-actions"><button type="button" class="btn-ghost" data-act="close">Close</button></div>`);
    const q = (sel) => circlesBody.querySelector(sel);
    q('[data-act="close"]').addEventListener('click', closeModal);
    q('[data-act="shopping"]').addEventListener('click', () => renderShopping(null));
    // Show how many are left to buy once we know.
    api('shopping').then(data => {
      const el = circlesBody.querySelector('.shop-entry-count');
      if (el && data.totals.items) el.textContent = data.totals.toBuy ? `${data.totals.toBuy} to buy \u00b7 ${data.totals.items} item${data.totals.items === 1 ? '' : 's'} claimed` : `All ${data.totals.items} bought \u2713`;
    }).catch(() => {});
    const toPeople = q('[data-act="to-people"]');
    if (toPeople) toPeople.addEventListener('click', () => renderList());
    const start = q('[data-act="start"]');
    if (start) start.addEventListener('click', () => {
      if (state.circles.length === 1) { renderStartOccasion(state.circles[0].id); return; }
      setBody(`<button type="button" class="back-link" data-act="back">‹ Occasions</button>
        <h3>Which circle is it for?</h3>
        <div class="occ-list">${state.circles.map(c => `<button type="button" class="occ-row" data-pick="${esc(c.id)}"><span class="occ-main"><span class="occ-name">${esc(c.name)}</span><span class="occ-sub">${c.memberCount} people</span></span><span class="occ-chev">›</span></button>`).join('')}</div>`);
      circlesBody.querySelector('[data-act="back"]').addEventListener('click', renderOccasionsTab);
      circlesBody.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => renderStartOccasion(b.dataset.pick)));
    });
    circlesBody.querySelectorAll('[data-occ]').forEach(b => b.addEventListener('click', () => renderOccasion(b.dataset.circle, b.dataset.occ)));
  }

  // ---------- My shopping list (Drop 17) ----------
  function money(n) { return typeof n === 'number' ? '$' + n.toFixed(2) : ''; }

  async function renderShopping(scope) {
    setActiveTab('occasions');
    showLoading();
    let data;
    try {
      data = await api(scope ? `shopping?circle=${encodeURIComponent(scope.circleId)}&occasion=${encodeURIComponent(scope.occasionId)}` : 'shopping');
    } catch (err) {
      showFailure(friendlyError(err), () => renderShopping(scope));
      return;
    }
    const back = scope ? `\u2039 ${esc(scope.occasionName || 'Occasion')}` : '\u2039 Occasions';
    const t = data.totals;
    const groups = data.groups.map(g => {
      const over = typeof g.santaLimit === 'number' && g.total > g.santaLimit;
      const items = g.items.map(i => {
        const done = i.bought || i.given;
        const bits = [money(i.price), i.store, i.size && `Size ${i.size}`, i.color].filter(Boolean).map(esc).join(' \u00b7 ');
        return `<div class="shop-item${done ? ' shop-item-done' : ''}">
          <label class="shop-check">
            <input type="checkbox" data-bought="${esc(g.shareId)}|${esc(i.itemId)}" ${done ? 'checked' : ''} ${i.given ? 'disabled' : ''} aria-label="Bought ${esc(i.name)}">
          </label>
          <div class="shop-item-main">
            <p class="shop-item-name">${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">${esc(i.name)}</a>` : esc(i.name)}</p>
            ${bits ? `<p class="shop-item-meta">${bits}</p>` : ''}
            <p class="shop-item-tags">${i.given ? '<span class="shop-tag">\u{1F381} Given</span>' : i.bought ? '<span class="shop-tag shop-tag-ok">\u2713 Bought</span>' : ''}${i.private ? '<span class="shop-tag">\u{1F512} Private</span>' : ''}</p>
          </div>
          ${i.given ? '' : `<button type="button" class="link-btn shop-remove" data-remove="${esc(g.shareId)}|${esc(i.itemId)}" data-name="${esc(i.name)}">Remove</button>`}
        </div>`;
      }).join('');
      return `<section class="shop-group">
        <div class="shop-group-head">
          <p class="shop-group-name">${esc(g.ownerName)}</p>
          <p class="shop-group-total">${money(g.total)}</p>
        </div>
        <p class="shop-group-sub">${esc(g.listName)}${g.occasions.length && !scope ? ' \u00b7 ' + g.occasions.map(o => esc(o.name)).join(', ') : ''}
          ${typeof g.santaLimit === 'number' ? `<br><span class="${over ? 'shop-over' : 'shop-under'}">\u{1F385} Secret Santa limit ${money(g.santaLimit)}${over ? ' \u00b7 you\u2019re over' : ''}</span>` : ''}</p>
        ${items}
        <a class="link-btn shop-see-list" href="${g.occasions[0] ? listHref(g.shareId, g.occasions[0].circleId, g.occasions[0].occasionId) : `share.html?id=${encodeURIComponent(g.shareId)}`}">See ${esc(g.ownerName.split(' ')[0])}\u2019s list \u203a</a>
      </section>`;
    }).join('');
    setBody(`<button type="button" class="back-link" data-act="back">${back}</button>
      <h3>\u{1F6CD} My shopping list</h3>
      ${t.items ? `<p class="share-result-sub shop-summary"><strong>${t.toBuy}</strong> to buy \u00b7 ${t.bought} bought \u00b7 ${money(t.total)} total</p>
        <p class="share-date-hint" style="margin-top:0">Checking \u201cbought\u201d is just for you. Nobody else sees it.</p>${groups}`
        : `<p class="circles-empty">Nothing here yet. When you tap \u201cI\u2019ll get this\u201d on someone\u2019s list, it shows up here so you can keep track while you shop.</p>`}
      <div class="modal-actions"><button type="button" class="btn-ghost" data-act="close">Close</button></div>`);
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', () => scope ? renderOccasion(scope.circleId, scope.occasionId) : renderOccasionsTab());
    circlesBody.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    circlesBody.querySelectorAll('[data-bought]').forEach(box => box.addEventListener('change', async () => {
      const [shareId, itemId] = box.dataset.bought.split('|');
      const row = box.closest('.shop-item');
      row.classList.toggle('shop-item-done', box.checked);
      try {
        await api('toggle-claim', { body: { shareId, itemId, bought: box.checked } });
        renderShopping(scope);
      } catch (err) {
        box.checked = !box.checked;
        row.classList.toggle('shop-item-done', box.checked);
        showToast("Couldn't save that", 'Check your connection and try again.');
      }
    }));
    circlesBody.querySelectorAll('[data-remove]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm(`Take ${b.dataset.name} off your list? It opens up again for someone else to get.`)) return;
      const [shareId, itemId] = b.dataset.remove.split('|');
      try {
        await api('toggle-claim', { body: { shareId, itemId, claimed: false } });
        renderShopping(scope);
      } catch (err) {
        showToast("Couldn't remove that", 'Check your connection and try again.');
      }
    }));
  }

  // ---------- Reminder card on My Finds ----------
  const homeCard = document.getElementById('occasion-card');
  function refreshHomeCard() {
    if (!homeCard) return;
    if (!currentUser) { homeCard.classList.add('hidden'); return; }
    const soon = state.occasions
      .map(o => ({ o, days: daysUntil(o.date) }))
      .filter(x => x.days !== null && x.days >= -1 && x.days <= 60)
      .sort((a, b) => a.days - b.days)[0];
    if (!soon) { homeCard.classList.add('hidden'); return; }
    const o = soon.o;
    const ref = `${o.circleId}/${o.id}`;
    const unread = state.occasionUnread[ref] || 0;
    const hasMyList = state.myOccasionRefs.has(ref);
    const sub = unread
      ? `\u{1F4AC} ${unread} new in the givers’ chats`
      : !hasMyList
        ? 'Add your list so everyone knows what to get you'
        : `${o.circleName} · see everyone’s lists`;
    homeCard.innerHTML = `<span class="occasion-card-emoji" aria-hidden="true">${occEmoji(o)}</span>
      <span class="occasion-card-main">
        <span class="occasion-card-title">${esc(o.name || 'Occasion')} · ${esc(whenText(o))}</span>
        <span class="occasion-card-sub${unread || !hasMyList ? ' occasion-card-sub-strong' : ''}">${esc(sub)}</span>
      </span>
      <span class="occ-chev" aria-hidden="true">›</span>`;
    homeCard.dataset.circle = o.circleId;
    homeCard.dataset.occ = o.id;
    homeCard.classList.toggle('occasion-card-christmas', o.theme === 'christmas');
    homeCard.classList.remove('hidden');
  }
  if (homeCard) homeCard.addEventListener('click', () => {
    if (!homeCard.dataset.occ) return;
    openModal();
    renderOccasion(homeCard.dataset.circle, homeCard.dataset.occ);
  });

  // ---------- Givers' chat inside the occasion (Drop 15) ----------
  const chatOverlay = document.createElement('div');
  chatOverlay.className = 'modal-overlay hidden app-chat-overlay';
  chatOverlay.innerHTML = `<div class="modal-card chat-card" role="dialog" aria-modal="true">
      <div class="talk-head">
        <h3 class="app-chat-title">Givers’ chat</h3>
        <button type="button" class="talk-close" data-act="chat-close" aria-label="Close">&times;</button>
      </div>
      <p class="talk-private app-chat-private"></p>
      <div class="talk-list chat-list app-chat-list"></div>
      <div class="talk-compose">
        <select class="field-input chat-item-select app-chat-item" aria-label="About an item (optional)"><option value="">🎁 Tag an item (optional)</option></select>
        <textarea class="field-input app-chat-text" rows="2" maxlength="500" placeholder="Who’s getting what? Want to split something?"></textarea>
        <div class="talk-compose-row app-chat-row">
          <a class="link-btn app-chat-open-list" href="#">See the list ›</a>
          <button type="button" class="btn-primary btn-small app-chat-send">Send</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(chatOverlay);
  const chatQ = (sel) => chatOverlay.querySelector(sel);
  let appChat = null;   // { listId, name, circleId, occasionId, timer }

  function renderAppChatMessages(messages) {
    const box = chatQ('.app-chat-list');
    if (!messages.length) {
      box.innerHTML = `<p class="talk-empty">No messages yet. Say who’s getting what, or plan to split a bigger gift.</p>`;
      return;
    }
    box.innerHTML = messages.map(m => `<div class="talk-msg${m.mine ? ' talk-msg-mine' : ''}">
        <p class="talk-meta">${esc(m.mine ? 'You' : m.by)} · ${esc(timeAgoShort(m.sentAtMs))}</p>
        ${m.itemId ? `<span class="chat-item-tag">\u{1F381} ${esc(m.itemName || 'Item')}</span>` : ''}
        <p class="talk-text">${esc(m.text)}</p>
      </div>`).join('');
    box.scrollTop = box.scrollHeight;
  }

  function timeAgoShort(ms) {
    if (!ms) return '';
    const mins = Math.round((Date.now() - ms) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  async function loadAppChat(first) {
    if (!appChat) return;
    try {
      const data = await api(`list-chat?listId=${encodeURIComponent(appChat.listId)}`);
      if (first) {
        appChat.name = appChat.name || (data.ownerName || 'them').split(' ')[0];
        chatQ('.app-chat-title').textContent = `Gifts for ${appChat.name}`;
        chatQ('.app-chat-private').textContent = `\u{1F512} Private: ${appChat.name} can’t see this chat.`;
        chatQ('.app-chat-item').innerHTML = '<option value="">🎁 Tag an item (optional)</option>' +
          (data.items || []).map(i => `<option value="${esc(i.id)}">${esc(String(i.name).slice(0, 40))}</option>`).join('');
      }
      renderAppChatMessages(data.messages || []);
    } catch (err) {
      if (first) chatQ('.app-chat-list').innerHTML = `<p class="talk-empty">${esc(err.reason === 'owner_hidden' ? 'This is your own list, so its givers’ chat is hidden from you.' : 'Couldn’t load the chat. Check your connection and try again.')}</p>`;
    }
  }

  function openAppChat(listId, name, ctx) {
    appChat = { listId, name: name || null, circleId: ctx && ctx.circleId, occasionId: ctx && ctx.occasionId, timer: null };
    chatQ('.app-chat-title').textContent = name ? `Gifts for ${name}` : 'Givers’ chat';
    chatQ('.app-chat-private').textContent = name ? `\u{1F512} Private: ${name} can’t see this chat.` : '';
    chatQ('.app-chat-list').innerHTML = '<p class="talk-empty">Loading…</p>';
    chatQ('.app-chat-text').value = '';
    chatQ('.app-chat-open-list').href = appChat.circleId ? listHref(listId, appChat.circleId, appChat.occasionId) : `share.html?id=${encodeURIComponent(listId)}`;
    chatOverlay.classList.remove('hidden');
    loadAppChat(true);
    appChat.timer = setInterval(() => loadAppChat(false), 15000);
  }

  async function closeAppChat() {
    if (!appChat) return;
    clearInterval(appChat.timer);
    const ctx = appChat;
    appChat = null;
    chatOverlay.classList.add('hidden');
    await loadChats();
    // Refresh the occasion's unread counts if it's still showing.
    if (ctx.occasionId && !circlesModal.classList.contains('hidden') && circlesBody.querySelector('.occasion-hero')) {
      renderOccasion(ctx.circleId, ctx.occasionId, true);
    }
  }

  chatQ('[data-act="chat-close"]').addEventListener('click', closeAppChat);
  chatOverlay.addEventListener('click', (e) => { if (e.target === chatOverlay) closeAppChat(); });
  chatQ('.app-chat-send').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const text = chatQ('.app-chat-text').value.trim();
    if (!text || !appChat) return;
    btn.disabled = true;
    try {
      await api('list-chat', { body: { action: 'send', listId: appChat.listId, text, itemId: chatQ('.app-chat-item').value || undefined } });
      chatQ('.app-chat-text').value = '';
      chatQ('.app-chat-item').value = '';
      await loadAppChat(false);
    } catch (err) {
      showToast("Couldn't send that", 'Check your connection and try again.');
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- Secret Santa ----------
  function santaCardHtml(occ, ov, listsIn, circleId, occasionId) {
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
      ? `<a class="btn-primary btn-small santa-see-list" href="${listHref(theirList.id, circleId, occasionId)}">See ${esc(g.name)}'s list</a>`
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

  // ---------- Inbox (finds sent to you, list requests, shared lists) ----------
  function updateBadge() {
    const peopleDot = state.inbox.length > 0;
    circlesBtn.classList.toggle('has-dot', peopleDot);
    const pBadge = document.getElementById('tab-badge-people');
    if (pBadge) pBadge.classList.toggle('hidden', !peopleDot);
    // Unread givers' chat messages on lists that belong to an occasion.
    const occUnread = state.chats.filter(c => (c.occasionRefs || []).length).reduce((n, c) => n + (c.unread || 0), 0);
    const oBadge = document.getElementById('tab-badge-occasions');
    if (oBadge) {
      oBadge.textContent = occUnread > 9 ? '9+' : String(occUnread);
      oBadge.classList.toggle('hidden', !occUnread);
    }
    refreshHomeCard();
  }

  // ---------- Givers' chats (Drop 14) ----------
  async function loadChats() {
    if (!currentUser) return;
    try {
      const data = await api('list-chat', { body: { action: 'mine' } });
      state.chats = data.chats || [];
      state.chatUnread = data.unreadByList || {};
      state.chatUnreadTotal = data.totalUnread || 0;
      state.occasionUnread = data.unreadByOccasion || {};
    } catch (err) { /* keep what we have */ }
    updateBadge();
  }

  function chatsHtml() {
    if (!state.chats.length) return '';
    const rows = state.chats.slice(0, 8).map(c => `
      <li><a class="circle-row chat-row${c.unread ? ' chat-row-new' : ''}" href="share.html?id=${encodeURIComponent(c.listId)}&chat=1&back=people">
        <span class="circle-row-name">${esc(c.ownerName)}'s list \u00b7 ${esc(c.listName)}${c.unread ? ` <span class="chat-count">${c.unread} new</span>` : ''}</span>
        <span class="circle-row-meta chat-row-last">${esc(c.lastBy)}: ${esc(c.lastText)}</span>
      </a></li>`).join('');
    return `<p class="field-label circles-section-label" style="margin-top:4px !important">Givers\u2019 chats</p>
      <p class="share-date-hint" style="margin-top:0">Private: the person whose list it is can\u2019t see these.</p>
      <ul class="circles-ul">${rows}</ul>`;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && currentUser) loadChats();
  });

  function watchInbox() {
    if (state.inboxUnsub) state.inboxUnsub();
    state.inboxUnsub = db.collection('users').doc(currentUser.uid).collection('inbox').onSnapshot(snap => {
      state.inbox = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.sentAtMs || 0) - (a.sentAtMs || 0));
      updateBadge();
      // Refresh the People screen if it's showing.
      if (!circlesModal.classList.contains('hidden') && circlesBody.querySelector('[data-screen="people"]')) renderList();
    }, err => console.warn('inbox listener:', err.message));
  }

  async function loadInboxOnce() {
    try {
      const snap = await db.collection('users').doc(currentUser.uid).collection('inbox').get();
      state.inbox = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.sentAtMs || 0) - (a.sentAtMs || 0));
    } catch (err) { /* keep what we have */ }
    updateBadge();
  }

  async function dismissInbox(id) {
    try {
      await db.collection('users').doc(currentUser.uid).collection('inbox').doc(id).delete();
    } catch (err) { /* the listener will show the truth */ }
    state.inbox = state.inbox.filter(e => e.id !== id);
    updateBadge();
  }

  function inboxHtml() {
    if (!state.inbox.length) return '<span data-screen="people"></span>';
    const rows = state.inbox.map(e => {
      const note = e.note ? `<p class="inbox-note">\u201c${esc(e.note)}\u201d</p>` : '';
      if (e.type === 'item') {
        const it = e.item || {};
        return `<div class="inbox-row">
          ${it.imageUrl ? `<img class="inbox-thumb" src="${esc(String(it.imageUrl).replace(/^http:\/\//i, 'https://'))}" alt="">` : ''}
          <div class="inbox-main">
            <p class="inbox-title"><strong>${esc(e.fromName)}</strong> sent you <strong>${esc(it.name)}</strong></p>
            <p class="inbox-meta">${typeof it.price === 'number' ? '$' + it.price.toFixed(2) : ''}${it.store ? ' \u00b7 ' + esc(it.store) : ''}${it.url ? ` \u00b7 <a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">View</a>` : ''}</p>
            ${note}
            <div class="inbox-actions"><button type="button" class="btn-primary btn-small" data-inbox-add="${esc(e.id)}">Add to my list</button><button type="button" class="link-btn" data-inbox-dismiss="${esc(e.id)}">Dismiss</button></div>
          </div></div>`;
      }
      if (e.type === 'listRequest') {
        return `<div class="inbox-row"><div class="inbox-main">
          <p class="inbox-title"><strong>${esc(e.fromName)}</strong> would love to see your wishlist</p>${note}
          <div class="inbox-actions"><button type="button" class="btn-primary btn-small" data-inbox-share="${esc(e.id)}">Share a list</button><button type="button" class="link-btn" data-inbox-dismiss="${esc(e.id)}">Dismiss</button></div>
        </div></div>`;
      }
      if (e.type === 'list') {
        return `<div class="inbox-row"><div class="inbox-main">
          <p class="inbox-title"><strong>${esc(e.fromName)}</strong> shared a list: <strong>${esc(e.listName)}</strong></p>${note}
          <div class="inbox-actions"><a class="btn-primary btn-small" href="share.html?id=${encodeURIComponent(e.listId)}">Open list</a><button type="button" class="link-btn" data-inbox-dismiss="${esc(e.id)}">Dismiss</button></div>
        </div></div>`;
      }
      return '';
    }).join('');
    return `<div data-screen="people"></div><p class="field-label circles-section-label" style="margin-top:4px !important">Inbox</p><div class="inbox-list">${rows}</div>`;
  }

  function wireInbox() {
    circlesBody.querySelectorAll('[data-inbox-dismiss]').forEach(b => b.addEventListener('click', async () => {
      await dismissInbox(b.dataset.inboxDismiss);
      renderList();
    }));
    circlesBody.querySelectorAll('[data-inbox-add]').forEach(b => b.addEventListener('click', () => {
      const entry = state.inbox.find(e => e.id === b.dataset.inboxAdd);
      if (entry) renderAddSentItem(entry);
    }));
    circlesBody.querySelectorAll('[data-inbox-share]').forEach(b => b.addEventListener('click', () => {
      const entry = state.inbox.find(e => e.id === b.dataset.inboxShare);
      if (entry) renderPickListToShare(entry.fromUid, entry.fromName, entry.id);
    }));
  }

  function renderAddSentItem(entry) {
    const it = entry.item || {};
    const cats = (typeof userCategories !== 'undefined' && userCategories.length) ? userCategories : ['Uncategorized'];
    setBody(`
      <button type="button" class="back-link" data-act="back">\u2039 People</button>
      <h3>Add ${esc(it.name)} to your list</h3>
      <p class="share-result-sub">From ${esc(entry.fromName)}. You can edit the details afterwards.</p>
      <label class="field-label" for="sent-cat">Category</label>
      <select id="sent-cat" class="field-input">${cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="back2">Cancel</button>
        <button type="button" class="btn-primary btn-small" data-act="add">Add to my list</button>
      </div>`);
    const back = () => renderList();
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="back2"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="add"]').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try {
        await db.collection('users').doc(currentUser.uid).collection('items').add({
          name: it.name || 'A find',
          price: typeof it.price === 'number' ? it.price : null,
          store: it.store || '',
          url: it.url || '',
          imageUrl: String(it.imageUrl || '').replace(/^http:\/\//i, 'https://'),
          category: circlesBody.querySelector('#sent-cat').value || 'Uncategorized',
          notes: `Sent by ${entry.fromName}${entry.note ? ': ' + entry.note : ''}`,
          purchased: false,
          createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        await dismissInbox(entry.id);
        showToast('Added to your list', it.name || '');
        renderList();
      } catch (err) {
        e.currentTarget.disabled = false;
        showToast("Couldn't add that", 'Check your connection and try again.');
      }
    });
  }

  async function renderPickListToShare(toUid, toName, inboxId) {
    showLoading();
    let mine = [];
    try {
      const snap = await db.collection('sharedLists').where('ownerId', '==', currentUser.uid).get();
      mine = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    } catch (err) { /* empty list below */ }
    setBody(`
      <button type="button" class="back-link" data-act="back">\u2039 People</button>
      <h3>Share a list with ${esc(toName)}</h3>
      ${mine.length
        ? `<div class="pick-list">${mine.map((l, i) => `<label class="pick-row"><input type="radio" name="pick-share" value="${esc(l.id)}" ${i === 0 ? 'checked' : ''}><span><span class="circle-row-name">${esc(l.name || 'Untitled list')}</span><span class="circle-row-meta">${(l.itemIds || []).length} items</span></span></label>`).join('')}</div>
           <label class="field-label" for="share-note">Note <span class="field-optional">(optional)</span></label>
           <input type="text" id="share-note" class="field-input" maxlength="200" placeholder="Here's my birthday list!">`
        : '<p class="circles-empty">You don\u2019t have any lists yet. Make one from the Shared lists button first.</p>'}
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="cancel">Cancel</button>
        ${mine.length ? '<button type="button" class="btn-primary btn-small" data-act="send">Share</button>' : ''}
      </div>`);
    const back = () => renderList();
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="cancel"]').addEventListener('click', back);
    const send = circlesBody.querySelector('[data-act="send"]');
    if (send) send.addEventListener('click', async () => {
      const picked = circlesBody.querySelector('input[name="pick-share"]:checked');
      if (!picked) return;
      send.disabled = true;
      try {
        await api('friends', { body: { action: 'sendList', to: toUid, listId: picked.value, note: circlesBody.querySelector('#share-note').value } });
        if (inboxId) await dismissInbox(inboxId);
        showToast(`Shared with ${toName}`, '');
        renderList();
      } catch (err) {
        send.disabled = false;
        showToast("Couldn't share that", friendlyError(err));
      }
    });
  }

  // ---------- Friends ----------
  async function loadFriends() {
    try {
      const snap = await db.collection('users').doc(currentUser.uid).collection('friends').get();
      state.friends = snap.docs.map(d => ({ uid: d.id, name: d.data().name || 'Friend' })).sort((a, b) => a.name.localeCompare(b.name));
    } catch (err) {
      state.friends = [];
    }
    return state.friends;
  }

  function friendsHtml() {
    const rows = state.friends.map(f => `
      <li class="friend-row">
        <span class="circle-row-name">${esc(f.name)}</span>
        <span class="friend-actions">
          <button type="button" class="link-btn" data-friend-ask="${esc(f.uid)}">Ask for list</button>
          <button type="button" class="link-btn" data-friend-share="${esc(f.uid)}">Share a list</button>
          <button type="button" class="link-btn friend-remove" data-friend-remove="${esc(f.uid)}" aria-label="Remove ${esc(f.name)}">\u2715</button>
        </span>
      </li>`).join('');
    return `
      <p class="field-label circles-section-label">Friends</p>
      ${state.friends.length ? `<ul class="circles-ul">${rows}</ul>` : '<p class="circles-empty">Add friends to send each other finds and share lists, even outside a circle.</p>'}
      <button type="button" class="btn-ghost btn-start-occasion" data-act="add-friend">+ Add a friend</button>`;
  }

  function wireFriends() {
    const byUid = (uid) => state.friends.find(f => f.uid === uid);
    circlesBody.querySelector('[data-act="add-friend"]').addEventListener('click', renderAddFriend);
    circlesBody.querySelectorAll('[data-friend-ask]').forEach(b => b.addEventListener('click', () => {
      const f = byUid(b.dataset.friendAsk);
      if (f) renderAskForList(f);
    }));
    circlesBody.querySelectorAll('[data-friend-share]').forEach(b => b.addEventListener('click', () => {
      const f = byUid(b.dataset.friendShare);
      if (f) renderPickListToShare(f.uid, f.name, null);
    }));
    circlesBody.querySelectorAll('[data-friend-remove]').forEach(b => b.addEventListener('click', async () => {
      const f = byUid(b.dataset.friendRemove);
      if (!f || !confirm(`Remove ${f.name} as a friend?`)) return;
      try {
        await api('friends', { body: { action: 'remove', uid: f.uid } });
        await loadFriends();
        renderList();
      } catch (err) {
        showToast("Couldn't remove that friend", friendlyError(err));
      }
    }));
  }

  function friendUrl(code) {
    return `${window.location.origin}/?friend=${encodeURIComponent(code)}`;
  }

  async function renderAddFriend() {
    showLoading();
    try {
      if (!state.friendCode) state.friendCode = (await api('friends', { body: { action: 'myCode' } })).code;
    } catch (err) {
      showFailure(friendlyError(err), renderList);
      return;
    }
    const friendIds = new Set(state.friends.map(f => f.uid));
    const suggestions = Object.keys(state.circleMembers).filter(uid => !friendIds.has(uid))
      .map(uid => ({ uid, name: state.circleMembers[uid] })).sort((a, b) => a.name.localeCompare(b.name));
    setBody(`
      <button type="button" class="back-link" data-act="back">\u2039 People</button>
      <h3>Add a friend</h3>
      <div class="invite-box">
        <p class="field-label">Your friend link</p>
        <p class="share-date-hint" style="margin-top:0">Send it to someone on Findery. When they open it, you're friends.</p>
        <div class="share-link-row">
          <input type="text" class="field-input" readonly value="${esc(friendUrl(state.friendCode))}">
          <button type="button" class="btn-parse" data-act="copy">Copy</button>
        </div>
        <div class="invite-actions">
          ${navigator.share ? '<button type="button" class="link-btn" data-act="share">Send link\u2026</button>' : ''}
          <button type="button" class="link-btn" data-act="new-link">Make a new link</button>
        </div>
      </div>
      ${suggestions.length ? `<p class="field-label circles-section-label">From your circles</p>
        <ul class="circles-ul">${suggestions.map(sg => `<li class="friend-row"><span class="circle-row-name">${esc(sg.name)}</span><button type="button" class="btn-ghost btn-small" data-suggest="${esc(sg.uid)}">Add friend</button></li>`).join('')}</ul>` : ''}
      <div class="modal-actions"><button type="button" class="btn-ghost" data-act="done">Done</button></div>`);
    const q = (sel) => circlesBody.querySelector(sel);
    q('[data-act="back"]').addEventListener('click', renderList);
    q('[data-act="done"]').addEventListener('click', renderList);
    q('[data-act="copy"]').addEventListener('click', (e) => copyText(friendUrl(state.friendCode), e.currentTarget));
    const share = q('[data-act="share"]');
    if (share) share.addEventListener('click', () => {
      navigator.share({ title: 'Be my friend on Findery', text: 'Add me as a friend on Findery so we can share wishlists:', url: friendUrl(state.friendCode) }).catch(() => {});
    });
    q('[data-act="new-link"]').addEventListener('click', async () => {
      if (!confirm('Make a new friend link? The old one will stop working.')) return;
      try {
        state.friendCode = (await api('friends', { body: { action: 'newCode' } })).code;
        renderAddFriend();
      } catch (err) {
        showToast("Couldn't make a new link", friendlyError(err));
      }
    });
    circlesBody.querySelectorAll('[data-suggest]').forEach(b => b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        const data = await api('friends', { body: { action: 'addDirect', uid: b.dataset.suggest } });
        await loadFriends();
        b.textContent = 'Added \u2713';
        showToast(`You and ${data.friend.name} are now friends`, '');
      } catch (err) {
        b.disabled = false;
        showToast("Couldn't add that friend", friendlyError(err));
      }
    }));
  }

  function renderAskForList(friend) {
    setBody(`
      <button type="button" class="back-link" data-act="back">\u2039 People</button>
      <h3>Ask ${esc(friend.name)} for their list</h3>
      <p class="share-result-sub">${esc(friend.name)} gets a notification and can pick a list to share with you.</p>
      <label class="field-label" for="ask-note">Note <span class="field-optional">(optional)</span></label>
      <input type="text" id="ask-note" class="field-input" maxlength="200" placeholder="Your birthday's coming up!">
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="cancel">Cancel</button>
        <button type="button" class="btn-primary btn-small" data-act="send">Send request</button>
      </div>`);
    const back = () => renderList();
    circlesBody.querySelector('[data-act="back"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="cancel"]').addEventListener('click', back);
    circlesBody.querySelector('[data-act="send"]').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try {
        await api('friends', { body: { action: 'requestList', to: friend.uid, note: circlesBody.querySelector('#ask-note').value } });
        showToast(`Asked ${friend.name}`, 'You\u2019ll get a notification when they share a list.');
        renderList();
      } catch (err) {
        e.currentTarget.disabled = false;
        showToast("Couldn't send that", friendlyError(err));
      }
    });
  }

  // "Send to…" from an item: friends plus everyone in your circles.
  async function openSendItem(item) {
    openModal();
    showLoading();
    await Promise.all([loadFriends(), loadMyCircles()]);
    const people = new Map();
    state.friends.forEach(f => people.set(f.uid, f.name));
    Object.keys(state.circleMembers).forEach(uid => { if (!people.has(uid)) people.set(uid, state.circleMembers[uid]); });
    const list = Array.from(people, ([uid, name]) => ({ uid, name })).sort((a, b) => a.name.localeCompare(b.name));
    setBody(`
      <h3>Send ${esc(item.name)}</h3>
      ${list.length
        ? `<p class="share-result-sub">They can add it to their own list.</p>
           <div class="pick-list">${list.map((pp, i) => `<label class="pick-row"><input type="radio" name="send-to" value="${esc(pp.uid)}" ${i === 0 ? 'checked' : ''}><span class="circle-row-name">${esc(pp.name)}</span></label>`).join('')}</div>
           <label class="field-label" for="send-note">Note <span class="field-optional">(optional)</span></label>
           <input type="text" id="send-note" class="field-input" maxlength="200" placeholder="Thought of you!">`
        : '<p class="circles-empty">Add a friend or join a circle first, then you can send finds to them.</p>'}
      <div class="modal-actions modal-actions-split">
        <button type="button" class="btn-ghost" data-act="cancel">Cancel</button>
        ${list.length ? '<button type="button" class="btn-primary btn-small" data-act="send">Send</button>' : '<button type="button" class="btn-primary btn-small" data-act="people">Add a friend</button>'}
      </div>`);
    circlesBody.querySelector('[data-act="cancel"]').addEventListener('click', closeModal);
    const toPeople = circlesBody.querySelector('[data-act="people"]');
    if (toPeople) toPeople.addEventListener('click', renderAddFriend);
    const send = circlesBody.querySelector('[data-act="send"]');
    if (send) send.addEventListener('click', async () => {
      const picked = circlesBody.querySelector('input[name="send-to"]:checked');
      if (!picked) return;
      send.disabled = true;
      try {
        await api('friends', { body: { action: 'sendItem', to: picked.value, itemId: item.id, note: circlesBody.querySelector('#send-note').value } });
        showToast(`Sent to ${people.get(picked.value)}`, item.name);
        closeModal();
      } catch (err) {
        send.disabled = false;
        showToast("Couldn't send that", friendlyError(err));
      }
    });
  }

  // Friend links: /?friend=CODE, remembered until signed in.
  function captureFriendLink() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('friend');
    const openPeople = params.get('inbox') || params.get('people');
    if (code) { try { localStorage.setItem(FRIEND_KEY, code); } catch (e) { /* ignore */ } }
    if (openPeople) { try { sessionStorage.setItem('findery-open-people', '1'); } catch (e) { /* ignore */ } }
    if (code || openPeople) {
      ['friend', 'inbox', 'people'].forEach(k => params.delete(k));
      const rest = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
    }
    let pending = null;
    try { pending = localStorage.getItem(FRIEND_KEY); } catch (e) { pending = code; }
    if (pending && authJoinNote) {
      authJoinNote.textContent = 'Someone sent you their Findery friend link. Sign in or create an account to connect.';
      authJoinNote.classList.remove('hidden');
    }
  }

  async function handlePendingFriend() {
    let code = null;
    try { code = localStorage.getItem(FRIEND_KEY); } catch (e) { code = null; }
    let openPeople = false;
    try { openPeople = sessionStorage.getItem('findery-open-people') === '1'; sessionStorage.removeItem('findery-open-people'); } catch (e) { /* ignore */ }
    if (code) {
      try { localStorage.removeItem(FRIEND_KEY); } catch (e) { /* ignore */ }
      try {
        const data = await api('friends', { body: { action: 'addByCode', code } });
        await loadFriends();
        showToast(data.already ? `You're already friends with ${data.friend.name}` : `You and ${data.friend.name} are now friends`, '');
        openPeople = true;
      } catch (err) {
        showToast("Couldn't add that friend", err.reason === 'self' ? 'That\u2019s your own friend link.' : 'That friend link isn\u2019t working anymore. Ask for a new one.');
      }
    }
    if (openPeople) {
      openModal();
      renderList();
    }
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
    if (circle) {
      try { sessionStorage.setItem(OPEN_KEY, JSON.stringify({ circle, occasion: occasion || null, chat: params.get('chat') || null })); } catch (e) { /* ignore */ }
      params.delete('circle');
      params.delete('occasion');
      params.delete('chat');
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
    if (target.occasion) {
      await renderOccasion(target.circle, target.occasion);
      if (target.chat) openAppChat(target.chat, null, { circleId: target.circle, occasionId: target.occasion });
    } else {
      await renderCircle(target.circle);
    }
  }

  // ---------- hooks used by app.js ----------
  async function onSignedIn() {
    try {
      const userDoc = await db.collection('users').doc(currentUser.uid).get();
      const u = userDoc.exists ? userDoc.data() : {};
      state.myName = u.displayName || null;
      state.notifyFamily = u.notifyFamily !== false;
      state.mySizes = (u.sizes && typeof u.sizes === 'object') ? u.sizes : {};
      state.hasPushToken = !!u.fcmToken;
    } catch (err) {
      state.myName = null;
    }
    if (!state.myName) await askForName(true);
    await Promise.all([loadMyCircles(), loadFriends(), loadInboxOnce(), loadChats()]);
    await loadOccasions();
    watchInbox();
    await handlePendingJoin();
    await handlePendingFriend();
    await openPendingOccasion();
  }

  function onSignedOut() {
    if (state.inboxUnsub) { state.inboxUnsub(); state.inboxUnsub = null; }
    state.friends = [];
    state.inbox = [];
    state.chats = [];
    state.chatUnread = {};
    state.chatUnreadTotal = 0;
    state.occasionUnread = {};
    state.occasions = [];
    state.myOccasionRefs = new Set();
    if (homeCard) homeCard.classList.add('hidden');
    setActiveTab('finds');
    state.friendCode = null;
    updateBadge();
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
    await Promise.all([loadMyCircles(), loadFriends(), loadChats()]);
    renderList();
  });
  circlesModal.addEventListener('click', (e) => { if (e.target === circlesModal) closeModal(); });

  capturePendingJoin();
  captureOccasionLink();
  captureFriendLink();

  return {
    announceLists,
    openSendItem,
    showOccasions: () => { openModal(); renderOccasionsTab(); },
    onSignedIn,
    onSignedOut,
    getCircles: () => state.circles.slice(),
    describeOccasionRef,
    esc
  };
})();
