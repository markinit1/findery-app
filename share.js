const params = new URLSearchParams(window.location.search);
const shareId = params.get('id');

const shareListTitle = document.getElementById('share-list-title');
const shareListDate = document.getElementById('share-list-date');
const sharePageSub = document.getElementById('share-page-sub');
const shareOwnerBanner = document.getElementById('share-owner-banner');
const shareLoading = document.getElementById('share-loading');
const shareError = document.getElementById('share-error');
const shareGrid = document.getElementById('share-grid');
const sharePage = document.getElementById('share-page');
const sharePageHeader = document.getElementById('share-page-header');
const sharePageBack = document.getElementById('share-page-back');

let claimState = {};   // itemId -> { by: "Mom" | null, mine: bool, legacy: bool }
let ownerFirstName = null;
let ownerRevealed = false;

// ===== Guests (no Findery account) =====
// A random id kept on this device lets a guest undo their own claim, and an
// optional name ("Grandma") shows the family who has the gift covered.
const GUEST_ID_KEY = 'findery-guest-id';
const GUEST_NAME_KEY = 'findery-guest-name';
const guestSheet = document.getElementById('guest-name-sheet');
const guestNameInput = document.getElementById('guest-name-input');
const shareToast = document.getElementById('share-toast');

function storageGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function storageSet(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* blocked */ } }

function getGuestId() {
  let id = storageGet(GUEST_ID_KEY);
  if (!id) {
    const bytes = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    id = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    storageSet(GUEST_ID_KEY, id);
  }
  return id;
}

// Resolves with the guest's name ('' if they skip). Only asks once per device.
function getGuestName() {
  const saved = storageGet(GUEST_NAME_KEY);
  if (saved !== null) return Promise.resolve(saved);
  return new Promise((resolve) => {
    guestNameInput.value = '';
    guestSheet.classList.remove('hidden');
    setTimeout(() => guestNameInput.focus(), 50);
    const finish = (name) => {
      guestSheet.classList.add('hidden');
      storageSet(GUEST_NAME_KEY, name);
      document.getElementById('guest-name-save').onclick = null;
      document.getElementById('guest-name-skip').onclick = null;
      resolve(name);
    };
    document.getElementById('guest-name-save').onclick = () => finish(guestNameInput.value.replace(/\s+/g, ' ').trim().slice(0, 30));
    document.getElementById('guest-name-skip').onclick = () => finish('');
    guestNameInput.onkeydown = (e) => { if (e.key === 'Enter') document.getElementById('guest-name-save').click(); };
  });
}

let toastTimer = null;
function showShareToast(text) {
  shareToast.textContent = text;
  shareToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => shareToast.classList.add('hidden'), 3200);
}
let isOwner = false;
let authToken = null;

// ===== Owner detection =====
// Visitors never sign in here. But if the list's owner opens their own link
// on a device where they're signed into Findery, we send their sign-in token
// so the server can recognize them and keep their claims hidden.
const firebaseConfig = {
  apiKey: "AIzaSyA2q3pgL0w4pzzbSG36VV9p-uE_WDnlBEI",
  authDomain: "findery-app.firebaseapp.com",
  projectId: "findery-app",
  storageBucket: "findery-app.firebasestorage.app",
  messagingSenderId: "131613744643",
  appId: "1:131613744643:web:186db4c75ced7199e33836"
};

function getSignedInToken() {
  return new Promise((resolve) => {
    try {
      firebase.initializeApp(firebaseConfig);
      const auth = firebase.auth();
      // Don't let a slow auth check hold the page up forever.
      const timer = setTimeout(() => resolve(null), 4000);
      const unsubscribe = auth.onAuthStateChanged(async (user) => {
        unsubscribe();
        clearTimeout(timer);
        if (!user) return resolve(null);
        try {
          resolve(await user.getIdToken());
        } catch (e) {
          resolve(null);
        }
      });
    } catch (err) {
      console.warn('Auth check skipped:', err);
      resolve(null);
    }
  });
}

// ID tokens last an hour; get a fresh one for longer visits.
async function freshToken() {
  try {
    const user = firebase.auth().currentUser;
    if (user) authToken = await user.getIdToken();
  } catch (e) { /* keep the old one */ }
  return authToken;
}

function authHeaders() {
  return authToken ? { Authorization: `Bearer ${authToken}` } : {};
}

