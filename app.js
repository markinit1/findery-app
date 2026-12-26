// ===== Firebase config =====
const firebaseConfig = {
  apiKey: "AIzaSyA2q3pgL0w4pzzbSG36VV9p-uE_WDnlBEI",
  authDomain: "findery-app.firebaseapp.com",
  projectId: "findery-app",
  storageBucket: "findery-app.firebasestorage.app",
  messagingSenderId: "131613744643",
  appId: "1:131613744643:web:186db4c75ced7199e33836"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

const DEFAULT_CATEGORIES = ["Clothing", "Hunting", "RVing"];

// ===== Element refs =====
const splash = document.getElementById('splash');
const authScreen = document.getElementById('auth-screen');
const appShell = document.getElementById('app-shell');

const authForm = document.getElementById('auth-form');
const authSub = document.getElementById('auth-sub');
const authError = document.getElementById('auth-error');
const authSubmit = document.getElementById('auth-submit');
const authToggle = document.getElementById('auth-toggle');
const emailInput = document.getElementById('email');
const passwordInput = document.getElementById('password');

const categoryRail = document.getElementById('category-rail');
const logoutBtn = document.getElementById('logout-btn');
const shareListsBtn = document.getElementById('share-lists-btn');
const notifBtn = document.getElementById('notif-btn');

const VAPID_KEY = 'BPpUjAaKPDeaCFzXV2si8Hg0dNa-IsqNbydrezHKF1ewSzEuXLAaqCEdg9bHnMzHN0ZN-5tUPWokJ-mh7g58FjY';
let swRegistration = null;

const sharedListsModal = document.getElementById('shared-lists-modal');
const sharePanelList = document.getElementById('share-panel-list');
const sharePanelCreate = document.getElementById('share-panel-create');
const sharePanelResult = document.getElementById('share-panel-result');
const sharedListsUl = document.getElementById('shared-lists-ul');
const sharePanelReveal = document.getElementById('share-panel-reveal');
const revealHeading = document.getElementById('reveal-heading');
const revealSub = document.getElementById('reveal-sub');
const revealUl = document.getElementById('reveal-ul');

// Today in the family's time zone, "YYYY-MM-DD". Reveal opens the day after
// a list's event date (the server checks this too).
function todayPacificYmd() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date());
  const get = (t) => parts.find(p => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function dayAfter(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
}

async function openReveal(listId, listName) {
  revealHeading.textContent = `Your gifts: ${listName}`;
  revealSub.textContent = 'Opening\u2026';
  revealUl.innerHTML = '';
  showSharePanel('reveal');
  try {
    const data = await callGifts('reveal', { listId });
    revealUl.innerHTML = '';
    if (!data.gifts.length) {
      revealSub.textContent = 'Nobody claimed anything on this list through Findery. You can still mark gifts as received from each item.';
      return;
    }
    revealSub.textContent = 'Here\u2019s who got you what. These are now marked Received on your list.';
    data.gifts.forEach(g => {
      const li = document.createElement('li');
      const nameEl = document.createElement('span');
      nameEl.className = 'reveal-item';
      nameEl.textContent = g.name;
      const fromEl = document.createElement('span');
      fromEl.className = 'reveal-from';
      fromEl.textContent = g.from ? `from ${g.from}` : 'a gift';
      li.appendChild(nameEl);
      li.appendChild(fromEl);
      revealUl.appendChild(li);
    });
  } catch (err) {
    revealSub.textContent = err.reason === 'too_early'
      ? 'Not yet! Reveal opens the day after the event.'
      : 'Couldn\u2019t open your gifts. Check your connection and try again.';
  }
}
document.getElementById('reveal-done').addEventListener('click', async () => {
  showSharePanel('list');
  await loadSharedLists();
});
const sharedListsEmpty = document.getElementById('shared-lists-empty');
const sharePanelListClose = document.getElementById('share-panel-list-close');
const shareNewBtn = document.getElementById('share-new-btn');
const shareListNameInput = document.getElementById('share-list-name');
const shareListDateInput = document.getElementById('share-list-date');
const shareListDateClear = document.getElementById('share-list-date-clear');
const shareCreateHeading = document.getElementById('share-create-heading');
let editingShareId = null; // null = creating a new list; otherwise the list being edited
const shareWithSection = document.getElementById('share-with-section');
const shareWithCircles = document.getElementById('share-with-circles');
const shareOccasionTags = document.getElementById('share-occasion-tags');
// Occasions this list belongs to while the editor is open ("circleId/occasionId").
let editorOccasionRefs = [];
const shareItemChecklist = document.getElementById('share-item-checklist');
const shareCreateCancel = document.getElementById('share-create-cancel');
const shareCreateConfirm = document.getElementById('share-create-confirm');
const shareResultLink = document.getElementById('share-result-link');
const shareCopyLinkBtn = document.getElementById('share-copy-link-btn');
const shareResultDone = document.getElementById('share-result-done');

const emptyState = document.getElementById('empty-state');
const emptyHeading = document.getElementById('empty-heading');
const emptySub = document.getElementById('empty-sub');
const emptyAddBtn = document.getElementById('empty-add-btn');
const itemGrid = document.getElementById('item-grid');
const fabAdd = document.getElementById('fab-add');

const sortSelect = document.getElementById('sort-select');
const storeSelect = document.getElementById('store-select');

const priceHistorySection = document.getElementById('price-history-section');
const priceHistoryChart = document.getElementById('price-history-chart');
const priceHistoryList = document.getElementById('price-history-list');

const categoryModal = document.getElementById('category-modal');
const newCategoryInput = document.getElementById('new-category-input');
const categoryCancel = document.getElementById('category-cancel');
const categorySave = document.getElementById('category-save');

const itemModal = document.getElementById('item-modal');
const itemModalHeading = document.getElementById('item-modal-heading');
const priceCheckStatus = document.getElementById('price-check-status');
const checkPriceNowBtn = document.getElementById('check-price-now-btn');
const itemForm = document.getElementById('item-form');
const itemNameInput = document.getElementById('item-name');
const itemPriceInput = document.getElementById('item-price');
const itemStoreInput = document.getElementById('item-store');
const itemSizeInput = document.getElementById('item-size');
const itemColorInput = document.getElementById('item-color');
const itemUrlInput = document.getElementById('item-url');
const itemImageInput = document.getElementById('item-image');
const itemCategorySelect = document.getElementById('item-category');
const itemNotesInput = document.getElementById('item-notes');
const itemCancelBtn = document.getElementById('item-cancel');
const itemDeleteBtn = document.getElementById('item-delete-btn');
const itemSaveBtn = document.getElementById('item-save-btn');

const photoUploadBtn = document.getElementById('photo-upload-btn');
const photoFileInput = document.getElementById('photo-file-input');
const imagePreviewWrap = document.getElementById('image-preview-wrap');
const imagePreview = document.getElementById('image-preview');
const imageRemoveBtn = document.getElementById('image-remove-btn');

const parseUrlInput = document.getElementById('parse-url-input');
const parseUrlBtn = document.getElementById('parse-url-btn');
const parseStatus = document.getElementById('parse-status');

let isSignupMode = false;
let currentUser = null;
let userCategories = [];
let activeCategory = 'All';
// Priority first by default (Drop 17); remembered per device.
let sortOrder = (() => { try { return localStorage.getItem('findery-sort') || 'priority'; } catch (e) { return 'priority'; } })();
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };
function priorityOf(item) { return PRIORITY_RANK[item.priority] !== undefined ? item.priority : 'medium'; }
// "wishlist" = still wanted; "got" = bought yourself or received as a gift.
let listView = (() => { try { return localStorage.getItem('findery-view') === 'got' ? 'got' : 'wishlist'; } catch (e) { return 'wishlist'; } })();
let storeFilter = 'All';
let allItems = [];
let editingItemId = null;
let itemsUnsubscribe = null;

// ===== Splash =====
// Splash auto-hides via CSS animation; also force-hide after timeout as a safety net.
setTimeout(() => splash.classList.add('hidden'), 2600);

// ===== Auth mode toggle =====
authToggle.addEventListener('click', () => {
  isSignupMode = !isSignupMode;
  authError.classList.add('hidden');
  if (isSignupMode) {
    authSub.textContent = "Start your collection";
    authSubmit.textContent = "Create account";
    authToggle.innerHTML = 'Already have an account? <span>Sign in</span>';
  } else {
    authSub.textContent = "Sign in to your collection";
    authSubmit.textContent = "Sign in";
    authToggle.innerHTML = "Don't have an account? <span>Create one</span>";
  }
});

