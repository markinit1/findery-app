const crypto = require('crypto');
const { getDb } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond, parseBody, cleanText } = require('./_lib/http');
const { sendToUsers } = require('./_lib/push');

// Friends, sending items, and asking for / sharing lists (Drop 7).
//
// Storage:
//   users/{uid}.friendCode                 your personal friend link code
//   friendCodes/{code} = { uid }           lookup (server-only: no database rule)
//   users/{uid}/friends/{friendUid} = { name, sinceMs }        (both sides)
//   users/{uid}/inbox/{id} = { type, fromUid, fromName, sentAtMs, note, ... }
//       type 'item'        item: { name, price, store, url, imageUrl }
//       type 'listRequest' (someone would like to see your wishlist)
//       type 'list'        listId, listName
// The app can read its own friends and inbox (they're under users/{uid}),
// and deletes inbox entries itself. Everything that touches someone else
// goes through here.
//
// POST { action, ... } with "Authorization: Bearer <Firebase ID token>".
//   myCode                     -> { code }   (made on first use)
//   newCode                    -> { code }   (the old link stops working)
//   addByCode { code }         -> { friend: { uid, name }, already }
//   addDirect { uid }          (people you share a circle with)
//   remove    { uid }
//   sendItem  { to, itemId, note? }
//   requestList { to, note? }
//   sendList  { to, listId, note? }
//
// You can send things to friends, and to anyone you share a circle with.

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newCode() {
  let code = '';
  for (const b of crypto.randomBytes(9)) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return code;
}

async function nameOf(db, uid) {
  const snap = await db.collection('users').doc(uid).get();
  return (snap.exists && snap.data().displayName) || 'Someone';
}

async function areFriends(db, a, b) {
  return (await db.collection('users').doc(a).collection('friends').doc(b).get()).exists;
}

async function shareACircle(db, a, b) {
  const circles = await db.collection('circles').where('memberIds', 'array-contains', a).get();
  return circles.docs.some(d => (d.data().memberIds || []).includes(b));
}

async function canReach(db, from, to) {
  if (!to || to === from) return false;
  return (await areFriends(db, from, to)) || (await shareACircle(db, from, to));
}

async function makeFriends(db, a, b) {
  const [aName, bName] = await Promise.all([nameOf(db, a), nameOf(db, b)]);
  const now = Date.now();
  await db.collection('users').doc(a).collection('friends').doc(b).set({ name: bName, sinceMs: now });
  await db.collection('users').doc(b).collection('friends').doc(a).set({ name: aName, sinceMs: now });
  return { aName, bName };
}