async function init() {
  if (!shareId) {
    showError('no list id in the link');
    return;
  }

  // Tracks which step we're on, so an error message can say where it failed.
  let stage = 'checking sign-in';
  try {
    authToken = await getSignedInToken();

    stage = 'loading the list';
    const [listRes, claimsRes] = await Promise.all([
      fetch(`/.netlify/functions/get-shared-list?id=${encodeURIComponent(shareId)}`, { headers: authHeaders() }),
      fetch(`/.netlify/functions/get-shared-list-claims?id=${encodeURIComponent(shareId)}${authToken ? '' : `&guestId=${encodeURIComponent(getGuestId())}`}`, { headers: authHeaders() })
    ]);

    stage = `reading the list (status ${listRes.status})`;
    const listData = await listRes.json();
    stage = `reading claims (status ${claimsRes.status})`;
    const claimsData = await claimsRes.json();

    if (!listData.success) {
      showError(`server said: ${listData.reason || 'unknown'}`);
      return;
    }

    stage = 'showing the list';
    showBackLink();
    isOwner = !!listData.isOwner;
    ownerFirstName = listData.ownerName || null;
    renderOwnerSizes(listData.ownerSizes || {});
    // The owner only ever gets back gifts that are already revealed.
    claimState = claimsData.success ? normalizeClaims(claimsData.claims || {}) : {};
    ownerRevealed = !!claimsData.revealed;
    hideClaimed = !!(claimsData.success && claimsData.hideClaimed);
    render(listData.listName, listData.eventDate, listData.items);
    applyHiding();
    applyTheme(listData.theme);
  } catch (err) {
    console.error('Error loading shared list:', err);
    showError(`${stage}: ${err && err.message ? err.message : err}`);
  }
}

// Signed-in Findery users (e.g. family opening a list from a circle) get a
// way back into the app. Visitors from a public link don't need one.
function showBackLink() {
  if (authToken && sharePageBack) {
    // Came from a circle or occasion: go back there, not to the home page.
    const back = new URLSearchParams(window.location.search).get('back');
    if (back === 'people') {
      sharePageBack.href = '/?people=1';
      sharePageBack.textContent = '\u2190 Back to People';
    } else if (back && /^circle=[\w-]+(&occasion=[\w-]+)?$/.test(back)) {
      sharePageBack.href = `/?${back}`;
      sharePageBack.textContent = back.includes('occasion=') ? '\u2190 Back to the occasion' : '\u2190 Back to the circle';
    }
    sharePageBack.classList.remove('hidden');
  }
}

function applyTheme(theme) {
  if (!window.FinderyDecor || !theme || theme === 'classic') return;
  if (theme === 'christmas') sharePage.classList.add('has-snow');
  window.FinderyDecor.decorate(sharePageHeader, theme, { snowHost: sharePage });
}

function showError(detail) {
  shareLoading.classList.add('hidden');
  shareError.classList.remove('hidden');
  shareListTitle.textContent = 'List not found';
  // Small diagnostic line so a failure can be reported precisely.
  if (detail) {
    const info = document.createElement('p');
    info.className = 'share-status';
    info.style.fontSize = '0.75rem';
    info.style.paddingTop = '0';
    info.textContent = `Details: ${detail}`;
    shareError.insertAdjacentElement('afterend', info);
  }
}

// "2026-12-25" -> "December 25, 2026", without time-zone day shifts.
function formatEventDate(ymd) {
  const [y, m, d] = String(ymd || '').split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric'
  });
}

function render(listName, eventDate, items) {
  shareListTitle.textContent = listName;
  document.title = `${listName} — Findery`;
  shareLoading.classList.add('hidden');

  const dateText = formatEventDate(eventDate);
  if (dateText) {
    shareListDate.textContent = dateText;
    shareListDate.classList.remove('hidden');
  }

  if (!isOwner) {
    const whose = ownerFirstName || 'they';
    sharePageSub.textContent = `Tap \u201cI'll get this\u201d on anything you're buying so nobody doubles up. ${ownerFirstName ? whose + ' won\u2019t' : 'They won\u2019t'} see who claimed what.`;
  }

  if (isOwner) {
    sharePageSub.classList.add('hidden');
    if (ownerRevealed) {
      shareOwnerBanner.textContent = 'Gifts revealed. Here\u2019s who got you what.';
    }
    shareOwnerBanner.classList.remove('hidden');
  }

  if (!items.length) {
    shareError.textContent = 'This list is empty.';
    shareError.classList.remove('hidden');
    return;
  }

  shareGrid.innerHTML = '';
  items.forEach(item => shareGrid.appendChild(buildShareCard(item)));
  shareGrid.classList.remove('hidden');
  loadTalkCounts();
  setupListChat(items);
}

