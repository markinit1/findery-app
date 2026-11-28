const params = new URLSearchParams(window.location.search);
const shareId = params.get('id');

const shareListTitle = document.getElementById('share-list-title');
const shareListDate = document.getElementById('share-list-date');
const sharePageSub = document.getElementById('share-page-sub');
const shareOwnerBanner = document.getElementById('share-owner-banner');
const shareLoading = document.getElementById('share-loading');
const shareError = document.getElementById('share-error');
const shareGrid = document.getElementById('share-grid');

let claimState = {};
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
    showError();
    return;
  }

  try {
    authToken = await getSignedInToken();

    const [listRes, claimsRes] = await Promise.all([
      fetch(`/.netlify/functions/get-shared-list?id=${encodeURIComponent(shareId)}`, { headers: authHeaders() }),
      fetch(`/.netlify/functions/get-shared-list-claims?id=${encodeURIComponent(shareId)}`, { headers: authHeaders() })
    ]);

    const listData = await listRes.json();
    const claimsData = await claimsRes.json();

    if (!listData.success) {
      showError();
      return;
    }

    isOwner = !!listData.isOwner;
    claimState = (!isOwner && claimsData.success) ? (claimsData.claims || {}) : {};
    render(listData.listName, listData.eventDate, listData.items);
  } catch (err) {
    console.error('Error loading shared list:', err);
    showError();
  }
}

function showError() {
  shareLoading.classList.add('hidden');
  shareError.classList.remove('hidden');
  shareListTitle.textContent = 'List not found';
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

  if (isOwner) {
    sharePageSub.classList.add('hidden');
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
  img.onerror = () => { img.src = 'icons/icon-96.png'; };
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
  if (!isOwner) {
    const claimBtn = document.createElement('button');
    claimBtn.className = 'claim-btn';
    const isClaimed = !!claimState[item.id];
    updateClaimBtn(claimBtn, isClaimed);
    claimBtn.addEventListener('click', () => toggleClaim(item.id, claimBtn));
    body.appendChild(claimBtn);
  }

  card.appendChild(body);
  return card;
}

function updateClaimBtn(btn, claimed) {
  btn.textContent = claimed ? '✓ Claimed' : 'Mark as claimed';
  btn.classList.toggle('claimed', claimed);
}

async function toggleClaim(itemId, btn) {
  const newState = !btn.classList.contains('claimed');
  btn.disabled = true;

  try {
    const response = await fetch('/.netlify/functions/toggle-claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ shareId, itemId, claimed: newState })
    });
    const data = await response.json();
    if (data.success) {
      claimState[itemId] = newState;
      updateClaimBtn(btn, newState);
    }
  } catch (err) {
    console.error('Error toggling claim:', err);
  } finally {
    btn.disabled = false;
  }
}

init();
