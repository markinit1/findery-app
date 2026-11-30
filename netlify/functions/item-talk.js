const crypto = require('crypto');
const { getDb, admin } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond, parseBody, cleanText } = require('./_lib/http');
const { sendToUsers, giversForList } = require('./_lib/push');

// Questions about an item, and the givers-only chat.
//
// Storage (server-only; no database rules, so the app can't read it directly):
//   itemTalk/{ownerUid}_{itemId}/questions/{id} = { text, askerUid, guestId, askerName,
//        anonymous, askedAtMs, answer, answeredAtMs, viaListId }
//   itemTalk/{ownerUid}_{itemId}/chat/{id}      = { text, senderUid, guestId, senderName, sentAtMs }
// Both are about the owner's item, so they follow it across every list it's on.
//
// Privacy:
//   - Anonymous questions never return a name to anyone, including the owner.
//   - The chat is never returned to the item's owner, and owners can't post to it.
//
// GET  ?shareId=...                           -> counts per item on that list
// GET  ?shareId=...&itemId=...[&guestId=]     -> { questions, chat (not for the owner) }
// GET  ?itemId=...                            -> owner only, from the app: { questions }
// POST { action: 'ask',    shareId, itemId, text, anonymous, guestId?, guestName? }
// POST { action: 'answer', itemId, questionId, text }          (owner only)
// POST { action: 'chat',   shareId, itemId, text, guestId?, guestName? }

const MAX_TEXT = 500;

function cleanGuestId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null;
}

function cleanMessage(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT);
}

function talkRef(db, ownerUid, itemId) {
  return db.collection('itemTalk').doc(`${ownerUid}_${itemId}`);
}