// ===== "My sizes" card (Drop 16) =====
const SIZE_LABELS = { shirt: 'Shirt', pants: 'Pants', shoe: 'Shoe', hat: 'Hat', ring: 'Ring', other: 'Other' };
function renderOwnerSizes(sizes) {
  const existing = document.getElementById('owner-sizes');
  if (existing) existing.remove();
  const keys = Object.keys(SIZE_LABELS).filter(k => sizes[k]);
  if (!keys.length || isOwner) return;
  const box = document.createElement('div');
  box.id = 'owner-sizes';
  box.className = 'owner-sizes';
  const title = document.createElement('p');
  title.className = 'owner-sizes-title';
  title.textContent = `\u{1F4CF} ${ownerFirstName || 'Their'}\u2019s sizes`;
  box.appendChild(title);
  const grid = document.createElement('div');
  grid.className = 'owner-sizes-grid';
  keys.forEach(k => {
    const cell = document.createElement('div');
    const label = document.createElement('span');
    label.className = 'owner-sizes-label';
    label.textContent = SIZE_LABELS[k];
    const val = document.createElement('span');
    val.className = 'owner-sizes-value';
    val.textContent = sizes[k];
    cell.appendChild(label);
    cell.appendChild(val);
    grid.appendChild(cell);
  });
  box.appendChild(grid);
  const content = document.getElementById('share-content');
  content.insertBefore(box, document.getElementById('chat-bar'));
}

// ===== Givers' chat for the whole list (Drop 14) =====
const chatBar = document.getElementById('chat-bar');
const chatBarSub = document.getElementById('chat-bar-sub');
const chatSheet = document.getElementById('chat-sheet');
const chatList = document.getElementById('chat-list');
const chatItemSelect = document.getElementById('chat-item');
const chatText = document.getElementById('chat-text');
const chatSend = document.getElementById('chat-send');
let chatTimer = null;

function chatUrl() {
  const p = new URLSearchParams({ listId: shareId });
  if (!authToken) p.set('guestId', getGuestId());
  return `/.netlify/functions/list-chat?${p.toString()}`;
}

async function refreshChatBar() {
  if (!authToken) { chatBarSub.textContent = 'Plan gifts together'; return; }
  try {
    const res = await fetch('/.netlify/functions/list-chat', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ action: 'mine' }) });
    const data = await res.json();
    const n = data.success ? (data.unreadByList || {})[shareId] || 0 : 0;
    const chat = data.success ? (data.chats || []).find(c => c.listId === shareId) : null;
    chatBar.classList.toggle('chat-bar-new', n > 0);
    chatBarSub.textContent = n ? `${n} new message${n === 1 ? '' : 's'}` : chat ? `${chat.lastBy}: ${chat.lastText}` : 'Plan gifts together';
  } catch (e) { /* leave it */ }
}

function setupListChat(items) {
  if (isOwner) return; // the owner never sees the givers' chat
  chatItemSelect.innerHTML = '<option value="">🎁 Tag an item (optional)</option>' +
    items.map(i => `<option value="${String(i.id).replace(/"/g, '&quot;')}">${String(i.name || 'Item').replace(/[<&]/g, c => c === '<' ? '&lt;' : '&amp;').slice(0, 40)}</option>`).join('');
  document.getElementById('chat-private-note').textContent = `\u{1F512} Private: ${ownerFirstName || 'they'} can\u2019t see this chat.`;
  chatBar.classList.remove('hidden');
  refreshChatBar();
  if (params.get('chat')) openListChat('');
}

function renderListChat(messages) {
  chatList.innerHTML = '';
  if (!messages.length) {
    chatList.appendChild(el('p', 'talk-empty', 'No messages yet. Say who\u2019s getting what, or plan to split a bigger gift.'));
    return;
  }
  messages.forEach(m => {
    const row = el('div', 'talk-msg' + (m.mine ? ' talk-msg-mine' : ''));
    row.appendChild(el('p', 'talk-meta', `${m.mine ? 'You' : m.by} · ${timeAgo(m.sentAtMs)}`));
    if (m.itemId) {
      const tag = el('button', 'chat-item-tag', `\u{1F381} ${m.itemName || 'Item'}`);
      tag.type = 'button';
      tag.addEventListener('click', () => {
        chatSheet.classList.add('hidden');
        const card = document.querySelector(`[data-item-card="${CSS.escape(m.itemId)}"]`);
        if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.add('card-flash'); setTimeout(() => card.classList.remove('card-flash'), 1600); }
      });
      row.appendChild(tag);
    }
    row.appendChild(el('p', 'talk-text', m.text));
    chatList.appendChild(row);
  });
  chatList.scrollTop = chatList.scrollHeight;
}

