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
    // The owner only ever gets back gifts that are already revealed.
    claimState = claimsData.success ? normalizeClaims(claimsData.claims || {}) : {};
    ownerRevealed = !!claimsData.revealed;
    render(listData.listName, listData.eventDate, listData.items);
    applyTheme(listData.theme);
  } catch (err) {
    console.error('Error loading shared list:', err);
    showError(`${stage}: ${err && err.message ? err.message : err}`);
  }
}

// Signed-in Findery users (e.g. family opening a list from a circle) get a
// way back into the app. Visitors from a public link don't need one.
function showBackLink() {
  if (authToken && sharePageBack) sharePageBack.classList.remove('hidden');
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
}

function buildShareCard(item) {
  const card = document.createElement('div');
  card.className = 'share-card';

  const img = document.createElement('img');
  img.className = 'share-card-image';
  img.src = item.imageUrl || 'icons/icon-96.png';
  img.alt = item.name;
  img.onerror = () => { img.onerror = null; img.src = 'icons/icon-96.png'; };
  card.appendChild(img);

  const body = document.createElement('div');
  body.className = 'share-card-body';

  const name = document.createElement('p');
  name.className = 'share-card-name';
  name.textContent = item.name;
  body.appendChild(name);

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

  card.appendChild(body);
  return card;
}

// Older claims were just true/false; newer ones say who and whether it's yours.
function normalizeClaims(raw) {
  const out = {};
  Object.keys(raw).forEach(id => {
    const c = raw[id];
    if (c === true) out[id] = { by: null, mine: false, legacy: true, given: false };
    else if (c && typeof c === 'object') out[id] = { by: c.by || null, mine: !!c.mine, legacy: !!c.legacy, given: !!c.given };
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
    btn.textContent = '\u2713 You\u2019re getting this \u00b7 Undo';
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
  if (wantClaim && !authToken) {
    guestName = await getGuestName();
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
        ...(authToken ? {} : { guestId: getGuestId(), guestName })
      })
    });
    const data = await response.json();
    if (data.success) {
      claimState[itemId] = data.claimed ? { by: data.by || null, mine: true, legacy: false, given: false } : undefined;
      if (!data.claimed) delete claimState[itemId];
      if (data.claimed) showShareToast('Got it. The rest of the family will see you\u2019ve got this one.');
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
  }
}

init();
