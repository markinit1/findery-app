// Givers' chat: one conversation per wishlist (Drop 14), replacing the old
// per-item chats so people can actually find them. The list's owner can never
// read or post. Messages can be tagged with an item from the list.
//
// Data (server-only, no Firestore rules):
//   listChat/{listId}                  = { lastMs, lastText, lastBy, lastSenderUid, count, participantUids[], migratedAtMs }
//   listChat/{listId}/messages/{id}    = { text, senderUid, guestId, senderName, sentAtMs, itemId, itemName }
//   listChat/{listId}/reads/{uid}      = { lastReadMs }
//   users/{uid}/chats/{listId}         = { joinedMs }   (chats you joined outside your circles)
//
// GET  ?listId=...[&guestId=]                  -> { listName, ownerName, items, messages } (marks read)
// POST { action: 'send', listId, text, itemId?, guestId?, guestName? }
// POST { action: 'markRead', listId }
// POST { action: 'mine' }                      -> { chats: [...], unreadByList: {}, totalUnread }

const crypto = require('crypto');
const { getDb } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond, parseBody, cleanText } = require('./_lib/http');
const { sendToUsers, giversForList } = require('./_lib/push');

const MAX_TEXT = 500;

function cleanGuestId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null;
}

function cleanMessage(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT);
}

function validId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