async function loadListChat() {
  try {
    const res = await fetch(chatUrl(), { headers: authHeaders() });
    const data = await res.json();
    if (!data.success) throw new Error(data.reason);
    renderListChat(data.messages || []);
  } catch (err) {
    if (!chatList.children.length) chatList.innerHTML = '<p class="talk-empty">Couldn\u2019t load the chat. Check your connection and try again.</p>';
  }
}

function openListChat(itemId) {
  chatItemSelect.value = itemId || '';
  chatList.innerHTML = '<p class="talk-empty">Loading\u2026</p>';
  chatSheet.classList.remove('hidden');
  loadListChat().then(refreshChatBar);
  clearInterval(chatTimer);
  chatTimer = setInterval(loadListChat, 15000);
}

function closeListChat() {
  chatSheet.classList.add('hidden');
  clearInterval(chatTimer);
  refreshChatBar();
}

chatBar.addEventListener('click', () => openListChat(''));
document.getElementById('chat-close').addEventListener('click', closeListChat);
chatSheet.addEventListener('click', (e) => { if (e.target === chatSheet) closeListChat(); });

chatSend.addEventListener('click', async () => {
  const text = chatText.value.trim();
  if (!text) return;
  chatSend.disabled = true;
  try {
    const res = await fetch('/.netlify/functions/list-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ action: 'send', listId: shareId, text, itemId: chatItemSelect.value || undefined, ...(await guestFields(true)) })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.reason);
    chatText.value = '';
    chatItemSelect.value = '';
    await loadListChat();
  } catch (err) {
    showShareToast('That didn\u2019t send. Check your connection and try again.');
  } finally {
    chatSend.disabled = false;
  }
});

function buildShareCard(item) {
  const card = document.createElement('div');
  card.className = 'share-card';
  card.dataset.itemCard = item.id;

  const img = document.createElement('img');
  img.className = 'share-card-image';
  img.src = (item.imageUrl || 'icons/icon-96.png').replace(/^http:\/\//i, 'https://').replace(/^\/\//, 'https://');
  img.alt = item.name;
  img.onerror = () => { img.onerror = null; img.src = 'icons/icon-96.png'; };
  card.appendChild(img);

  const body = document.createElement('div');
  body.className = 'share-card-body';

  const name = document.createElement('p');
  name.className = 'share-card-name';
  name.textContent = item.name;
  body.appendChild(name);
  if (item.priority === 'high') {
    const want = document.createElement('span');
    want.className = 'want-tag';
    want.textContent = '\u{1F534} Really wants this';
    body.appendChild(want);
  }

  const meta = document.createElement('div');
  meta.className = 'share-card-meta';
  if (typeof item.price === 'number') {
    const price = document.createElement('span');
    price.className = 'share-card-price';
    price.textContent = `$${item.price.toFixed(2)}`;
    meta.appendChild(price);
  }
  if (item.store) {
    const store = document.createElement('span');
    store.className = 'share-card-store';
    store.textContent = item.store;
    meta.appendChild(store);
  }
  body.appendChild(meta);
  const variantBits = [item.size && `Size ${item.size}`, item.color && `Color ${item.color}`].filter(Boolean);
  if (variantBits.length) {
    const v = document.createElement('div');
    v.className = 'share-card-variant';
    variantBits.forEach(t => { const chip = document.createElement('span'); chip.textContent = t; v.appendChild(chip); });
    body.appendChild(v);
  }


  if (item.url) {
    const link = document.createElement('a');
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'share-card-link';
    link.textContent = 'View item →';
    body.appendChild(link);
  }

  // The owner gets no claim button: they can't claim their own gifts,
  // and showing claim state would spoil the surprise.
  if (isOwner) {
    // Only revealed gifts ever reach the owner.
    const gift = claimState[item.id];
    if (gift) {
      const label = document.createElement('p');
      label.className = 'gift-label';
      label.textContent = gift.by ? `\ud83c\udf81 From ${gift.by}` : '\ud83c\udf81 A gift';
      body.appendChild(label);
    }
  } else {
    const claimBtn = document.createElement('button');
    claimBtn.className = 'claim-btn';
    claimBtn.dataset.itemId = item.id;
    updateClaimBtn(claimBtn, claimState[item.id]);
    claimBtn.addEventListener('click', () => toggleClaim(item.id, claimBtn));
    body.appendChild(claimBtn);

    // "Mark as given": shown on your own claim once you've handed it over.
    const givenBtn = document.createElement('button');
    givenBtn.type = 'button';
    givenBtn.className = 'given-link';
    givenBtn.textContent = 'Mark as given';
    givenBtn.addEventListener('click', () => markGiven(item.id, claimBtn, givenBtn));
    claimBtn._givenBtn = givenBtn;
    body.appendChild(givenBtn);
    updateClaimBtn(claimBtn, claimState[item.id]);
  }

  // Find it cheaper (Drop 8): signed-in viewers who aren't the owner.
  if (authToken && !isOwner && item.name) {
    const cheaperBtn = document.createElement('button');
    cheaperBtn.type = 'button';
    cheaperBtn.className = 'cheaper-link';
    cheaperBtn.textContent = '\u{1F50D} Find it cheaper';
    cheaperBtn.addEventListener('click', () => {
      window.FinderyBetterPrice.open({
        itemId: item.id,
        shareId,
        itemName: item.name,
        itemUrl: item.url || '',
        originLabel: 'the store on the list',
        getToken: freshToken
      });
    });
    body.appendChild(cheaperBtn);
  }

  const talkBtn = document.createElement('button');
  talkBtn.type = 'button';
  talkBtn.className = 'talk-link';
  talkBtn.dataset.itemId = item.id;
  talkBtn.addEventListener('click', () => openTalk(item));
  body.appendChild(talkBtn);
  updateTalkLink(talkBtn, null);

  card.appendChild(body);
  return card;
}

// Older claims were just true/false; newer ones say who and whether it's yours.
function normalizeClaims(raw) {
  const out = {};
  Object.keys(raw).forEach(id => {
    const c = raw[id];
    if (c === true) out[id] = { by: null, mine: false, legacy: true, given: false };
    else if (c && typeof c === 'object') out[id] = { by: c.by || null, mine: !!c.mine, legacy: !!c.legacy, given: !!c.given, private: !!c.private };
  });
  return out;
}

// claim: undefined (nobody), or { by, mine, legacy }
function updateClaimBtn(btn, claim) {
  btn.classList.remove('claimed', 'claimed-mine', 'claimed-other', 'claimed-given');
  btn.disabled = false;
  if (btn._givenBtn) btn._givenBtn.classList.toggle('hidden', !(claim && claim.mine && !claim.given));
  if (claim && claim.given) {
    btn.textContent = claim.mine ? '\ud83c\udf81 You gave this' : `\ud83c\udf81 ${claim.by || 'Someone'} gave this`;
    btn.classList.add('claimed', 'claimed-given');
    btn.disabled = true;
    return;
  }
  if (!claim) {
    btn.textContent = "I'll get this";
    return;
  }
  if (claim.mine) {
    btn.textContent = claim.private ? '\u2713 You\u2019re getting this (private) \u00b7 Undo' : '\u2713 You\u2019re getting this \u00b7 Undo';
    btn.classList.add('claimed', 'claimed-mine');
  } else if (claim.legacy) {
    btn.textContent = '\u2713 Claimed';
    btn.classList.add('claimed');
  } else {
    btn.textContent = claim.by ? `\u2713 ${claim.by} is getting this` : '\u2713 Someone is getting this';
    btn.classList.add('claimed', 'claimed-other');
    btn.disabled = true;
  }
}

async function markGiven(itemId, claimBtn, givenBtn) {
  const whose = ownerFirstName || 'they';
  if (!confirm(`Mark this as given? ${ownerFirstName ? whose : 'They'} will see it came from you.`)) return;
  givenBtn.disabled = true;
  try {
    const response = await fetch('/.netlify/functions/toggle-claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ shareId, itemId, given: true, ...(authToken ? {} : { guestId: getGuestId() }) })
    });
    const data = await response.json();
    if (data.success) {
      claimState[itemId] = { ...(claimState[itemId] || {}), mine: true, given: true, by: data.by || null };
      showShareToast('Marked as given.');
    } else {
      showShareToast('That didn\u2019t save. Try again.');
    }
  } catch (err) {
    showShareToast('That didn\u2019t save. Check your connection and try again.');
  } finally {
    givenBtn.disabled = false;
    updateClaimBtn(claimBtn, claimState[itemId]);
  }
}

async function toggleClaim(itemId, btn) {
  const current = claimState[itemId];
  const wantClaim = !current;
  if (current && ((!current.mine && !current.legacy) || current.given)) return;

  let guestName = null;
  let isPrivate = false;
  if (wantClaim) {
    const choice = await askClaimDetails(itemId);
    if (!choice) return;
    guestName = choice.name;
    isPrivate = choice.private;
  }

  btn.disabled = true;
  try {
    const response = await fetch('/.netlify/functions/toggle-claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        shareId,
        itemId,
        claimed: wantClaim,
        private: isPrivate,
        ...(authToken ? {} : { guestId: getGuestId(), guestName })
      })
    });
    const data = await response.json();
    if (data.success) {
      claimState[itemId] = data.claimed ? { by: data.by || null, mine: true, legacy: false, given: false, private: !!data.private } : undefined;
      if (!data.claimed) delete claimState[itemId];
      if (data.claimed) showShareToast(data.private
        ? 'Got it. The others will see someone has this one, not who.'
        : 'Got it. The rest of the family will see you\u2019ve got this one.');
    } else if (data.reason === 'already_claimed') {
      claimState[itemId] = { by: data.by || null, mine: false, legacy: false };
      showShareToast(`${data.by || 'Someone'} already claimed this one.`);
    } else if (data.reason === 'not_your_claim') {
      showShareToast('Only the person who claimed this can undo it.');
    } else {
      showShareToast('That didn\u2019t save. Check your connection and try again.');
    }
  } catch (err) {
    console.error('Error toggling claim:', err);
    showShareToast('That didn\u2019t save. Check your connection and try again.');
  } finally {
    updateClaimBtn(btn, claimState[itemId]);
    applyHiding();
  }
}