async function deliver(db, to, entry) {
  const id = crypto.randomBytes(10).toString('hex');
  await db.collection('users').doc(to).collection('inbox').doc(id).set({ ...entry, sentAtMs: Date.now() });
  return id;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return respond(405, { success: false, reason: 'method_not_allowed' });
  const uid = await getViewerUid(event);
  if (!uid) return respond(401, { success: false, reason: 'sign_in_required' });
  const body = parseBody(event);
  if (!body) return respond(400, { success: false, reason: 'bad_request' });
  const db = getDb();
  const note = cleanText(body.note, 200) || null;

  try {
    switch (body.action) {
      case 'myCode':
      case 'newCode': {
        const userRef = db.collection('users').doc(uid);
        const user = (await userRef.get()).data() || {};
        // The code on your user record is only trusted if the server-only
        // lookup agrees it's yours (the app can edit your user record).
        let ownsCode = false;
        if (typeof user.friendCode === 'string' && user.friendCode) {
          const mapping = await db.collection('friendCodes').doc(user.friendCode).get();
          ownsCode = mapping.exists && mapping.data().uid === uid;
        }
        if (body.action === 'myCode' && ownsCode) return respond(200, { success: true, code: user.friendCode });
        if (ownsCode) await db.collection('friendCodes').doc(user.friendCode).delete();
        const code = newCode();
        await db.collection('friendCodes').doc(code).set({ uid });
        await userRef.set({ friendCode: code }, { merge: true });
        return respond(200, { success: true, code });
      }

      case 'addByCode': {
        const code = cleanText(body.code, 20).toUpperCase();
        const snap = code ? await db.collection('friendCodes').doc(code).get() : null;
        if (!snap || !snap.exists) return respond(404, { success: false, reason: 'code_not_found' });
        const other = snap.data().uid;
        if (other === uid) return respond(400, { success: false, reason: 'self' });
        const already = await areFriends(db, uid, other);
        const { aName, bName } = await makeFriends(db, uid, other);
        if (!already) {
          await sendToUsers(db, [other], {
            title: 'New friend on Findery',
            body: `${aName} added you as a friend. You can now send each other finds and share lists.`,
            path: '/?people=1'
          });
        }
        return respond(200, { success: true, friend: { uid: other, name: bName }, already });
      }

      case 'addDirect': {
        const other = String(body.uid || '');
        if (!other || other === uid) return respond(400, { success: false, reason: 'bad_user' });
        if (!(await shareACircle(db, uid, other))) return respond(403, { success: false, reason: 'not_connected' });
        const already = await areFriends(db, uid, other);
        const { aName, bName } = await makeFriends(db, uid, other);
        if (!already) {
          await sendToUsers(db, [other], {
            title: 'New friend on Findery',
            body: `${aName} added you as a friend.`,
            path: '/?people=1'
          });
        }
        return respond(200, { success: true, friend: { uid: other, name: bName }, already });
      }

      case 'remove': {
        const other = String(body.uid || '');
        if (!other) return respond(400, { success: false, reason: 'bad_user' });
        await db.collection('users').doc(uid).collection('friends').doc(other).delete();
        await db.collection('users').doc(other).collection('friends').doc(uid).delete();
        return respond(200, { success: true });
      }

      case 'sendItem': {
        const to = String(body.to || '');
        if (!(await canReach(db, uid, to))) return respond(403, { success: false, reason: 'not_connected' });
        const itemSnap = await db.collection('users').doc(uid).collection('items').doc(String(body.itemId || 'x')).get();
        if (!itemSnap.exists) return respond(404, { success: false, reason: 'item_not_found' });
        const it = itemSnap.data();
        const fromName = await nameOf(db, uid);
        await deliver(db, to, {
          type: 'item', fromUid: uid, fromName, note,
          item: {
            name: it.name || 'A find',
            price: typeof it.price === 'number' ? it.price : null,
            store: it.store || '',
            url: it.url || '',
            imageUrl: it.imageUrl || ''
          }
        });
        await sendToUsers(db, [to], {
          title: `${fromName} sent you a find`,
          body: `${it.name || 'Something'}${note ? ` — "${note}"` : ''}`,
          path: '/?inbox=1'
        });
        return respond(200, { success: true });
      }

      case 'requestList': {
        const to = String(body.to || '');
        if (!(await canReach(db, uid, to))) return respond(403, { success: false, reason: 'not_connected' });
        const fromName = await nameOf(db, uid);
        await deliver(db, to, { type: 'listRequest', fromUid: uid, fromName, note });
        await sendToUsers(db, [to], {
          title: `${fromName} would love to see your wishlist`,
          body: note || 'Open Findery to share a list with them.',
          path: '/?inbox=1'
        });
        return respond(200, { success: true });
      }

      case 'sendList': {
        const to = String(body.to || '');
        if (!(await canReach(db, uid, to))) return respond(403, { success: false, reason: 'not_connected' });
        const listSnap = await db.collection('sharedLists').doc(String(body.listId || 'x')).get();
        if (!listSnap.exists || listSnap.data().ownerId !== uid) return respond(403, { success: false, reason: 'not_your_list' });
        const fromName = await nameOf(db, uid);
        await deliver(db, to, { type: 'list', fromUid: uid, fromName, note, listId: listSnap.id, listName: listSnap.data().name || 'Wishlist' });
        await sendToUsers(db, [to], {
          title: `${fromName} shared a wishlist with you`,
          body: listSnap.data().name || 'Open Findery to see it.',
          path: '/?inbox=1'
        });
        return respond(200, { success: true });
      }

      default:
        return respond(400, { success: false, reason: 'unknown_action' });
    }
  } catch (err) {
    console.error('friends error:', body.action, err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