// ===== Auth submit =====
authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  authError.classList.add('hidden');
  authSubmit.disabled = true;

  const email = emailInput.value.trim();
  const password = passwordInput.value;

  try {
    if (isSignupMode) {
      const cred = await auth.createUserWithEmailAndPassword(email, password);
      await db.collection('users').doc(cred.user.uid).set({
        email,
        categories: DEFAULT_CATEGORIES,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    } else {
      await auth.signInWithEmailAndPassword(email, password);
    }
  } catch (err) {
    authError.textContent = friendlyAuthError(err.code);
    authError.classList.remove('hidden');
  } finally {
    authSubmit.disabled = false;
  }
});

function friendlyAuthError(code) {
  switch (code) {
    case 'auth/email-already-in-use': return "That email's already registered. Try signing in instead.";
    case 'auth/invalid-email': return "That email address doesn't look right.";
    case 'auth/weak-password': return "Password should be at least 6 characters.";
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-credential': return "Incorrect email or password.";
    default: return "Something went wrong. Please try again.";
  }
}

// ===== Logout =====
logoutBtn.addEventListener('click', () => auth.signOut());

// ===== Auth state observer =====
auth.onAuthStateChanged(async (user) => {
  currentUser = user;
  if (user) {
    authScreen.classList.add('hidden');
    appShell.classList.remove('hidden');
    await loadUserCategories();
    startItemsListener();
    refreshNotifBtnState();
    if (window.FinderyCircles) window.FinderyCircles.onSignedIn();
  } else {
    appShell.classList.add('hidden');
    authScreen.classList.remove('hidden');
    if (itemsUnsubscribe) { itemsUnsubscribe(); itemsUnsubscribe = null; }
    allItems = [];
    if (window.FinderyCircles) window.FinderyCircles.onSignedOut();
  }
});

// ===== Categories =====
async function loadUserCategories() {
  const docRef = db.collection('users').doc(currentUser.uid);
  const doc = await docRef.get();

  if (doc.exists && doc.data().categories) {
    userCategories = doc.data().categories;
  } else {
    // Backfill for any user doc missing categories
    userCategories = DEFAULT_CATEGORIES;
    await docRef.set({ categories: userCategories }, { merge: true });
  }

  activeCategory = 'All';
  renderCategoryRail();
  renderMain();
}

function renderCategoryRail() {
  categoryRail.innerHTML = '';

  const allChip = makeChip('All', activeCategory === 'All', false);
  categoryRail.appendChild(allChip);

  userCategories.forEach(cat => {
    categoryRail.appendChild(makeChip(cat, activeCategory === cat, true));
  });

  const addChip = document.createElement('button');
  addChip.className = 'category-chip add-chip';
  addChip.textContent = '+ Category';
  addChip.addEventListener('click', () => openCategoryModal());
  categoryRail.appendChild(addChip);

  populateCategorySelect();
}

function populateCategorySelect() {
  itemCategorySelect.innerHTML = '';
  userCategories.forEach(cat => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    itemCategorySelect.appendChild(opt);
  });
}

function makeChip(label, isActive, deletable) {
  const wrap = document.createElement('div');
  wrap.className = 'category-chip-wrap';

  const chip = document.createElement('button');
  chip.className = 'category-chip' + (isActive ? ' active' : '') + (deletable ? ' has-delete' : '');
  chip.textContent = label;
  chip.addEventListener('click', () => {
    activeCategory = label;
    renderCategoryRail();
    renderMain();
  });
  wrap.appendChild(chip);

  if (deletable) {
    const del = document.createElement('button');
    del.className = 'category-chip-delete';
    del.innerHTML = '×';
    del.setAttribute('aria-label', `Delete ${label} category`);
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteCategory(label);
    });
    wrap.appendChild(del);
  }

  return wrap;
}

async function deleteCategory(name) {
  const affected = allItems.filter(item => item.category === name);

  const confirmMsg = affected.length
    ? `"${name}" has ${affected.length} find${affected.length === 1 ? '' : 's'} in it. Delete the category and move ${affected.length === 1 ? 'it' : 'them'} to "Uncategorized"?`
    : `Delete the "${name}" category?`;

  if (!confirm(confirmMsg)) return;

  const newCategories = userCategories.filter(c => c !== name);
  if (affected.length && !newCategories.includes('Uncategorized')) {
    newCategories.push('Uncategorized');
  }

  try {
    await db.collection('users').doc(currentUser.uid).set(
      { categories: newCategories },
      { merge: true }
    );

    if (affected.length) {
      const batch = db.batch();
      const itemsRef = db.collection('users').doc(currentUser.uid).collection('items');
      affected.forEach(item => {
        batch.update(itemsRef.doc(item.id), { category: 'Uncategorized' });
      });
      await batch.commit();
    }

    userCategories = newCategories;
    if (activeCategory === name) activeCategory = 'All';

    renderCategoryRail();
    renderMain();
  } catch (err) {
    console.error('Error deleting category:', err);
    alert("Couldn't delete that category. Please try again.");
  }
}

// ===== Items: live Firestore listener =====
function startItemsListener() {
  if (itemsUnsubscribe) itemsUnsubscribe();

  itemsUnsubscribe = db.collection('users').doc(currentUser.uid)
    .collection('items')
    .orderBy('createdAt', 'desc')
    .onSnapshot((snapshot) => {
      allItems = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      renderMain();
    }, (err) => {
      console.error('Items listener error:', err);
    });
}

// ===== Main content: items grid or empty state =====
function getMillis(ts) {
  return ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0;
}

function isGot(item) {
  return !!(item.purchased || item.received);
}

// When it was checked off (received date wins for gifts). 0 if unknown.
function gotAt(item) {
  return item.received ? getMillis(item.receivedAt) : getMillis(item.purchasedAt);
}

function shortDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