// ===== Claim sheet (Drop 17) =====
const PRIVATE_KEY = 'findery-claim-private';
function askClaimDetails(itemId) {
  const sheet = document.getElementById('claim-sheet');
  const card = document.querySelector(`[data-item-card="${CSS.escape(itemId)}"] .share-card-name`);
  document.getElementById('claim-item-name').textContent = card ? card.textContent : '';
  const guestBox = document.getElementById('claim-guest');
  const nameInput = document.getElementById('claim-name');
  const priv = document.getElementById('claim-private');
  guestBox.classList.toggle('hidden', !!authToken);
  nameInput.value = storageGet(GUEST_NAME_KEY) || '';
  priv.checked = storageGet(PRIVATE_KEY) === '1';
  document.getElementById('claim-private-help').textContent =
    `The other givers see \u201cSomeone is getting this.\u201d ${ownerFirstName || 'They'} still sees your name once gifts are revealed.`;
  sheet.classList.remove('hidden');
  return new Promise((resolve) => {
    const done = (value) => {
      sheet.classList.add('hidden');
      document.getElementById('claim-confirm').onclick = null;
      document.getElementById('claim-cancel').onclick = null;
      sheet.onclick = null;
      resolve(value);
    };
    document.getElementById('claim-confirm').onclick = () => {
      const name = nameInput.value.replace(/\s+/g, ' ').trim().slice(0, 30);
      if (!authToken) storageSet(GUEST_NAME_KEY, name);
      storageSet(PRIVATE_KEY, priv.checked ? '1' : '0');
      done({ name: authToken ? null : name, private: priv.checked });
    };
    document.getElementById('claim-cancel').onclick = () => done(null);
    sheet.onclick = (e) => { if (e.target === sheet) done(null); };
  });
}