async function loadList(db, shareId) {
  if (typeof shareId !== 'string' || !shareId) return null;
  const snap = await db.collection('sharedLists').doc(shareId).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

async function displayNameFor(db, uid) {
  const snap = await db.collection('users').doc(uid).get();
  return (snap.exists && snap.data().displayName) || null;
}

function publicQuestion(q, id, viewer) {
  return {
    id,
    text: q.text,
    by: q.anonymous ? null : (q.askerName || null),
    anonymous: !!q.anonymous,
    mine: !!((viewer.uid && q.askerUid === viewer.uid) || (viewer.guestId && q.guestId === viewer.guestId)),
    askedAtMs: q.askedAtMs || 0,
    answer: q.answer || null,
    answeredAtMs: q.answeredAtMs || null
  };
}

function publicChat(m, id, viewer) {
  return {
    id,
    text: m.text,
    by: m.senderName || 'Guest',
    mine: !!((viewer.uid && m.senderUid === viewer.uid) || (viewer.guestId && m.guestId === viewer.guestId)),
    sentAtMs: m.sentAtMs || 0
  };
}

exports.handler = async (event) => {
  const db = getDb();
  const viewerUid = await getViewerUid(event);

  try {
    if (event.httpMethod === 'GET') {
      const q = event.queryStringParameters || {};
      const viewer = { uid: viewerUid, guestId: viewerUid ? null : cleanGuestId(q.guestId) };

      // Owner, from the app: questions about one of their own items.
      if (!q.shareId && q.itemId) {
        if (!viewerUid) return respond(401, { success: false, reason: 'sign_in_required' });
        const item = await db.collection('users').doc(viewerUid).collection('items').doc(String(q.itemId)).get();
        if (!item.exists) return respond(404, { success: false, reason: 'item_not_found' });
        const qs = await talkRef(db, viewerUid, item.id).collection('questions').get();
        const questions = qs.docs.map(d => publicQuestion(d.data(), d.id, viewer)).sort((a, b) => a.askedAtMs - b.askedAtMs);
        return respond(200, { success: true, questions, isOwner: true });
      }

      const list = await loadList(db, q.shareId);
      if (!list) return respond(404, { success: false, reason: 'not_found' });
      const isOwner = !!viewerUid && viewerUid === list.ownerId;

      // Counts for every item on the list (for the little badges on each card).
      if (!q.itemId) {
        const counts = {};
        await Promise.all((list.itemIds || []).map(async (itemId) => {
          const ref = talkRef(db, list.ownerId, itemId);
          const [qs, chat] = await Promise.all([ref.collection('questions').get(), isOwner ? null : ref.collection('chat').get()]);
          const questions = qs.docs.length;
          const unanswered = qs.docs.filter(d => !d.data().answer).length;
          const chatCount = chat ? chat.docs.length : 0;
          if (questions || chatCount) counts[itemId] = { questions, unanswered, chat: chatCount };
        }));
        return respond(200, { success: true, counts, isOwner });
      }

      const itemId = String(q.itemId);
      if (!(list.itemIds || []).includes(itemId)) return respond(400, { success: false, reason: 'item_not_in_list' });
      const ref = talkRef(db, list.ownerId, itemId);
      const qs = await ref.collection('questions').get();
      const questions = qs.docs.map(d => publicQuestion(d.data(), d.id, viewer)).sort((a, b) => a.askedAtMs - b.askedAtMs);
      let chat = null;
      if (!isOwner) {
        const cs = await ref.collection('chat').get();
        chat = cs.docs.map(d => publicChat(d.data(), d.id, viewer)).sort((a, b) => a.sentAtMs - b.sentAtMs);
      }
      return respond(200, { success: true, questions, chat, isOwner });
    }

    if (event.httpMethod !== 'POST') return respond(405, { success: false, reason: 'method_not_allowed' });
    const body = parseBody(event);
    if (!body) return respond(400, { success: false, reason: 'bad_request' });
    const text = cleanMessage(body.text);
    if (!text) return respond(400, { success: false, reason: 'empty' });

    if (body.action === 'answer') {
      if (!viewerUid) return respond(401, { success: false, reason: 'sign_in_required' });
      const itemId = String(body.itemId || '');
      const itemSnap = await db.collection('users').doc(viewerUid).collection('items').doc(itemId).get();
      if (!itemSnap.exists) return respond(403, { success: false, reason: 'not_your_item' });
      const qRef = talkRef(db, viewerUid, itemId).collection('questions').doc(String(body.questionId || 'x'));
      const qSnap = await qRef.get();
      if (!qSnap.exists) return respond(404, { success: false, reason: 'question_not_found' });
      await qRef.update({ answer: text, answeredAtMs: Date.now() });
      const question = qSnap.data();
      if (question.askerUid) {
        const ownerName = (await displayNameFor(db, viewerUid)) || 'They';
        await sendToUsers(db, [question.askerUid], {
          title: `${ownerName} answered your question`,
          body: `${itemSnap.data().name || 'Your question'}: ${text.slice(0, 120)}`,
          path: question.viaListId ? `/share.html?id=${encodeURIComponent(question.viaListId)}` : '/'
        });
      }
      return respond(200, { success: true });
    }

    if (body.action !== 'ask' && body.action !== 'chat') return respond(400, { success: false, reason: 'unknown_action' });

    const list = await loadList(db, body.shareId);
    if (!list) return respond(404, { success: false, reason: 'not_found' });
    const itemId = String(body.itemId || '');
    if (!(list.itemIds || []).includes(itemId)) return respond(400, { success: false, reason: 'item_not_in_list' });
    if (viewerUid && viewerUid === list.ownerId) return respond(403, { success: false, reason: 'owner_cannot_post' });
    const guestId = viewerUid ? null : cleanGuestId(body.guestId);
    if (!viewerUid && !guestId) return respond(400, { success: false, reason: 'missing_guest_id' });

    const name = viewerUid ? await displayNameFor(db, viewerUid) : (cleanText(body.guestName, 30) || null);
    const itemSnap = await db.collection('users').doc(list.ownerId).collection('items').doc(itemId).get();
    const itemName = (itemSnap.exists && itemSnap.data().name) || 'an item';
    const ref = talkRef(db, list.ownerId, itemId);
    const id = crypto.randomBytes(10).toString('hex');

    if (body.action === 'ask') {
      const anonymous = !!body.anonymous;
      await ref.collection('questions').doc(id).set({
        text, askerUid: viewerUid || null, guestId: guestId || null,
        askerName: anonymous ? null : name, anonymous,
        askedAtMs: Date.now(), answer: null, answeredAtMs: null, viaListId: list.id
      });
      await sendToUsers(db, [list.ownerId], {
        title: `A question about ${itemName}`,
        body: `${anonymous || !name ? 'Someone' : name} asked: ${text.slice(0, 120)}`,
        path: `/?item=${encodeURIComponent(itemId)}`
      });
      return respond(200, { success: true, id });
    }

    // Givers-only chat
    await ref.collection('chat').doc(id).set({
      text, senderUid: viewerUid || null, guestId: guestId || null,
      senderName: name || 'Guest', sentAtMs: Date.now()
    });
    const givers = (await giversForList(db, list)).filter(uid => uid !== viewerUid);
    await sendToUsers(db, givers, {
      title: `Givers' chat: ${itemName}`,
      body: `${name || 'A guest'}: ${text.slice(0, 120)}`,
      path: `/share.html?id=${encodeURIComponent(list.id)}`
    });
    return respond(200, { success: true, id });
  } catch (err) {
    console.error('item-talk error:', err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