// ===== Wishlist / Got it views =====
const viewTabs = document.querySelectorAll('.view-tab');
function setListView(view) {
  listView = view === 'got' ? 'got' : 'wishlist';
  try { localStorage.setItem('findery-view', listView); } catch (e) { /* ignore */ }
  renderMain();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
viewTabs.forEach(tab => tab.addEventListener('click', () => setListView(tab.dataset.view)));

function populateStoreSelect() {
  const stores = Array.from(new Set(
    allItems.map(item => (item.store || '').trim()).filter(Boolean)
  )).sort((a, b) => a.localeCompare(b));

  const previousValue = storeSelect.value || 'All';
  storeSelect.innerHTML = '<option value="All">All stores</option>';
  stores.forEach(store => {
    const opt = document.createElement('option');
    opt.value = store;
    opt.textContent = store;
    storeSelect.appendChild(opt);
  });
  // Keep the previous selection if it's still a valid option; otherwise reset to All.
  storeSelect.value = stores.includes(previousValue) || previousValue === 'All' ? previousValue : 'All';
  storeFilter = storeSelect.value;
}

function renderMain() {
  populateStoreSelect();

  let filtered = activeCategory === 'All'
    ? allItems
    : allItems.filter(item => item.category === activeCategory);

  if (storeFilter !== 'All') {
    filtered = filtered.filter(item => (item.store || '').trim() === storeFilter);
  }

  // Two views: what you still want, and what you've got (bought or received).
  const gotCount = filtered.filter(isGot).length;
  document.getElementById('count-wishlist').textContent = `(${filtered.length - gotCount})`;
  document.getElementById('count-got').textContent = `(${gotCount})`;
  viewTabs.forEach(tab => {
    const on = tab.dataset.view === listView;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  filtered = filtered.filter(item => (listView === 'got') === isGot(item));

  const sorted = [...filtered].sort((a, b) => {
    // In "Got it", newest first means most recently checked off; undated last.
    if (listView === 'got' && (sortOrder === 'newest' || sortOrder === 'oldest')) {
      const ga = gotAt(a), gb = gotAt(b);
      if (!ga !== !gb) return ga ? -1 : 1;
      if (ga && gb && ga !== gb) return sortOrder === 'newest' ? gb - ga : ga - gb;
    }

    switch (sortOrder) {
      case 'priority': {
        const d = PRIORITY_RANK[priorityOf(a)] - PRIORITY_RANK[priorityOf(b)];
        return d || getMillis(b.createdAt) - getMillis(a.createdAt);
      }
      case 'oldest':
        return getMillis(a.createdAt) - getMillis(b.createdAt);
      case 'price-asc': {
        const ap = typeof a.price === 'number' ? a.price : Infinity;
        const bp = typeof b.price === 'number' ? b.price : Infinity;
        return ap - bp;
      }
      case 'price-desc': {
        const ap = typeof a.price === 'number' ? a.price : -Infinity;
        const bp = typeof b.price === 'number' ? b.price : -Infinity;
        return bp - ap;
      }
      case 'newest':
      default:
        return getMillis(b.createdAt) - getMillis(a.createdAt);
    }
  });

  if (sorted.length === 0) {
    itemGrid.classList.add('hidden');
    emptyState.classList.remove('hidden');

    emptyAddBtn.classList.toggle('hidden', listView === 'got');
    if (listView === 'got' && activeCategory === 'All' && storeFilter === 'All') {
      emptyHeading.textContent = 'Nothing checked off yet';
      emptySub.textContent = 'When you buy something or mark a gift as received, it moves here.';
    } else if (listView === 'wishlist' && activeCategory === 'All' && storeFilter === 'All' && allItems.length) {
      emptyHeading.textContent = 'You got everything!';
      emptySub.textContent = 'Everything on your list is checked off. See it all under Got it.';
    } else if (activeCategory === 'All' && storeFilter === 'All') {
      emptyHeading.textContent = 'Nothing here yet';
      emptySub.textContent = "Things you spot out in the world will show up here.";
    } else {
      emptyHeading.textContent = 'No finds match this view';
      emptySub.textContent = 'Try a different category or store filter.';
    }
    return;
  }

  emptyState.classList.add('hidden');
  itemGrid.classList.remove('hidden');
  itemGrid.innerHTML = '';

  sorted.forEach(item => itemGrid.appendChild(buildItemCard(item)));
}

sortSelect.value = sortOrder;
sortSelect.addEventListener('change', () => {
  sortOrder = sortSelect.value;
  try { localStorage.setItem('findery-sort', sortOrder); } catch (e) { /* ignore */ }
  renderMain();
});

// ===== Priority picker (Drop 17) =====
const priorityPicker = document.getElementById('priority-picker');
const priorityHelp = document.getElementById('priority-help');
let formPriority = 'medium';
function setFormPriority(p) {
  formPriority = PRIORITY_RANK[p] !== undefined ? p : 'medium';
  priorityPicker.querySelectorAll('.priority-opt').forEach(b => {
    const on = b.dataset.priority === formPriority;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  priorityHelp.textContent = formPriority === 'low'
    ? 'Just for you: kept off your shared lists.'
    : formPriority === 'high' ? 'Shows first on your shared lists, marked "Really wants this".' : 'Shows on your shared lists.';
}
priorityPicker.addEventListener('click', (e) => {
  const b = e.target.closest('.priority-opt');
  if (b) setFormPriority(b.dataset.priority);
});

storeSelect.addEventListener('change', () => {
  storeFilter = storeSelect.value;
  renderMain();
});

function buildItemCard(item) {
  const card = document.createElement('div');
  // Faded only if a checked-off item ever shows outside the Got it view.
  card.className = 'item-card' + (isGot(item) && listView !== 'got' ? ' purchased' : '');
  card.addEventListener('click', () => openItemModal(item));

  const mediaWrap = document.createElement('div');
  mediaWrap.className = 'item-card-media';

  if (item.imageUrl) {
    const img = document.createElement('img');
    img.className = 'item-card-image';
    img.src = secureImageSrc(item.imageUrl);
    img.alt = item.name;
    img.onerror = () => {
      img.onerror = null;
      img.replaceWith(buildImagePlaceholder());
      refreshBrokenPhoto(item);
    };
    mediaWrap.appendChild(img);
  } else {
    mediaWrap.appendChild(buildImagePlaceholder());
  }

  // Purchased checkbox badge (top-left)
  const checkBadge = document.createElement('button');
  checkBadge.className = 'item-check-badge' + (item.purchased ? ' checked' : '');
  checkBadge.setAttribute('aria-label', item.purchased ? 'Mark as not purchased' : 'Mark as purchased');
  checkBadge.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  checkBadge.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePurchased(item);
  });
  mediaWrap.appendChild(checkBadge);

  // Open-link badge (top-right), only if a product link was saved
  if (item.url) {
    const linkBadge = document.createElement('a');
    linkBadge.className = 'item-link-badge';
    linkBadge.href = item.url;
    linkBadge.target = '_blank';
    linkBadge.rel = 'noopener noreferrer';
    linkBadge.setAttribute('aria-label', 'Open product link');
    linkBadge.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';
    linkBadge.addEventListener('click', (e) => e.stopPropagation());
    mediaWrap.appendChild(linkBadge);
  }

  card.appendChild(mediaWrap);

  const body = document.createElement('div');
  body.className = 'item-card-body';

  const name = document.createElement('p');
  name.className = 'item-card-name';
  const pr = priorityOf(item);
  const dot = document.createElement('span');
  dot.className = `pdot pdot-${pr}`;
  dot.title = pr === 'high' ? 'Want it now' : pr === 'low' ? 'Just watching' : 'Would love it';
  name.appendChild(dot);
  name.appendChild(document.createTextNode(item.name));
  body.appendChild(name);

  const meta = document.createElement('div');
  meta.className = 'item-card-meta';

  const priceRow = document.createElement('div');
  priceRow.className = 'item-card-price-row';

  const price = document.createElement('span');
  price.className = 'item-card-price';
  price.textContent = (item.price !== null && item.price !== undefined && item.price !== '')
    ? `$${Number(item.price).toFixed(2)}`
    : '';
  priceRow.appendChild(price);

  if (typeof item.previousPrice === 'number' && typeof item.price === 'number' && item.previousPrice > item.price) {
    const dropBadge = document.createElement('span');
    dropBadge.className = 'price-drop-badge';
    dropBadge.textContent = `↓ was $${item.previousPrice.toFixed(2)}`;
    priceRow.appendChild(dropBadge);
  }

  meta.appendChild(priceRow);

  if (item.store) {
    const store = document.createElement('span');
    store.className = 'item-card-store';
    store.textContent = item.store;
    meta.appendChild(store);
  }

  body.appendChild(meta);

  const variantText = [item.size && `Size ${item.size}`, item.color].filter(Boolean).join(' \u00b7 ');
  if (variantText) {
    const v = document.createElement('p');
    v.className = 'item-card-variant';
    v.textContent = variantText;
    body.appendChild(v);
  }

  if (item.received) {
    const gift = document.createElement('p');
    gift.className = 'item-card-gift';
    const when = shortDate(getMillis(item.receivedAt));
    gift.textContent = (item.receivedFrom ? `\ud83c\udf81 From ${item.receivedFrom}` : '\ud83c\udf81 Received as a gift') + (when ? ` \u00b7 ${when}` : '');
    body.appendChild(gift);
  } else if (item.purchased) {
    const bought = document.createElement('p');
    bought.className = 'item-card-gift item-card-bought';
    const when = shortDate(getMillis(item.purchasedAt));
    bought.textContent = '\u2713 Bought it' + (when ? ` \u00b7 ${when}` : '');
    body.appendChild(bought);
  }

  card.appendChild(body);
  return card;
}

async function loadPriceHistory(itemId) {
  priceHistorySection.classList.add('hidden');
  priceHistoryChart.innerHTML = '';
  priceHistoryList.innerHTML = '';

  try {
    const snapshot = await db.collection('users').doc(currentUser.uid)
      .collection('items').doc(itemId)
      .collection('priceHistory')
      .orderBy('checkedAt', 'asc')
      .get();

    if (snapshot.empty) return;

    const entries = snapshot.docs.map(doc => doc.data());

    renderPriceSparkline(entries);
    renderPriceHistoryList(entries);
    priceHistorySection.classList.remove('hidden');
  } catch (err) {
    console.error('Error loading price history:', err);
  }
}

checkPriceNowBtn.addEventListener('click', async () => {
  if (!editingItemId) return;
  const url = itemUrlInput.value.trim();
  if (!url) return;

  checkPriceNowBtn.disabled = true;
  checkPriceNowBtn.textContent = 'Checking…';

  try {
    const response = await fetch('/.netlify/functions/parse-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await response.json();

    const itemRef = db.collection('users').doc(currentUser.uid).collection('items').doc(editingItemId);
    const currentItem = allItems.find(i => i.id === editingItemId) || {};
    const now = firebase.firestore.FieldValue.serverTimestamp();

    const decision = data.success && typeof data.price === 'number' ? resolveStorePrice(currentItem, data.price) : null;
    if (decision && decision.keep) {
      // The store still shows a higher price than the sale you entered.
      await itemRef.update({ priceCheckedAt: now, priceCheckStatus: 'ok' });
      checkPriceNowBtn.textContent = `Store shows $${data.price.toFixed(2)}; keeping your sale price`;
      updatePriceCheckStatus({ ...currentItem, priceCheckStatus: 'ok', priceCheckedAt: { toDate: () => new Date() } });
    } else if (data.success && typeof data.price === 'number') {
      const newPrice = data.price;
      const currentPrice = currentItem.price;
      const changed = typeof currentPrice !== 'number' || newPrice !== currentPrice;
      if (decision && decision.clearManual) {
        await itemRef.update({ manualSale: firebase.firestore.FieldValue.delete() });
        renderManualSale({ ...currentItem, manualSale: null });
      }

      if (changed) {
        await itemRef.collection('priceHistory').add({
          price: newPrice,
          previousPrice: typeof currentPrice === 'number' ? currentPrice : null,
          checkedAt: now
        });
        await itemRef.update({
          price: newPrice,
          previousPrice: typeof currentPrice === 'number' ? currentPrice : null,
          priceCheckedAt: now,
          priceCheckStatus: 'ok'
        });
        itemPriceInput.value = newPrice;
        checkPriceNowBtn.textContent = changed && currentPrice != null && newPrice < currentPrice
          ? 'Price dropped — updated!'
          : 'Updated';
      } else {
        await itemRef.update({ priceCheckedAt: now, priceCheckStatus: 'ok' });
        checkPriceNowBtn.textContent = 'No change';
      }

      // Reflect the fresh data immediately, without waiting on the live listener.
      updatePriceCheckStatus({ ...currentItem, price: newPrice, previousPrice: currentItem.price, priceCheckStatus: 'ok', priceCheckedAt: { toDate: () => new Date() } });
      loadPriceHistory(editingItemId);
    } else {
      const blocked = data.reason === 'blocked' || data.reason === 'fetch_failed' || /amazon|ebay/i.test(data.store || '');
      const status = blocked ? 'blocked' : 'no_price';
      await itemRef.update({ priceCheckedAt: now, priceCheckStatus: status });
      updatePriceCheckStatus({ ...currentItem, priceCheckStatus: status, priceCheckedAt: { toDate: () => new Date() } });
      checkPriceNowBtn.textContent = blocked ? `${data.store || 'Store'} blocked this check` : "Couldn't find a price";
    }
  } catch (err) {
    console.error('Manual price check error:', err);
    checkPriceNowBtn.textContent = 'Check failed — try again';
  } finally {
    setTimeout(() => {
      checkPriceNowBtn.disabled = false;
      checkPriceNowBtn.textContent = 'Check price now';
    }, 2200);
  }
});

function renderPriceSparkline(entries) {
  const prices = entries.map(e => e.price).filter(p => typeof p === 'number');
  if (prices.length < 2) {
    priceHistoryChart.innerHTML = '';
    return;
  }

  const width = 280;
  const height = 50;
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const range = max - min || 1;

  const points = prices.map((p, i) => {
    const x = (i / (prices.length - 1)) * width;
    const y = height - ((p - min) / range) * (height - 8) - 4;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  priceHistoryChart.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="none">
      <polyline points="${points}" fill="none" stroke="#B8860B" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
}

function renderPriceHistoryList(entries) {
  priceHistoryList.innerHTML = '';

  // Newest first for the readable list, even though the chart reads left-to-right chronologically.
  [...entries].reverse().forEach(entry => {
    const li = document.createElement('li');

    const dateSpan = document.createElement('span');
    dateSpan.className = 'ph-date';
    const date = entry.checkedAt && entry.checkedAt.toDate ? entry.checkedAt.toDate() : null;
    dateSpan.textContent = date ? formatRelativeDate(date) : '';

    const priceSpan = document.createElement('span');
    const price = typeof entry.price === 'number' ? entry.price : null;
    const prev = typeof entry.previousPrice === 'number' ? entry.previousPrice : null;

    if (price !== null && prev !== null && price !== prev) {
      priceSpan.className = price < prev ? 'ph-down' : 'ph-up';
      priceSpan.textContent = `$${price.toFixed(2)} (${price < prev ? '↓' : '↑'} from $${prev.toFixed(2)})`;
    } else if (price !== null) {
      priceSpan.textContent = `$${price.toFixed(2)}`;
    }

    li.appendChild(dateSpan);
    li.appendChild(priceSpan);
    priceHistoryList.appendChild(li);
  });
}

// Calls the "gifts" server function (Drop 4). Throws on failure.
async function callGifts(action, payload) {
  const token = await currentUser.getIdToken();
  const res = await fetch('/.netlify/functions/gifts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action, ...payload })
  });
  let data = {};
  try { data = await res.json(); } catch (e) { data = { success: false, reason: `status_${res.status}` }; }
  if (!data.success) {
    const err = new Error(data.reason || 'request_failed');
    err.reason = data.reason;
    err.data = data;
    throw err;
  }
  return data;
}

// "Bought it myself". Goes through the server so anyone who had claimed this
// item gets a quiet heads-up, without telling you who that was.
async function togglePurchased(item) {
  const nowPurchased = !item.purchased;
  try {
    await callGifts('boughtMyself', { itemId: item.id, purchased: nowPurchased });
    if (!item.received) {
      if (nowPurchased) {
        showToast('Moved to Got it', item.name || '', { label: 'Undo', onClick: () => togglePurchased({ ...item, purchased: true }) });
      } else if (listView === 'got') {
        showToast('Back on your Wishlist', item.name || '', { label: 'Undo', onClick: () => togglePurchased({ ...item, purchased: false }) });
      }
    }
  } catch (err) {
    console.error('Error toggling purchased:', err);
    showToast("Couldn't update that", 'Check your connection and try again.');
  }
}

// Stores sometimes replace their product photos, so a saved photo link stops
// working. When that happens, read the product page again for a fresh photo
// and save it (once per item per visit). The price is left alone.
const photoRefreshTried = new Set();
async function refreshBrokenPhoto(item) {
  if (!item || !item.url || !currentUser || photoRefreshTried.has(item.id)) return;
  photoRefreshTried.add(item.id);
  try {
    const res = await fetch('/.netlify/functions/parse-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: item.url })
    });
    const data = await res.json();
    const fresh = data && data.imageUrl ? secureImageSrc(data.imageUrl) : '';
    if (!fresh || fresh === secureImageSrc(item.imageUrl)) return;
    // Make sure the new photo actually loads before saving it.
    const ok = await new Promise(resolve => {
      const probe = new Image();
      probe.onload = () => resolve(true);
      probe.onerror = () => resolve(false);
      probe.src = fresh;
      setTimeout(() => resolve(false), 8000);
    });
    if (!ok) return;
    await db.collection('users').doc(currentUser.uid).collection('items').doc(item.id).update({ imageUrl: fresh });
  } catch (err) {
    console.warn('Photo refresh skipped:', err.message);
  }
}

function buildImagePlaceholder() {
  const wrap = document.createElement('div');
  wrap.className = 'item-card-image-placeholder';
  const img = document.createElement('img');
  img.src = 'icons/icon-96.png';
  img.alt = '';
  wrap.appendChild(img);
  return wrap;
}

// ===== Add category modal =====
function openCategoryModal() {
  newCategoryInput.value = '';
  categoryModal.classList.remove('hidden');
  setTimeout(() => newCategoryInput.focus(), 50);
}

function closeCategoryModal() {
  categoryModal.classList.add('hidden');
}

categoryCancel.addEventListener('click', closeCategoryModal);
categoryModal.addEventListener('click', (e) => {
  if (e.target === categoryModal) closeCategoryModal();
});

categorySave.addEventListener('click', async () => {
  const name = newCategoryInput.value.trim();
  if (!name) return;
  if (userCategories.some(c => c.toLowerCase() === name.toLowerCase())) {
    closeCategoryModal();
    return;
  }

  userCategories.push(name);
  await db.collection('users').doc(currentUser.uid).set(
    { categories: userCategories },
    { merge: true }
  );

  activeCategory = name;
  renderCategoryRail();
  renderMain();
  closeCategoryModal();
});

newCategoryInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') categorySave.click();
});

// ===== Add / edit item modal =====
// ===== "I'm seeing a lower price" (manual sale price) =====
// Some stores add their sale price with a script after the page loads, so the
// checker only ever sees the regular price. A manual sale price wins over the
// checker's reading for 2 weeks, or until the store's own price drops below it.
const MANUAL_SALE_DAYS = 14;
const manualSaleBox = document.getElementById('manual-sale');
const manualSaleOpen = document.getElementById('manual-sale-open');
const manualSaleForm = document.getElementById('manual-sale-form');
const manualSaleInput = document.getElementById('manual-sale-input');
const manualSaleSave = document.getElementById('manual-sale-save');
const manualSaleActive = document.getElementById('manual-sale-active');
const manualSaleText = document.getElementById('manual-sale-text');
const manualSaleClear = document.getElementById('manual-sale-clear');

function activeManualSale(item) {
  const m = item && item.manualSale;
  return m && typeof m.price === 'number' && typeof m.untilMs === 'number' && Date.now() < m.untilMs ? m : null;
}

// Same rule as the 12-hour checker: what should a freshly read store price do?
function resolveStorePrice(item, storePrice) {
  const m = activeManualSale(item);
  if (m && storePrice >= m.price) return { keep: true };
  return { keep: false, clearManual: !!(item && item.manualSale) };
}

function renderManualSale(item) {
  manualSaleForm.classList.add('hidden');
  if (!item || !item.id) { manualSaleBox.classList.add('hidden'); return; }
  manualSaleBox.classList.remove('hidden');
  const m = activeManualSale(item);
  if (m) {
    const until = new Date(m.untilMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    manualSaleText.textContent = `Using the sale price you entered ($${m.price.toFixed(2)}) until ${until}.`;
    manualSaleActive.classList.remove('hidden');
    manualSaleOpen.classList.add('hidden');
  } else {
    manualSaleActive.classList.add('hidden');
    manualSaleOpen.classList.remove('hidden');
  }
}

manualSaleOpen.addEventListener('click', () => {
  manualSaleForm.classList.toggle('hidden');
  if (!manualSaleForm.classList.contains('hidden')) manualSaleInput.focus();
});

manualSaleSave.addEventListener('click', async () => {
  const item = allItems.find(i => i.id === editingItemId);
  const price = Math.round(parseFloat(manualSaleInput.value) * 100) / 100;
  if (!item || !(price > 0)) { manualSaleInput.focus(); return; }
  manualSaleSave.disabled = true;
  try {
    const itemRef = db.collection('users').doc(currentUser.uid).collection('items').doc(item.id);
    const now = firebase.firestore.FieldValue.serverTimestamp();
    const oldPrice = typeof item.price === 'number' ? item.price : null;
    const manualSale = { price, setAtMs: Date.now(), untilMs: Date.now() + MANUAL_SALE_DAYS * 86400000, regularPrice: oldPrice };
    if (oldPrice !== price) {
      await itemRef.collection('priceHistory').add({ price, previousPrice: oldPrice, checkedAt: now, manual: true });
    }
    await itemRef.update({ price, previousPrice: oldPrice, manualSale });
    itemPriceInput.value = price;
    Object.assign(item, { price, previousPrice: oldPrice, manualSale });
    const updated = item;
    renderManualSale(updated);
    loadPriceHistory(item.id);
    manualSaleInput.value = '';
  } catch (err) {
    showToast("Couldn't save that price", 'Check your connection and try again.');
  } finally {
    manualSaleSave.disabled = false;
  }
});

manualSaleClear.addEventListener('click', async () => {
  const item = allItems.find(i => i.id === editingItemId);
  if (!item) return;
  try {
    await db.collection('users').doc(currentUser.uid).collection('items').doc(item.id)
      .update({ manualSale: firebase.firestore.FieldValue.delete() });
    delete item.manualSale;
    renderManualSale(item);
    // Go back to whatever the store's page says.
    if (itemUrlInput.value.trim()) checkPriceNowBtn.click();
  } catch (err) {
    showToast("Couldn't clear that", 'Check your connection and try again.');
  }
});

function updatePriceCheckStatus(item) {
  if (!item || !item.priceCheckedAt) {
    priceCheckStatus.classList.add('hidden');
    priceCheckStatus.textContent = '';
    return;
  }

  const checkedDate = item.priceCheckedAt.toDate ? item.priceCheckedAt.toDate() : new Date(item.priceCheckedAt);
  const relative = formatRelativeDate(checkedDate);

  // priceCheckStatus is set by the 12-hour checker: 'ok', 'blocked'
  // (the store refused, e.g. Amazon), or 'no_price' (page read, no price found).
  if (item.priceCheckStatus === 'blocked') {
    priceCheckStatus.textContent = `${item.store || 'This store'} blocked the last price check (${relative}). Findery keeps trying every 12 hours, and it sometimes gets through, but check the price yourself now and then.`;
  } else if (item.priceCheckStatus === 'no_price') {
    priceCheckStatus.textContent = `Couldn't find a price on that page when checked ${relative}. Update it yourself if it changed.`;
  } else if (typeof item.previousPrice === 'number' && typeof item.price === 'number' && item.previousPrice !== item.price) {
    const direction = item.previousPrice > item.price ? 'dropped' : 'went up';
    priceCheckStatus.textContent = `Price ${direction} from $${item.previousPrice.toFixed(2)} — last checked ${relative}.`;
  } else {
    priceCheckStatus.textContent = `Last checked ${relative}.`;
  }
  priceCheckStatus.classList.remove('hidden');
}

function formatRelativeDate(date) {
  const diffMs = Date.now() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  const weeks = Math.floor(diffDays / 7);
  if (weeks === 1) return '1 week ago';
  return `${weeks} weeks ago`;
}

// ===== Gift status in the item screen (Drop 4) =====
const giftSection = document.getElementById('gift-section');
const giftReceivedRow = document.getElementById('gift-received-row');
const giftReceivedText = document.getElementById('gift-received-text');
const giftUndoBtn = document.getElementById('gift-undo-btn');
const giftMarkBtn = document.getElementById('gift-mark-btn');
const giftForm = document.getElementById('gift-form');
const giftFromInput = document.getElementById('gift-from-input');
const giftSaveBtn = document.getElementById('gift-save-btn');
let giftItemId = null;

function renderGiftSection(item) {
  giftItemId = item.id;
  giftSection.classList.remove('hidden');
  giftForm.classList.add('hidden');
  giftFromInput.value = '';
  const received = !!item.received;
  giftReceivedRow.classList.toggle('hidden', !received);
  giftMarkBtn.classList.toggle('hidden', received);
  if (received) {
    giftReceivedText.textContent = item.receivedFrom ? `\ud83c\udf81 Received from ${item.receivedFrom}` : '\ud83c\udf81 Received as a gift';
  }
}

giftMarkBtn.addEventListener('click', () => {
  giftMarkBtn.classList.add('hidden');
  giftForm.classList.remove('hidden');
  setTimeout(() => giftFromInput.focus(), 50);
});

giftSaveBtn.addEventListener('click', async () => {
  if (!giftItemId) return;
  giftSaveBtn.disabled = true;
  try {
    const data = await callGifts('markReceived', { itemId: giftItemId, fromName: giftFromInput.value.trim() });
    renderGiftSection({ id: giftItemId, received: true, receivedFrom: data.from });
  } catch (err) {
    showToast("Couldn't save that", 'Check your connection and try again.');
  } finally {
    giftSaveBtn.disabled = false;
  }
});
giftFromInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); giftSaveBtn.click(); } });