// ===== Hide items already claimed (occasion setting, Drop 17) =====
let hideClaimed = false;
function applyHiding() {
  if (isOwner) return;
  let hidden = 0;
  document.querySelectorAll('[data-item-card]').forEach(card => {
    const c = claimState[card.dataset.itemCard];
    const hide = hideClaimed && c && !c.mine && !c.given;
    card.classList.toggle('hidden', !!hide);
    if (hide) hidden++;
  });
  let note = document.getElementById('hidden-claims-note');
  if (!hidden) { if (note) note.remove(); return; }
  if (!note) {
    note = document.createElement('p');
    note.id = 'hidden-claims-note';
    note.className = 'hidden-claims-note';
    const grid = document.getElementById('share-grid');
    grid.parentNode.insertBefore(note, grid);
  }
  note.textContent = `\u{1F648} ${hidden} item${hidden === 1 ? ' is' : 's are'} already taken and hidden while everyone shops.`;
}

init();


// ===== Questions & givers-only chat =====
const talkSheet = document.getElementById('talk-sheet');
const talkTitle = document.getElementById('talk-title');
const talkTabs = document.getElementById('talk-tabs');
const talkQList = document.getElementById('talk-q-list');
const talkAsk = document.getElementById('talk-ask');
const talkAskText = document.getElementById('talk-ask-text');
const talkAnon = document.getElementById('talk-anon');
const talkAskBtn = document.getElementById('talk-ask-btn');
const talkChatPane = document.getElementById('talk-chat');
const talkQuestionsPane = document.getElementById('talk-questions');
const talkChatList = document.getElementById('talk-chat-list');
const talkChatText = document.getElementById('talk-chat-text');
const talkChatBtn = document.getElementById('talk-chat-btn');
let talkCounts = {};
const talkToChat = document.createElement('button');
talkToChat.type = 'button';
talkToChat.className = 'link-btn talk-to-chat hidden';
talkQuestionsPane.appendChild(talkToChat);
talkToChat.addEventListener('click', () => {
  const item = talkItem;
  talkSheet.classList.add('hidden');
  openListChat(item ? item.id : '');
});
let talkItem = null;

