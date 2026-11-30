const { getDb, admin } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond, parseBody, cleanText } = require('./_lib/http');
const { sendToUsers } = require('./_lib/push');

// The list owner's side of gifts. Everything here is about YOUR items, and
// none of it reveals claims early except where the design says so:
//
// POST { action, ... } with "Authorization: Bearer <Firebase ID token>".
//   reveal         { listId }               After the event date: marks every claimed item on the
//                                           list as Received, from whoever claimed it.
//   markReceived   { itemId, fromName? }    "Received as a gift". The name you type wins; if you
//                                           leave it blank and someone claimed it, their name is used.
//   unmarkReceived { itemId }
//   boughtMyself   { itemId, purchased }    The purchased checkbox. If someone had claimed the item,
//                                           they get a quiet heads-up; you learn nothing.
//   deleteItem     { itemId }               Deletes the item. Anyone who claimed it gets a heads-up,
//                                           and their claims are cleared.

const TZ = 'America/Los_Angeles';

function todayYmd(now) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now || new Date());
  const get = (t) => parts.find(p => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// Reveal opens the day after the event, in the family's time zone.
function revealOpen(eventDate, now) {
  return typeof eventDate === 'string' && todayYmd(now) > eventDate;
}

// Every active claim on this item, across all of the owner's lists.
async function claimsForItem(db, ownerUid, itemId) {
  // One simple query (no special index needed), then filter here.
  const lists = await db.collection('sharedLists').where('ownerId', '==', ownerUid).get();
  const found = [];
  for (const listDoc of lists.docs) {
    if (!(listDoc.data().itemIds || []).includes(itemId)) continue;
    const ref = db.collection('sharedListClaims').doc(listDoc.id).collection('claims').doc(itemId);
    const snap = await ref.get();
    if (snap.exists && snap.data().claimed) {
      found.push({ ref, listId: listDoc.id, listName: listDoc.data().name || 'a list', ...snap.data() });
    }
  }
  return found;
}

async function ownerFirstName(db, uid) {
  const snap = await db.collection('users').doc(uid).get();
  return (snap.exists && snap.data().displayName) || 'They';
}

function itemRef(db, uid, itemId) {
  return db.collection('users').doc(uid).collection('items').doc(itemId);
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return respond(405, { success: false, reason: 'method_not_allowed' });

  const uid = await getViewerUid(event);
  if (!uid) return respond(401, { success: false, reason: 'sign_in_required' });

  const body = parseBody(event);
  if (!body) return respond(400, { success: false, reason: 'bad_request' });

  const db = getDb();
  const FieldValue = admin.firestore.FieldValue;

  try {
    switch (body.action) {
      case 'reveal': {
        if (typeof body.listId !== 'string' || !body.listId) return respond(400, { success: false, reason: 'missing_list' });
        const listRef = db.collection('sharedLists').doc(body.listId);
        const listSnap = await listRef.get();
        if (!listSnap.exists || listSnap.data().ownerId !== uid) return respond(403, { success: false, reason: 'not_your_list' });
        const list = listSnap.data();
        if (!list.eventDate) return respond(400, { success: false, reason: 'no_event_date' });
        if (!revealOpen(list.eventDate, new Date())) {
          return respond(403, { success: false, reason: 'too_early', opensAfter: list.eventDate });
        }

        const claimsSnap = await db.collection('sharedListClaims').doc(body.listId).collection('claims').get();
        const gifts = [];
        for (const c of claimsSnap.docs) {
          const claim = c.data();
          if (!claim.claimed) continue;
          const iRef = itemRef(db, uid, c.id);
          const iSnap = await iRef.get();
          if (!iSnap.exists) continue;
          const item = iSnap.data();
          const from = claim.claimerName || null;
          if (!item.received) {
            await iRef.update({ received: true, receivedFrom: from, receivedAt: FieldValue.serverTimestamp() });
          }
          gifts.push({ itemId: c.id, name: item.name || 'Item', from: item.received ? (item.receivedFrom || from) : from });
        }
        if (!list.revealedAt) await listRef.update({ revealedAt: FieldValue.serverTimestamp() });
        return respond(200, { success: true, gifts });
      }

      case 'markReceived': {
        const iRef = itemRef(db, uid, String(body.itemId || ''));
        if (!body.itemId || !(await iRef.get()).exists) return respond(404, { success: false, reason: 'item_not_found' });
        let from = cleanText(body.fromName, 30) || null;
        if (!from) {
          const claims = await claimsForItem(db, uid, body.itemId);
          const named = claims.find(c => c.claimerName);
          from = named ? named.claimerName : null;
        }
        await iRef.update({ received: true, receivedFrom: from, receivedAt: FieldValue.serverTimestamp() });
        return respond(200, { success: true, from });
      }

      case 'unmarkReceived': {
        const iRef = itemRef(db, uid, String(body.itemId || ''));
        if (!body.itemId || !(await iRef.get()).exists) return respond(404, { success: false, reason: 'item_not_found' });
        await iRef.update({ received: false, receivedFrom: null, receivedAt: null });
        return respond(200, { success: true });
      }

      case 'boughtMyself': {
        const iRef = itemRef(db, uid, String(body.itemId || ''));
        const iSnap = body.itemId ? await iRef.get() : null;
        if (!iSnap || !iSnap.exists) return respond(404, { success: false, reason: 'item_not_found' });
        const purchased = !!body.purchased;
        await iRef.update({ purchased, purchasedAt: purchased ? FieldValue.serverTimestamp() : null });
        if (purchased) {
          const claims = (await claimsForItem(db, uid, body.itemId)).filter(c => !c.given && c.claimerUid);
          if (claims.length) {
            const owner = await ownerFirstName(db, uid);
            await sendToUsers(db, claims.map(c => c.claimerUid), {
              title: 'Heads-up about a gift you claimed',
              body: `${owner} bought ${iSnap.data().name || 'an item'} for themselves. You may want to pick something else.`,
              path: `/share.html?id=${encodeURIComponent(claims[0].listId)}`
            });
          }
        }
        // Deliberately says nothing about claims, so the owner learns nothing.
        return respond(200, { success: true });
      }

      case 'deleteItem': {
        const iRef = itemRef(db, uid, String(body.itemId || ''));
        const iSnap = body.itemId ? await iRef.get() : null;
        if (!iSnap || !iSnap.exists) return respond(404, { success: false, reason: 'item_not_found' });
        const claims = await claimsForItem(db, uid, body.itemId);
        const toTell = claims.filter(c => !c.given && c.claimerUid).map(c => c.claimerUid);
        if (toTell.length) {
          const owner = await ownerFirstName(db, uid);
          await sendToUsers(db, toTell, {
            title: 'Heads-up about a gift you claimed',
            body: `${owner} took ${iSnap.data().name || 'an item'} off their list. You may want to pick something else.`,
            path: `/share.html?id=${encodeURIComponent(claims[0].listId)}`
          });
        }
        for (const c of claims) await c.ref.delete();
        // Price history lives under the item; remove it too.
        const history = await iRef.collection('priceHistory').get();
        for (const h of history.docs) await h.ref.delete();
        await iRef.delete();
        return respond(200, { success: true });
      }

      default:
        return respond(400, { success: false, reason: 'unknown_action' });
    }
  } catch (err) {
    console.error('gifts error:', body.action, err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};

exports._revealOpen = revealOpen;