giftUndoBtn.addEventListener('click', async () => {
  if (!giftItemId) return;
  try {
    await callGifts('unmarkReceived', { itemId: giftItemId });
    renderGiftSection({ id: giftItemId, received: false });
  } catch (err) {
    showToast("Couldn't undo that", 'Check your connection and try again.');
  }
});

// ===== Send to… (Drop 7) =====
const sendToBtn = document.getElementById('send-to-btn');
sendToBtn.addEventListener('click', () => {
  const item = allItems.find(i => i.id === editingItemId);
  if (!item || !window.FinderyCircles) return;
  closeItemModal();
  window.FinderyCircles.openSendItem({ id: item.id, name: item.name || 'this find' });
});

// ===== Find a better price (Drop 8) =====
const betterPriceBtn = document.getElementById('better-price-btn');

// Record a new price the same way "Check price now" does.
async function recordNewPrice(itemId, newPrice, extra) {
  const itemRef = db.collection('users').doc(currentUser.uid).collection('items').doc(itemId);
  const current = allItems.find(i => i.id === itemId) || {};
  const now = firebase.firestore.FieldValue.serverTimestamp();
  const oldPrice = typeof current.price === 'number' ? current.price : null;
  if (oldPrice !== newPrice) {
    await itemRef.collection('priceHistory').add({ price: newPrice, previousPrice: oldPrice, checkedAt: now });
  }
  await itemRef.update({ price: newPrice, previousPrice: oldPrice, priceCheckedAt: now, ...extra });
}