function talkQuery(extra) {
  const params = new URLSearchParams({ shareId, ...extra });
  if (!authToken) params.set('guestId', getGuestId());
  return `/.netlify/functions/item-talk?${params.toString()}`;
}

function updateTalkLink(btn, count) {
  if (isOwner) {
    const n = count ? count.questions : 0;
    btn.textContent = n ? `\u{1F4AC} Questions (${n}${count.unanswered ? `, ${count.unanswered} new` : ''})` : '';
    btn.classList.toggle('hidden', !n);
    btn.classList.toggle('talk-link-new', !!(count && count.unanswered));
    return;
  }
  const bits = [];
  if (count && count.questions) bits.push(`${count.questions} question${count.questions === 1 ? '' : 's'}`);
  btn.textContent = count && count.questions
    ? `\u{1F4AC} ${count.questions} question${count.questions === 1 ? '' : 's'}`
    : `\u{1F4AC} Ask ${ownerFirstName || 'a question'}`;
}

async function loadTalkCounts() {
  try {
    const res = await fetch(talkQuery({}), { headers: authHeaders() });
    const data = await res.json();
    if (!data.success) return;
    talkCounts = data.counts || {};
    document.querySelectorAll('.talk-link').forEach(btn => updateTalkLink(btn, talkCounts[btn.dataset.itemId]));
  } catch (err) { /* counts are just a nicety */ }
}

function timeAgo(ms) {
  if (!ms) return '';
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function showTalkTab(tab) {
  talkTabs.querySelectorAll('.talk-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  talkQuestionsPane.classList.toggle('hidden', tab !== 'questions');
  talkChatPane.classList.toggle('hidden', tab !== 'chat');
}
talkTabs.addEventListener('click', (e) => {
  const tab = e.target.closest('.talk-tab');
  if (tab) showTalkTab(tab.dataset.tab);
});
document.getElementById('talk-close').addEventListener('click', () => talkSheet.classList.add('hidden'));
talkSheet.addEventListener('click', (e) => { if (e.target === talkSheet) talkSheet.classList.add('hidden'); });

async function openTalk(item) {
  talkItem = item;
  talkTitle.textContent = item.name;
  const owner = ownerFirstName || 'They';
  // The owner only ever sees questions; the chat tab doesn't exist for them.
  talkTabs.classList.add('hidden'); // the givers' chat now lives on the list, not each item
  talkChatPane.classList.add('hidden');
  talkToChat.classList.toggle('hidden', isOwner);
  talkToChat.textContent = `\u{1F4AC} Talk about this with the other givers`;
  talkAsk.classList.toggle('hidden', isOwner);
  document.getElementById('talk-tab-questions').textContent = isOwner ? 'Questions' : `Ask ${owner}`;
  document.getElementById('talk-private-note').textContent = `\u{1F512} Private: ${owner} can’t see this chat.`;
  talkAskText.placeholder = `Ask ${owner} something, like what size or color`;
  showTalkTab('questions');
  talkQList.innerHTML = '<p class="talk-empty">Loading…</p>';
  talkChatList.innerHTML = '';
  talkSheet.classList.remove('hidden');
  await refreshTalk();
}

async function refreshTalk() {
  if (!talkItem) return;
  try {
    const res = await fetch(talkQuery({ itemId: talkItem.id }), { headers: authHeaders() });
    const data = await res.json();
    if (!data.success) throw new Error(data.reason);
    renderQuestions(data.questions || []);
    if (!isOwner) renderChat(data.chat || []);
    const unanswered = (data.questions || []).filter(q => !q.answer).length;
    talkCounts[talkItem.id] = { questions: (data.questions || []).length, unanswered, chat: (data.chat || []).length };
    const btn = document.querySelector(`.talk-link[data-item-id="${CSS.escape(talkItem.id)}"]`);
    if (btn) updateTalkLink(btn, talkCounts[talkItem.id]);
  } catch (err) {
    talkQList.innerHTML = '<p class="talk-empty">Couldn’t load this. Check your connection and try again.</p>';
  }
}

function renderQuestions(questions) {
  talkQList.innerHTML = '';
  const owner = ownerFirstName || 'They';
  if (!questions.length) {
    talkQList.appendChild(el('p', 'talk-empty', isOwner ? 'No questions yet.' : `No questions yet. Ask ${owner} about size, color, or anything else.`));
    return;
  }
  questions.forEach(q => {
    const box = el('div', 'talk-q');
    const head = el('p', 'talk-meta', `${q.mine ? 'You' : (q.by || 'Someone')}${q.anonymous ? ' (anonymous)' : ''} asked · ${timeAgo(q.askedAtMs)}`);
    box.appendChild(head);
    box.appendChild(el('p', 'talk-text', q.text));
    if (q.answer) {
      const ans = el('div', 'talk-answer');
      ans.appendChild(el('p', 'talk-meta', `${isOwner ? 'You' : owner} answered`));
      ans.appendChild(el('p', 'talk-text', q.answer));
      box.appendChild(ans);
    } else if (isOwner) {
      const form = el('div', 'talk-answer-form');
      const input = el('textarea', 'field-input');
      input.rows = 2; input.maxLength = 500; input.placeholder = 'Your answer';
      const btn = el('button', 'btn-primary btn-small', 'Answer');
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        const text = input.value.trim();
        if (!text) return;
        btn.disabled = true;
        const ok = await postTalk({ action: 'answer', itemId: talkItem.id, questionId: q.id, text });
        btn.disabled = false;
        if (ok) refreshTalk();
      });
      form.appendChild(input);
      form.appendChild(btn);
      box.appendChild(form);
    } else {
      box.appendChild(el('p', 'talk-waiting', `Waiting for ${owner} to answer`));
    }
    talkQList.appendChild(box);
  });
}

