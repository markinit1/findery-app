// "My shopping list" (Drop 17): everything you've said you'll get, across
// every list and occasion, grouped by person, with a private "Bought" check.
//
// GET  [?circle=X&occasion=Y]  (sign-in required)
//   -> { groups: [{ shareId, ownerName, listName, occasions, santaLimit, items, total, toBuy }],
//        totals: { items, toBuy, total, bought } }
// Bought / remove (un-claim) go through toggle-claim.
//
// Your claims are mirrored at users/{uid}/claims/{shareId}__{itemId} by
// toggle-claim. The first time this runs, it fills that in from claims you
// made before the shopping list existed (lists in your circles and chats).

const { getDb } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond } = require('./_lib/http');
const { assignmentId } = require('./_lib/santa');

async function backfill(db, uid) {
  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();
  if (userSnap.exists && userSnap.data().claimsBackfilledMs) return;
  const listIds = new Set();
  const circles = await db.collection('circles').where('memberIds', 'array-contains', uid).get();
  await Promise.all(circles.docs.map(async (c) => {
    const snap = await db.collection('sharedLists').where('circleIds', 'array-contains', c.id).get();
    snap.docs.forEach(d => { if (d.data().ownerId !== uid) listIds.add(d.id); });
  }));
  const joined = await userRef.collection('chats').get();
  joined.docs.forEach(d => listIds.add(d.id));
  await Promise.all(Array.from(listIds).map(async (shareId) => {
    const claims = await db.collection('sharedListClaims').doc(shareId).collection('claims').get();
    await Promise.all(claims.docs.map(async (d) => {
      const c = d.data();
      if (!c.claimed || c.claimerUid !== uid) return;
      await userRef.collection('claims').doc(`${shareId}__${d.id}`).set({
        shareId, itemId: d.id, claimedAtMs: c.claimedAtMs || 0, bought: !!c.bought
      });
    }));
  }));
  await userRef.set({ claimsBackfilledMs: Date.now() }, { merge: true });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return respond(405, { success: false, reason: 'method_not_allowed' });
  const uid = await getViewerUid(event);
  if (!uid) return respond(401, { success: false, reason: 'sign_in_required' });
  const q = event.queryStringParameters || {};
  const onlyRef = q.circle && q.occasion ? `${q.circle}/${q.occasion}` : null;

  try {
    const db = getDb();
    await backfill(db, uid);
    const mirror = await db.collection('users').doc(uid).collection('claims').get();
    const byList = new Map();
    mirror.docs.forEach(d => {
      const m = d.data();
      if (!m.shareId || !m.itemId) return;
      if (!byList.has(m.shareId)) byList.set(m.shareId, []);
      byList.get(m.shareId).push({ mirrorId: d.id, ...m });
    });

    const groups = [];
    await Promise.all(Array.from(byList.entries()).map(async ([shareId, entries]) => {
      const listSnap = await db.collection('sharedLists').doc(shareId).get();
      if (!listSnap.exists) {
        await Promise.all(entries.map(e => db.collection('users').doc(uid).collection('claims').doc(e.mirrorId).delete()));
        return;
      }
      const list = listSnap.data();
      const refs = Array.isArray(list.occasionRefs) ? list.occasionRefs : [];
      if (onlyRef && !refs.includes(onlyRef)) return;

      const [ownerSnap, occasions] = await Promise.all([
        db.collection('users').doc(list.ownerId).get(),
        Promise.all(refs.slice(0, 5).map(async (ref) => {
          const [c, o] = String(ref).split('/');
          if (!c || !o) return null;
          const s = await db.collection('circles').doc(c).collection('occasions').doc(o).get();
          return s.exists ? { circleId: c, occasionId: o, name: s.data().name || 'Occasion', date: s.data().date || null, santa: s.data().santa || null } : null;
        }))
      ]);

      // Secret Santa spending limit, if you're this person's Santa.
      let santaLimit = null;
      for (const occ of occasions.filter(Boolean)) {
        if (!occ.santa || !occ.santa.enabled || typeof occ.santa.limit !== 'number') continue;
        const a = await db.collection('santaAssignments').doc(assignmentId(occ.circleId, occ.occasionId)).get();
        if (a.exists && (a.data().pairs || {})[uid] === list.ownerId) { santaLimit = occ.santa.limit; break; }
      }

      const items = [];
      await Promise.all(entries.map(async (e) => {
        const [claimSnap, itemSnap] = await Promise.all([
          db.collection('sharedListClaims').doc(shareId).collection('claims').doc(e.itemId).get(),
          db.collection('users').doc(list.ownerId).collection('items').doc(e.itemId).get()
        ]);
        const c = claimSnap.exists ? claimSnap.data() : null;
        // Gone, un-claimed, or now someone else's: drop it from your list.
        if (!c || !c.claimed || c.claimerUid !== uid || !itemSnap.exists) {
          await db.collection('users').doc(uid).collection('claims').doc(e.mirrorId).delete();
          return;
        }
        const it = itemSnap.data();
        items.push({
          itemId: e.itemId,
          name: it.name || 'Item',
          price: typeof it.price === 'number' ? it.price : null,
          store: it.store || null,
          url: it.url || null,
          imageUrl: it.imageUrl || null,
          size: it.size || null,
          color: it.color || null,
          bought: !!c.bought,
          given: !!c.given,
          private: !!c.private,
          claimedAtMs: c.claimedAtMs || e.claimedAtMs || 0
        });
      }));
      if (!items.length) return;
      items.sort((a, b) => (a.bought - b.bought) || (a.claimedAtMs - b.claimedAtMs));
      const ownerName = (ownerSnap.exists && ownerSnap.data().displayName) || 'Someone';
      groups.push({
        shareId,
        ownerName,
        listName: list.name || 'Wishlist',
        occasions: occasions.filter(Boolean).map(o => ({ circleId: o.circleId, occasionId: o.occasionId, name: o.name, date: o.date })),
        santaLimit,
        items,
        total: Math.round(items.reduce((n, i) => n + (i.price || 0), 0) * 100) / 100,
        toBuy: items.filter(i => !i.bought && !i.given).length
      });
    }));

    groups.sort((a, b) => (b.toBuy > 0) - (a.toBuy > 0) || a.ownerName.localeCompare(b.ownerName));
    const all = groups.flatMap(g => g.items);
    return respond(200, {
      success: true,
      groups,
      totals: {
        items: all.length,
        toBuy: all.filter(i => !i.bought && !i.given).length,
        bought: all.filter(i => i.bought || i.given).length,
        total: Math.round(all.reduce((n, i) => n + (i.price || 0), 0) * 100) / 100
      }
    });
  } catch (err) {
    console.error('shopping error:', err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