betterPriceBtn.addEventListener('click', () => {
  const item = allItems.find(i => i.id === editingItemId);
  if (!item || !window.FinderyBetterPrice) return;
  const itemId = item.id;
  closeItemModal();
  window.FinderyBetterPrice.open({
    itemId,
    itemName: item.name || 'This item',
    itemUrl: item.url || '',
    allowKeySetup: true,
    getToken: () => currentUser.getIdToken(),
    onTrack: (r) => recordNewPrice(itemId, r.price, { url: r.url, store: r.store, priceCheckStatus: r.confirmed ? 'ok' : null }),
    onUpdatePrice: (r) => recordNewPrice(itemId, r.price, { priceCheckStatus: r.confirmed ? 'ok' : null })
  });
});

// ===== Questions people asked about your item (Drop 6) =====
const itemQuestions = document.getElementById('item-questions');
const itemQuestionsList = document.getElementById('item-questions-list');

async function loadItemQuestions(itemId) {
  itemQuestions.classList.add('hidden');
  itemQuestionsList.innerHTML = '';
  try {
    const token = await currentUser.getIdToken();
    const res = await fetch(`/.netlify/functions/item-talk?itemId=${encodeURIComponent(itemId)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await res.json();
    if (!data.success || !data.questions.length || editingItemId !== itemId) return;
    data.questions.forEach(q => itemQuestionsList.appendChild(buildQuestionCard(itemId, q)));
    itemQuestions.classList.remove('hidden');
  } catch (err) {
    // Questions are optional extras; the item screen works without them.
  }
}

function buildQuestionCard(itemId, q) {
  const box = document.createElement('div');
  box.className = 'talk-q';
  const meta = document.createElement('p');
  meta.className = 'talk-meta';
  meta.textContent = `${q.by || 'Someone'}${q.anonymous ? ' (anonymous)' : ''} asked`;
  const text = document.createElement('p');
  text.className = 'talk-text';
  text.textContent = q.text;
  box.appendChild(meta);
  box.appendChild(text);
  if (q.answer) {
    const ans = document.createElement('div');
    ans.className = 'talk-answer';
    ans.innerHTML = '<p class="talk-meta">You answered</p>';
    const at = document.createElement('p');
    at.className = 'talk-text';
    at.textContent = q.answer;
    ans.appendChild(at);
    box.appendChild(ans);
  } else {
    const form = document.createElement('div');
    form.className = 'talk-answer-form';
    const input = document.createElement('textarea');
    input.className = 'field-input';
    input.rows = 2;
    input.maxLength = 500;
    input.placeholder = 'Your answer (everyone in the circle sees it)';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-primary btn-small';
    btn.textContent = 'Answer';
    btn.addEventListener('click', async () => {
      const value = input.value.trim();
      if (!value) return;
      btn.disabled = true;
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch('/.netlify/functions/item-talk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ action: 'answer', itemId, questionId: q.id, text: value })
        });
        const data = await res.json();
        if (!data.success) throw new Error(data.reason);
        loadItemQuestions(itemId);
      } catch (err) {
        btn.disabled = false;
        showToast("Couldn't send your answer", 'Check your connection and try again.');
      }
    });
    form.appendChild(input);
    form.appendChild(btn);
    box.appendChild(form);
  }
  return box;
}

// A question notification links to /?item=<id>; open that item once loaded.
(function openItemFromLink() {
  const params = new URLSearchParams(window.location.search);
  const itemId = params.get('item');
  if (!itemId) return;
  params.delete('item');
  const rest = params.toString();
  window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    const found = typeof allItems !== 'undefined' && allItems.find(i => i.id === itemId);
    if (found) { clearInterval(timer); openItemModal(found); }
    else if (tries > 40) clearInterval(timer);
  }, 250);
})();

function openItemModal(item) {
  editingItemId = item ? item.id : null;

  if (item) {
    itemModalHeading.textContent = 'Edit find';
    itemSaveBtn.textContent = 'Save changes';
    itemDeleteBtn.style.display = '';
    itemDeleteBtn.classList.add('item-delete-btn-visible');

    itemNameInput.value = item.name || '';
    itemPriceInput.value = (item.price !== null && item.price !== undefined) ? item.price : '';
    itemStoreInput.value = item.store || '';
    itemSizeInput.value = item.size || '';
    setFormPriority(item.priority);
    itemColorInput.value = item.color || '';
    itemUrlInput.value = item.url || '';
    itemImageInput.value = item.imageUrl || '';
    itemNotesInput.value = item.notes || '';
    itemCategorySelect.value = userCategories.includes(item.category) ? item.category : userCategories[0];
    showImagePreview(secureImageSrc(item.imageUrl) || null);
    updatePriceCheckStatus(item);
    loadPriceHistory(item.id);
    checkPriceNowBtn.classList.toggle('hidden', !item.url);
    checkPriceNowBtn.disabled = false;
    checkPriceNowBtn.textContent = 'Check price now';
    renderGiftSection(item);
    loadItemQuestions(item.id);
    sendToBtn.classList.remove('hidden');
    betterPriceBtn.classList.remove('hidden');
    renderManualSale(item);
  } else {
    renderManualSale(null);
    itemQuestions.classList.add('hidden');
    sendToBtn.classList.add('hidden');
    betterPriceBtn.classList.add('hidden');
    giftSection.classList.add('hidden');
    itemModalHeading.textContent = 'Add a find';
    itemSaveBtn.textContent = 'Save find';
    itemDeleteBtn.style.display = 'none';

    itemForm.reset();
    setFormPriority('medium');
    showImagePreview(null);
    updatePriceCheckStatus(null);
    priceHistorySection.classList.add('hidden');
    checkPriceNowBtn.classList.add('hidden');
    // Default the category picker to whatever's currently selected in the rail, if it's a real category.
    if (userCategories.includes(activeCategory)) {
      itemCategorySelect.value = activeCategory;
    } else if (userCategories.length) {
      itemCategorySelect.value = userCategories[0];
    }
  }

  itemModal.classList.remove('hidden');
  parseUrlInput.value = '';
  setParseStatus(null);
  setTimeout(() => itemNameInput.focus(), 50);
}

function closeItemModal() {
  itemModal.classList.add('hidden');
  editingItemId = null;
}

// ===== Photo: preview, upload + client-side compression, remove =====
function showImagePreview(src) {
  if (!src) {
    imagePreviewWrap.classList.add('hidden');
    imagePreview.src = '';
    return;
  }
  imagePreview.src = src;
  imagePreviewWrap.classList.remove('hidden');
}

photoUploadBtn.addEventListener('click', () => photoFileInput.click());

photoFileInput.addEventListener('change', async () => {
  const file = photoFileInput.files && photoFileInput.files[0];
  if (!file) return;

  try {
    const compressedDataUrl = await compressImageFile(file, 640, 0.72);
    itemImageInput.value = compressedDataUrl;
    showImagePreview(compressedDataUrl);
  } catch (err) {
    console.error('Photo processing error:', err);
    alert("Couldn't process that photo. Please try a different one.");
  } finally {
    photoFileInput.value = '';
  }
});

// Resize/compress an image file client-side, returning a JPEG data URL.
function compressImageFile(file, maxDimension, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Image load failed'));
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDimension) {
          height = Math.round(height * (maxDimension / width));
          width = maxDimension;
        } else if (height > maxDimension) {
          width = Math.round(width * (maxDimension / height));
          height = maxDimension;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// Pasting a direct image URL shows a live preview too (best-effort — some
// stores block hotlinking, in which case the card will fall back gracefully).
itemImageInput.addEventListener('input', () => {
  const val = itemImageInput.value.trim();
  showImagePreview(val || null);
});

imageRemoveBtn.addEventListener('click', () => {
  itemImageInput.value = '';
  showImagePreview(null);
});

// ===== Paste-a-link auto-fill =====
function setParseStatus(message, type) {
  if (!message) {
    parseStatus.classList.add('hidden');
    parseStatus.textContent = '';
    parseStatus.className = 'parse-status hidden';
    return;
  }
  parseStatus.textContent = message;
  parseStatus.className = `parse-status status-${type}`;
}

// Shared links often come wrapped in text ("I'm sharing the love with you!
// Check out ... https://..."). Use just the first web link in what was pasted.
function extractFirstUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s<>"']+/i);
  return match ? match[0].replace(/[),.!?;:'"\]]+$/, '') : null;
}

// Photos must load over https inside the app; upgrade older http:// links.
function secureImageSrc(src) {
  if (!src || typeof src !== 'string') return src;
  if (src.startsWith('//')) return 'https:' + src;
  return src.replace(/^http:\/\//i, 'https://');
}

parseUrlBtn.addEventListener('click', async () => {
  const pasted = parseUrlInput.value.trim();
  if (!pasted) {
    setParseStatus('Paste a product link above first.', 'error');
    return;
  }
  const url = extractFirstUrl(pasted);
  if (!url) {
    setParseStatus("That doesn't include a web link. Copy the product's link and paste it here.", 'error');
    return;
  }
  parseUrlInput.value = url;

  parseUrlBtn.disabled = true;
  setParseStatus('Fetching details…', 'loading');

  try {
    const response = await fetch('/.netlify/functions/parse-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await response.json();

    if (data.success) {
      if (data.name) itemNameInput.value = data.name;
      if (data.price !== null && data.price !== undefined) itemPriceInput.value = data.price;
      if (data.store) itemStoreInput.value = data.store;
      // Size/color of the exact variant in the link; don't overwrite what you typed.
      if (data.size && !itemSizeInput.value.trim()) itemSizeInput.value = data.size;
      if (data.color && !itemColorInput.value.trim()) itemColorInput.value = data.color;
      if (data.imageUrl) {
        const img = secureImageSrc(data.imageUrl);
        itemImageInput.value = img;
        showImagePreview(img);
      }
      itemUrlInput.value = data.url || url;

      const filledParts = [
        data.name && 'name',
        (data.price !== null && data.price !== undefined) && 'price',
        data.imageUrl && 'photo',
        data.size && 'size',
        data.color && 'color'
      ].filter(Boolean);

      setParseStatus(
        filledParts.length
          ? `Filled in ${filledParts.join(', ')}. Double-check before saving.`
          : "Found the page, but couldn't pull details. Fill in the rest manually.",
        'success'
      );
    } else {
      itemUrlInput.value = data.url || url;
      if (data.store && !itemStoreInput.value) itemStoreInput.value = data.store;
      const blockedStore = /amazon|ebay/i.test(data.store || '') || data.reason === 'blocked';
      setParseStatus(blockedStore
        ? `${data.store || 'This store'} blocked Findery just now, so fill in the name and price yourself. Findery will still try to check the price every 12 hours, and it sometimes gets through.`
        : "Couldn't read that page automatically — go ahead and fill in the details below.", 'error');
    }
  } catch (err) {
    console.error('URL parse error:', err);
    itemUrlInput.value = url;
    setParseStatus("Something went wrong fetching that link. Fill in the details below.", 'error');
  } finally {
    parseUrlBtn.disabled = false;
  }
});

itemCancelBtn.addEventListener('click', closeItemModal);
itemModal.addEventListener('click', (e) => {
  if (e.target === itemModal) closeItemModal();
});

itemForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const name = itemNameInput.value.trim();
  if (!name) return;

  const data = {
    name,
    price: itemPriceInput.value !== '' ? Number(itemPriceInput.value) : null,
    store: itemStoreInput.value.trim(),
    priority: formPriority,
    size: itemSizeInput.value.trim().slice(0, 40),
    color: itemColorInput.value.trim().slice(0, 40),
    url: itemUrlInput.value.trim(),
    imageUrl: secureImageSrc(itemImageInput.value.trim()),
    category: itemCategorySelect.value || 'Uncategorized',
    notes: itemNotesInput.value.trim(),
  };

  itemSaveBtn.disabled = true;

  try {
    const itemsRef = db.collection('users').doc(currentUser.uid).collection('items');

    if (editingItemId) {
      const currentItem = allItems.find(i => i.id === editingItemId) || {};
      const oldPrice = typeof currentItem.price === 'number' ? currentItem.price : null;
      const newPrice = data.price;
      const priceChanged = typeof newPrice === 'number' && newPrice !== oldPrice;

      if (priceChanged) {
        data.previousPrice = oldPrice;
        data.priceCheckedAt = firebase.firestore.FieldValue.serverTimestamp();
      }

      await itemsRef.doc(editingItemId).update(data);

      if (priceChanged) {
        await itemsRef.doc(editingItemId).collection('priceHistory').add({
          price: newPrice,
          previousPrice: oldPrice,
          checkedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      }
    } else {
      data.purchased = false;
      data.createdAt = firebase.firestore.FieldValue.serverTimestamp();
      await itemsRef.add(data);
    }
    closeItemModal();
  } catch (err) {
    console.error('Error saving item:', err);
    alert("Couldn't save that find. Please try again.");
  } finally {
    itemSaveBtn.disabled = false;
  }
});

itemDeleteBtn.addEventListener('click', async () => {
  if (!editingItemId) return;
  const confirmed = confirm('Remove this find from your list?');
  if (!confirmed) return;

  try {
    // Through the server, so anyone who claimed it as a gift is told.
    await callGifts('deleteItem', { itemId: editingItemId });
    closeItemModal();
  } catch (err) {
    console.error('Error deleting item:', err);
    alert("Couldn't delete that find. Please try again.");
  }
});

// ===== Add item entry points =====
fabAdd.addEventListener('click', () => openItemModal(null));
emptyAddBtn.addEventListener('click', () => openItemModal(null));

// ===== Shared lists =====
function showSharePanel(name) {
  sharePanelList.classList.toggle('hidden', name !== 'list');
  sharePanelCreate.classList.toggle('hidden', name !== 'create');
  sharePanelResult.classList.toggle('hidden', name !== 'result');
  sharePanelReveal.classList.toggle('hidden', name !== 'reveal');
}

async function openSharedListsModal() {
  sharedListsModal.classList.remove('hidden');
  showSharePanel('list');
  await loadSharedLists();
}

function closeSharedListsModal() {
  sharedListsModal.classList.add('hidden');
}

async function loadSharedLists() {
  sharedListsUl.innerHTML = '';
  sharedListsEmpty.classList.add('hidden');

  try {
    const snapshot = await db.collection('sharedLists')
      .where('ownerId', '==', currentUser.uid)
      .get();

    if (snapshot.empty) {
      sharedListsEmpty.classList.remove('hidden');
      return;
    }

    // Dated lists first (soonest event at the top), then undated lists.
    const docs = snapshot.docs.slice().sort((a, b) => {
      const da = a.data().eventDate || '';
      const dbb = b.data().eventDate || '';
      if (da && dbb) return da.localeCompare(dbb);
      if (da) return -1;
      if (dbb) return 1;
      return (a.data().name || '').localeCompare(b.data().name || '');
    });

    docs.forEach(doc => {
      const data = doc.data();
      const li = document.createElement('li');

      const info = document.createElement('div');
      info.className = 'shared-list-info';
      const name = document.createElement('span');
      name.className = 'shared-list-name';
      name.textContent = data.name || 'Untitled list';
      const count = document.createElement('span');
      count.className = 'shared-list-count';
      const n = (data.itemIds || []).length;
      const itemsText = `${n} item${n === 1 ? '' : 's'}`;
      count.textContent = data.eventDate
        ? `${formatEventDate(data.eventDate)} · ${itemsText}`
        : itemsText;
      const revealReady = data.eventDate && todayPacificYmd() > data.eventDate;
      if (data.eventDate && !revealReady) {
        count.textContent += ` · Reveal opens ${formatEventDate(dayAfter(data.eventDate))}`;
      }
      info.appendChild(name);
      info.appendChild(count);

      const actions = document.createElement('div');
      actions.className = 'shared-list-actions';

      const editBtn = document.createElement('button');
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => openCreateSharePanel({ id: doc.id, ...data }));

      const copyBtn = document.createElement('button');
      copyBtn.textContent = 'Copy Link';
      copyBtn.addEventListener('click', () => copyShareLink(doc.id, copyBtn));

      const delBtn = document.createElement('button');
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => deleteSharedList(doc.id));

      if (revealReady) {
        const revealBtn = document.createElement('button');
        revealBtn.className = 'reveal-btn';
        revealBtn.textContent = data.revealedAt ? 'See gifts' : '\ud83c\udf81 Reveal';
        revealBtn.addEventListener('click', () => openReveal(doc.id, data.name || 'Untitled list'));
        actions.appendChild(revealBtn);
      }
      actions.appendChild(editBtn);
      actions.appendChild(copyBtn);
      actions.appendChild(delBtn);

      li.appendChild(info);
      li.appendChild(actions);
      sharedListsUl.appendChild(li);
    });
  } catch (err) {
    console.error('Error loading shared lists:', err);
  }
}

function buildShareUrl(shareId) {
  return `${window.location.origin}/share.html?id=${shareId}`;
}

async function copyShareLink(shareId, btn) {
  const url = buildShareUrl(shareId);
  try {
    await navigator.clipboard.writeText(url);
    const original = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.textContent = original; }, 1500);
  } catch (err) {
    prompt('Copy this link:', url);
  }
}

async function deleteSharedList(shareId) {
  if (!confirm('Delete this shared list? The link will stop working.')) return;
  try {
    await db.collection('sharedLists').doc(shareId).delete();
    loadSharedLists();
  } catch (err) {
    console.error('Error deleting shared list:', err);
    alert("Couldn't delete that list. Please try again.");
  }
}

// "2026-12-25" -> "Dec 25, 2026". Built from parts (not new Date("2026-12-25"))
// so the date never shifts a day because of time zones.
function formatEventDate(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric'
  });
}

function updateDateClearBtn() {
  shareListDateClear.classList.toggle('hidden', !shareListDateInput.value);
}
shareListDateInput.addEventListener('input', updateDateClearBtn);
shareListDateInput.addEventListener('change', updateDateClearBtn);
shareListDateClear.addEventListener('click', () => {
  shareListDateInput.value = '';
  updateDateClearBtn();
});

// "Share with circles" checkboxes, plus tags for any occasions the list is in.
function renderShareWith(checkedCircleIds) {
  const circles = window.FinderyCircles ? window.FinderyCircles.getCircles() : [];
  const esc = window.FinderyCircles ? window.FinderyCircles.esc : (x) => x;
  shareWithSection.classList.toggle('hidden', circles.length === 0 && editorOccasionRefs.length === 0);
  shareWithCircles.innerHTML = circles.map(c => `
    <label class="share-with-row">
      <input type="checkbox" value="${esc(c.id)}" ${checkedCircleIds.includes(c.id) ? 'checked' : ''}>
      <span>${esc(c.name)}</span>
    </label>`).join('');
  renderOccasionTags();
}

async function renderOccasionTags() {
  shareOccasionTags.innerHTML = '';
  if (!editorOccasionRefs.length || !window.FinderyCircles) return;
  const described = await Promise.all(editorOccasionRefs.map(ref => window.FinderyCircles.describeOccasionRef(ref)));
  shareOccasionTags.innerHTML = '';
  described.forEach(d => {
    const tag = document.createElement('span');
    tag.className = 'occasion-tag';
    tag.textContent = `Part of ${d.label}`;
    const x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', `Remove from ${d.label}`);
    x.textContent = '×';
    x.addEventListener('click', () => {
      editorOccasionRefs = editorOccasionRefs.filter(r => r !== d.ref);
      renderOccasionTags();
    });
    tag.appendChild(x);
    shareOccasionTags.appendChild(tag);
  });
}

// existingList: null to create a new list, or { id, name, eventDate, itemIds, circleIds, occasionRefs } to edit one.
// prefill (new lists only): { name, eventDate, circleId, occasionRef } when made from an occasion.
function openCreateSharePanel(existingList, prefill) {
  const list = existingList && existingList.id ? existingList : null;
  const pre = !list && prefill ? prefill : null;
  editingShareId = list ? list.id : null;

  shareCreateHeading.textContent = list ? 'Edit list' : 'New shared list';
  shareCreateConfirm.textContent = list ? 'Save changes' : 'Create list';
  shareListNameInput.value = list ? (list.name || '') : (pre && pre.name ? pre.name : '');
  shareListDateInput.value = list && list.eventDate ? list.eventDate : (pre && pre.eventDate ? pre.eventDate : '');

  editorOccasionRefs = list && Array.isArray(list.occasionRefs) ? list.occasionRefs.slice()
    : (pre && pre.occasionRef ? [pre.occasionRef] : []);
  const startingCircles = list && Array.isArray(list.circleIds) ? list.circleIds
    : (pre && pre.circleId ? [pre.circleId] : []);
  renderShareWith(startingCircles);
  updateDateClearBtn();
  shareItemChecklist.innerHTML = '';

  const selectedIds = new Set(list && Array.isArray(list.itemIds) ? list.itemIds : []);

  allItems.forEach(item => {
    const li = document.createElement('li');

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = item.id;
    checkbox.checked = selectedIds.has(item.id);

    const img = document.createElement('img');
    img.src = item.imageUrl || 'icons/icon-96.png';
    img.alt = '';

    const label = document.createElement('span');
    label.textContent = item.name;

    li.appendChild(checkbox);
    li.appendChild(img);
    li.appendChild(label);
    shareItemChecklist.appendChild(li);
  });

  showSharePanel('create');
}

async function createSharedList() {
  const name = shareListNameInput.value.trim();
  const checkedIds = Array.from(shareItemChecklist.querySelectorAll('input[type="checkbox"]:checked'))
    .map(cb => cb.value);

  if (!name) {
    alert('Give your list a name first.');
    return;
  }
  if (checkedIds.length === 0) {
    alert('Select at least one item to include.');
    return;
  }

  const eventDate = shareListDateInput.value || null; // "YYYY-MM-DD" or null

  // Circles ticked in the editor. A list in an occasion is always shared with
  // that occasion's circle; unticking the circle takes it out of the occasion.
  const tickedCircles = Array.from(shareWithCircles.querySelectorAll('input[type="checkbox"]:checked')).map(cb => cb.value);
  const shownCircles = Array.from(shareWithCircles.querySelectorAll('input[type="checkbox"]')).map(cb => cb.value);
  const occasionRefs = editorOccasionRefs.filter(ref => {
    const circleId = ref.split('/')[0];
    return !shownCircles.includes(circleId) || tickedCircles.includes(circleId);
  });
  const circleIds = Array.from(new Set([...tickedCircles, ...occasionRefs.map(r => r.split('/')[0])]));

  shareCreateConfirm.disabled = true;
  try {
    if (editingShareId) {
      await db.collection('sharedLists').doc(editingShareId).update({
        name,
        eventDate,
        circleIds,
        occasionRefs,
        itemIds: checkedIds,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      const savedId = editingShareId;
      editingShareId = null;
      if (occasionRefs.length && window.FinderyCircles) window.FinderyCircles.announceLists(savedId);
      showSharePanel('list');
      await loadSharedLists();
      return;
    }

    const newDocRef = db.collection('sharedLists').doc();
    await newDocRef.set({
      ownerId: currentUser.uid,
      name,
      eventDate,
      circleIds,
      occasionRefs,
      itemIds: checkedIds,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    if (occasionRefs.length && window.FinderyCircles) window.FinderyCircles.announceLists(newDocRef.id);
    shareResultLink.value = buildShareUrl(newDocRef.id);
    showSharePanel('result');
  } catch (err) {
    console.error('Error saving shared list:', err);
    alert(editingShareId
      ? "Couldn't save your changes. Please try again."
      : "Couldn't create that list. Please try again.");
  } finally {
    shareCreateConfirm.disabled = false;
  }
}

shareListsBtn.addEventListener('click', openSharedListsModal);
sharePanelListClose.addEventListener('click', closeSharedListsModal);
shareNewBtn.addEventListener('click', () => openCreateSharePanel(null));
shareCreateCancel.addEventListener('click', () => {
  editingShareId = null;
  showSharePanel('list');
});
shareCreateConfirm.addEventListener('click', createSharedList);
shareCopyLinkBtn.addEventListener('click', () => {
  shareResultLink.select();
  copyShareLink(shareResultLink.value.split('id=')[1], shareCopyLinkBtn);
});
shareResultDone.addEventListener('click', async () => {
  showSharePanel('list');
  await loadSharedLists();
});
sharedListsModal.addEventListener('click', (e) => {
  if (e.target === sharedListsModal) closeSharedListsModal();
});

// ===== Service worker registration =====
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      swRegistration = await navigator.serviceWorker.register('/sw.js');
    } catch (err) {
      console.warn('Service worker registration failed:', err);
    }
  });
}

// ===== Price-drop push notifications =====
function updateNotifBtnState(enabled) {
  notifBtn.classList.toggle('active', enabled);
  notifBtn.title = enabled ? 'Price drop alerts are on' : 'Turn on price drop alerts';
}

async function refreshNotifBtnState() {
  if (!('Notification' in window)) {
    notifBtn.style.display = 'none';
    return;
  }
  updateNotifBtnState(Notification.permission === 'granted');
}

notifBtn.addEventListener('click', async () => {
  if (Notification.permission === 'granted') {
    alert('Price drop alerts are already on for this device.');
    return;
  }
  if (Notification.permission === 'denied') {
    alert("Notifications are blocked for this site in your browser/phone settings. You'll need to re-enable them there first.");
    return;
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return;

    const reg = swRegistration || await navigator.serviceWorker.ready;
    const messaging = firebase.messaging();
    const token = await messaging.getToken({ vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });

    await db.collection('users').doc(currentUser.uid).set({ fcmToken: token }, { merge: true });
    updateNotifBtnState(true);
  } catch (err) {
    console.error('Error enabling notifications:', err);
    alert("Couldn't enable notifications on this device. Please try again.");
  }
});

// Foreground messages (app open and in view) aren't auto-displayed by FCM,
// so show a small in-app toast instead.
try {
  firebase.messaging().onMessage((payload) => {
    showToast(payload.notification?.title, payload.notification?.body);
  });
} catch (err) {
  // Messaging isn't supported in this context (e.g. some in-app browsers) — skip silently.
}

// action (optional): { label, onClick } shows a button, e.g. Undo.
function showToast(title, body, action) {
  const toast = document.createElement('div');
  toast.className = 'app-toast' + (action ? ' app-toast-action' : '');
  const text = document.createElement('div');
  text.className = 'app-toast-text';
  const strong = document.createElement('strong');
  strong.textContent = title || 'Findery';
  text.appendChild(strong);
  if (body) {
    text.appendChild(document.createElement('br'));
    text.appendChild(document.createTextNode(body));
  }
  toast.appendChild(text);
  const hide = () => {
    toast.classList.remove('visible');
    setTimeout(() => toast.remove(), 300);
  };
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'app-toast-btn';
    btn.textContent = action.label;
    btn.addEventListener('click', () => { hide(); action.onClick(); });
    toast.appendChild(btn);
  }
  document.body.appendChild(toast);
  setTimeout(() => toast.classList.add('visible'), 10);
  setTimeout(hide, action ? 6000 : 5000);
}