function renderChat(messages) {
  talkChatList.innerHTML = '';
  if (!messages.length) {
    talkChatList.appendChild(el('p', 'talk-empty', 'Nothing here yet. Coordinate with the other givers, like splitting a bigger gift.'));
    return;
  }
  messages.forEach(m => {
    const row = el('div', 'talk-msg' + (m.mine ? ' talk-msg-mine' : ''));
    row.appendChild(el('p', 'talk-meta', `${m.mine ? 'You' : m.by} · ${timeAgo(m.sentAtMs)}`));
    row.appendChild(el('p', 'talk-text', m.text));
    talkChatList.appendChild(row);
  });
  talkChatList.scrollTop = talkChatList.scrollHeight;
}

async function postTalk(payload) {
  try {
    const res = await fetch('/.netlify/functions/item-talk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!data.success) {
      showShareToast(data.reason === 'empty' ? 'Type something first.' : 'That didn’t send. Try again.');
      return false;
    }
    return true;
  } catch (err) {
    showShareToast('That didn’t send. Check your connection and try again.');
    return false;
  }
}

async function guestFields(needName) {
  if (authToken) return {};
  const fields = { guestId: getGuestId() };
  if (needName) fields.guestName = await getGuestName();
  else fields.guestName = storageGet(GUEST_NAME_KEY) || '';
  return fields;
}

talkAskBtn.addEventListener('click', async () => {
  const text = talkAskText.value.trim();
  if (!text || !talkItem) return;
  const anonymous = talkAnon.checked;
  talkAskBtn.disabled = true;
  const ok = await postTalk({ action: 'ask', shareId, itemId: talkItem.id, text, anonymous, ...(await guestFields(!anonymous)) });
  talkAskBtn.disabled = false;
  if (ok) {
    talkAskText.value = '';
    talkAnon.checked = false;
    showShareToast(`Sent. ${ownerFirstName || 'They'} will get your question${anonymous ? ' without your name' : ''}.`);
    refreshTalk();
  }
});

talkChatBtn.addEventListener('click', async () => {
  const text = talkChatText.value.trim();
  if (!text || !talkItem) return;
  talkChatBtn.disabled = true;
  const ok = await postTalk({ action: 'chat', shareId, itemId: talkItem.id, text, ...(await guestFields(true)) });
  talkChatBtn.disabled = false;
  if (ok) {
    talkChatText.value = '';
    refreshTalk();
  }
});