async function loadList(db, listId) {
  if (!validId(listId)) return null;
  const snap = await db.collection('sharedLists').doc(listId).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

async function displayNameFor(db, uid) {
  const snap = await db.collection('users').doc(uid).get();
  return (snap.exists && snap.data().displayName) || null;
}

function chatRef(db, listId) {
  return db.collection('listChat').doc(listId);
}

// Bring over messages from the old per-item chats (once per list), tagged with their item.
async function ensureMigrated(db, list) {
  const ref = chatRef(db, list.id);
  const snap = await ref.get();
  if (snap.exists && snap.data().migratedAtMs) return snap.data();
  const copied = [];
  await Promise.all((list.itemIds || []).map(async (itemId) => {
    const old = await db.collection('itemTalk').doc(`${list.ownerId}_${itemId}`).collection('chat').get();
    if (old.empty) return;
    const itemSnap = await db.collection('users').doc(list.ownerId).collection('items').doc(itemId).get();
    const itemName = (itemSnap.exists && itemSnap.data().name) || 'an item';
    for (const d of old.docs) {
      const m = d.data();
      const msg = { text: m.text || '', senderUid: m.senderUid || null, guestId: m.guestId || null, senderName: m.senderName || 'Guest', sentAtMs: m.sentAtMs || 0, itemId, itemName };
      await ref.collection('messages').doc(`old_${itemId}_${d.id}`).set(msg);
      copied.push(msg);
    }
  }));
  const prev = snap.exists ? snap.data() : {};
  const last = copied.sort((a, b) => b.sentAtMs - a.sentAtMs)[0];
  const summary = { ...prev, migratedAtMs: Date.now() };
  if (last && (!prev.lastMs || last.sentAtMs > prev.lastMs)) {
    Object.assign(summary, { lastMs: last.sentAtMs, lastText: last.text.slice(0, 140), lastBy: last.senderName, lastSenderUid: last.senderUid });
  }
  summary.count = (prev.count || 0) + copied.length;
  summary.participantUids = Array.from(new Set([...(prev.participantUids || []), ...copied.map(m => m.senderUid).filter(Boolean)]));
  await ref.set(summary);
  return summary;
}

async function joinChat(db, list, uid) {
  if (!uid) return;
  const ref = chatRef(db, list.id);
  const snap = await ref.get();
  const prev = snap.exists ? snap.data() : {};
  const participants = Array.isArray(prev.participantUids) ? prev.participantUids : [];
  await Promise.all([
    participants.includes(uid) ? null : ref.set({ ...prev, participantUids: [...participants, uid] }),
    db.collection('users').doc(uid).collection('chats').doc(list.id).set({ joinedMs: Date.now() }, { merge: true })
  ]);
}

async function markRead(db, listId, uid) {
  if (!uid) return;
  await chatRef(db, listId).collection('reads').doc(uid).set({ lastReadMs: Date.now() });
}

function publicMessage(m, id, viewer) {
  return {
    id,
    text: m.text,
    by: m.senderName || 'Guest',
    mine: !!((viewer.uid && m.senderUid === viewer.uid) || (viewer.guestId && m.guestId === viewer.guestId)),
    sentAtMs: m.sentAtMs || 0,
    itemId: m.itemId || null,
    itemName: m.itemName || null
  };
}

// Every list whose givers' chat this person belongs to: lists shared with their
// circles (if the owner is still in that circle) plus chats they've opened.
async function myLists(db, uid) {
  const lists = new Map();
  const circles = await db.collection('circles').where('memberIds', 'array-contains', uid).get();
  await Promise.all(circles.docs.map(async (c) => {
    const members = c.data().memberIds || [];
    const snap = await db.collection('sharedLists').where('circleIds', 'array-contains', c.id).get();
    snap.docs.forEach(d => {
      const l = { id: d.id, ...d.data() };
      if (l.ownerId !== uid && members.includes(l.ownerId)) lists.set(l.id, l);
    });
  }));
  const joined = await db.collection('users').doc(uid).collection('chats').get();
  await Promise.all(joined.docs.map(async (d) => {
    if (lists.has(d.id)) return;
    const l = await loadList(db, d.id);
    if (l && l.ownerId !== uid) lists.set(l.id, l);
  }));
  return Array.from(lists.values());
}

function occasionChatPath(list) {
  const ref = (Array.isArray(list.occasionRefs) ? list.occasionRefs : []).find(r => typeof r === 'string' && /^[\w-]+\/[\w-]+$/.test(r));
  if (ref) {
    const [circle, occasion] = ref.split('/');
    return `/?circle=${encodeURIComponent(circle)}&occasion=${encodeURIComponent(occasion)}&chat=${encodeURIComponent(list.id)}`;
  }
  return `/share.html?id=${encodeURIComponent(list.id)}&chat=1`;
}

exports.handler = async (event) => {
  const db = getDb();
  const viewerUid = await getViewerUid(event);

  try {
    if (event.httpMethod === 'GET') {
      const q = event.queryStringParameters || {};
      const viewer = { uid: viewerUid, guestId: viewerUid ? null : cleanGuestId(q.guestId) };
      const list = await loadList(db, q.listId);
      if (!list) return respond(404, { success: false, reason: 'not_found' });
      if (viewerUid && viewerUid === list.ownerId) return respond(403, { success: false, reason: 'owner_hidden' });
      await ensureMigrated(db, list);
      const [msgs, ownerName, items] = await Promise.all([
        chatRef(db, list.id).collection('messages').get(),
        displayNameFor(db, list.ownerId),
        Promise.all((list.itemIds || []).map(async (id) => {
          const s = await db.collection('users').doc(list.ownerId).collection('items').doc(id).get();
          return s.exists && s.data().priority !== 'low' ? { id, name: s.data().name || 'Item' } : null;
        }))
      ]);
      const messages = msgs.docs.map(d => publicMessage(d.data(), d.id, viewer)).sort((a, b) => a.sentAtMs - b.sentAtMs);
      if (viewerUid) await Promise.all([markRead(db, list.id, viewerUid), joinChat(db, list, viewerUid)]);
      return respond(200, { success: true, listName: list.name || 'Wishlist', ownerName: ownerName || 'them', items: items.filter(Boolean), messages });
    }

    if (event.httpMethod !== 'POST') return respond(405, { success: false, reason: 'method_not_allowed' });
    const body = parseBody(event);
    if (!body) return respond(400, { success: false, reason: 'bad_request' });

    if (body.action === 'mine') {
      if (!viewerUid) return respond(401, { success: false, reason: 'sign_in_required' });
      const lists = await myLists(db, viewerUid);
      const chats = [];
      const unreadByList = {};
      const unreadByOccasion = {};   // "circleId/occasionId" -> unread
      let totalUnread = 0;
      await Promise.all(lists.map(async (list) => {
        const summary = await ensureMigrated(db, list);
        if (!summary.lastMs) return;
        const [readSnap, msgs, ownerName] = await Promise.all([
          chatRef(db, list.id).collection('reads').doc(viewerUid).get(),
          chatRef(db, list.id).collection('messages').get(),
          displayNameFor(db, list.ownerId)
        ]);
        const lastRead = readSnap.exists ? (readSnap.data().lastReadMs || 0) : 0;
        const unread = msgs.docs.filter(d => { const m = d.data(); return m.sentAtMs > lastRead && m.senderUid !== viewerUid; }).length;
        unreadByList[list.id] = unread;
        totalUnread += unread;
        (Array.isArray(list.occasionRefs) ? list.occasionRefs : []).forEach(ref => {
          unreadByOccasion[ref] = (unreadByOccasion[ref] || 0) + unread;
        });
        chats.push({
          listId: list.id, listName: list.name || 'Wishlist', ownerName: ownerName || 'Someone',
          lastMs: summary.lastMs, lastText: summary.lastText || '', lastBy: summary.lastBy || '', unread,
          occasionRefs: Array.isArray(list.occasionRefs) ? list.occasionRefs : []
        });
      }));
      chats.sort((a, b) => b.lastMs - a.lastMs);
      return respond(200, { success: true, chats, unreadByList, unreadByOccasion, totalUnread });
    }

    const list = await loadList(db, body.listId);
    if (!list) return respond(404, { success: false, reason: 'not_found' });
    if (viewerUid && viewerUid === list.ownerId) return respond(403, { success: false, reason: 'owner_hidden' });

    if (body.action === 'markRead') {
      if (!viewerUid) return respond(401, { success: false, reason: 'sign_in_required' });
      await markRead(db, list.id, viewerUid);
      return respond(200, { success: true });
    }

    if (body.action !== 'send') return respond(400, { success: false, reason: 'unknown_action' });
    const text = cleanMessage(body.text);
    if (!text) return respond(400, { success: false, reason: 'empty' });
    const guestId = viewerUid ? null : cleanGuestId(body.guestId);
    if (!viewerUid && !guestId) return respond(400, { success: false, reason: 'missing_guest_id' });
    const name = viewerUid ? (await displayNameFor(db, viewerUid)) || 'Someone' : (cleanText(body.guestName, 30) || 'Guest');

    let itemId = null;
    let itemName = null;
    if (body.itemId) {
      if (!validId(body.itemId) || !(list.itemIds || []).includes(body.itemId)) return respond(400, { success: false, reason: 'item_not_in_list' });
      const s = await db.collection('users').doc(list.ownerId).collection('items').doc(body.itemId).get();
      itemId = body.itemId;
      itemName = (s.exists && s.data().name) || 'an item';
    }

    await ensureMigrated(db, list);
    const now = Date.now();
    const id = `${now}_${crypto.randomBytes(5).toString('hex')}`;
    const ref = chatRef(db, list.id);
    await ref.collection('messages').doc(id).set({
      text, senderUid: viewerUid || null, guestId: guestId || null, senderName: name, sentAtMs: now, itemId, itemName
    });
    const summary = (await ref.get()).data() || {};
    await ref.set({
      ...summary, lastMs: now, lastText: text.slice(0, 140), lastBy: name, lastSenderUid: viewerUid || null, count: (summary.count || 0) + 1
    });
    if (viewerUid) await Promise.all([joinChat(db, list, viewerUid), markRead(db, list.id, viewerUid)]);

    // Tell the other givers: circle members plus anyone who joined the chat. Never the owner.
    const after = (await ref.get()).data() || {};
    const givers = new Set([...(await giversForList(db, list)), ...(Array.isArray(after.participantUids) ? after.participantUids : [])]);
    givers.delete(list.ownerId);
    if (viewerUid) givers.delete(viewerUid);
    const ownerName = (await displayNameFor(db, list.ownerId)) || 'their';
    await sendToUsers(db, Array.from(givers), {
      title: `Givers' chat: ${ownerName}'s list`,
      body: `${name}${itemName ? ` (about ${itemName})` : ''}: ${text.slice(0, 120)}`,
      // Lists in an occasion open the occasion with this chat showing; others open the list page.
      path: occasionChatPath(list)
    });
    return respond(200, { success: true, id, sentAtMs: now });
  } catch (err) {
    console.error('list-chat error:', err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
