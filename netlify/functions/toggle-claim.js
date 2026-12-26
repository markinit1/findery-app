const { getDb, admin } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond, parseBody, cleanText } = require('./_lib/http');
const { sendToUsers, giversForList } = require('./_lib/push');
const { santaForListOwner } = require('./_lib/santa');

// POST { shareId, itemId, claimed, guestId?, guestName? }
//   or { shareId, itemId, given: true, guestId? }  (the claimer marks it handed over;
//   that one item is then revealed to the owner as Received, from the claimer)
//
// Who's claiming:
//   - Signed-in Findery users send their sign-in token; their circle name is used.
//   - Public-link guests send a random guestId (kept on their device) and an
//     optional name they typed, e.g. "Grandma".
// Rules:
//   - The list's owner can never claim or see claims (spoiler lock).
//   - An item claimed by someone else can't be claimed again or undone by you.
//   - Claim alerts go to everyone the list is shared with, except the owner
//     and the person who claimed.

// Your own private copy of each claim (Drop 17), so "My shopping list" can find
// everything you're getting without scanning every list. Signed-in claimers only.
function mirrorRef(db, uid, shareId, itemId) {
  return db.collection('users').doc(uid).collection('claims').doc(`${shareId}__${itemId}`);
}

function cleanGuestId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return respond(405, { success: false, reason: 'method_not_allowed' });
  }

  const body = parseBody(event);
  if (!body) return respond(400, { success: false, reason: 'bad_request' });
  const { shareId, itemId } = body;
  const claimed = !!body.claimed;
  if (!shareId || !itemId || typeof shareId !== 'string' || typeof itemId !== 'string') {
    return respond(400, { success: false, reason: 'missing_fields' });
  }

  try {
    const db = getDb();

    // Confirm the shared list exists and this item belongs to it, so this
    // endpoint can't be used to write arbitrary claim records.
    const listDoc = await db.collection('sharedLists').doc(shareId).get();
    if (!listDoc.exists) return respond(404, { success: false, reason: 'not_found' });
    const list = listDoc.data();

    const viewerUid = await getViewerUid(event);
    if (viewerUid && viewerUid === list.ownerId) {
      return respond(403, { success: false, reason: 'owner_cannot_claim' });
    }
    if (!(list.itemIds || []).includes(itemId)) {
      return respond(400, { success: false, reason: 'item_not_in_list' });
    }

    const guestId = viewerUid ? null : cleanGuestId(body.guestId);
    if (!viewerUid && !guestId) {
      return respond(400, { success: false, reason: 'missing_guest_id' });
    }

    const claimRef = db.collection('sharedListClaims').doc(shareId).collection('claims').doc(itemId);
    const existingSnap = await claimRef.get();
    const existing = existingSnap.exists ? existingSnap.data() : null;
    const isClaimed = !!(existing && existing.claimed);
    // Claims from before names existed have no owner; anyone may undo those.
    const hasClaimer = !!(existing && (existing.claimerUid || existing.guestId));
    const isMine = !!(existing && (
      (viewerUid && existing.claimerUid === viewerUid) ||
      (guestId && existing.guestId === guestId)
    ));

    // "Bought it" from your shopping list: private to you.
    if (typeof body.bought === 'boolean') {
      if (!isClaimed || !isMine) return respond(403, { success: false, reason: 'not_your_claim' });
      await claimRef.update({ bought: body.bought, boughtAtMs: body.bought ? Date.now() : null });
      if (viewerUid) await mirrorRef(db, viewerUid, shareId, itemId).set({ shareId, itemId, claimedAtMs: existing.claimedAtMs || Date.now(), bought: body.bought }, { merge: true });
      return respond(200, { success: true, bought: body.bought });
    }
    // Change whether the other givers see your name on this claim.
    if (typeof body.setPrivate === 'boolean') {
      if (!isClaimed || !isMine) return respond(403, { success: false, reason: 'not_your_claim' });
      await claimRef.update({ private: body.setPrivate });
      return respond(200, { success: true, private: body.setPrivate });
    }

    if (body.given === true) {
      if (!isClaimed || !isMine) return respond(403, { success: false, reason: 'not_your_claim' });
      if (!existing.given) {
        await claimRef.update({ given: true, givenAt: admin.firestore.FieldValue.serverTimestamp() });
        const iRef = db.collection('users').doc(list.ownerId).collection('items').doc(itemId);
        const iSnap = await iRef.get();
        if (iSnap.exists && !iSnap.data().received) {
          await iRef.update({
            received: true,
            receivedFrom: existing.claimerName || null,
            receivedAt: admin.firestore.FieldValue.serverTimestamp()
          });
        }
      }
      return respond(200, { success: true, claimed: true, given: true, by: existing.claimerName || null, mine: true });
    }

    if (!claimed) {
      if (isClaimed && existing.given) {
        return respond(403, { success: false, reason: 'already_given' });
      }
      if (isClaimed && hasClaimer && !isMine) {
        return respond(403, { success: false, reason: 'not_your_claim' });
      }
      if (existingSnap.exists) await claimRef.delete();
      if (viewerUid) await mirrorRef(db, viewerUid, shareId, itemId).delete();
      return respond(200, { success: true, claimed: false });
    }

    if (isClaimed && !isMine) {
      return respond(409, { success: false, reason: 'already_claimed', by: existing.private ? null : (existing.claimerName || null) });
    }
    if (isMine) {
      return respond(200, { success: true, claimed: true, by: existing.claimerName || null, mine: true });
    }

    let claimerName = null;
    if (viewerUid) {
      const me = await db.collection('users').doc(viewerUid).get();
      claimerName = (me.exists && me.data().displayName) || null;
    } else {
      claimerName = cleanText(body.guestName, 30) || null;
    }

    const isPrivate = body.private === true;
    const nowMs = Date.now();
    await claimRef.set({
      claimed: true,
      claimedAt: admin.firestore.FieldValue.serverTimestamp(),
      claimedAtMs: nowMs,
      claimerUid: viewerUid || null,
      guestId: guestId || null,
      claimerName,
      private: isPrivate,      // other givers see "Someone"; the recipient sees the name at Reveal
      bought: false,
      via: viewerUid ? 'app' : 'link'
    });
    if (viewerUid) await mirrorRef(db, viewerUid, shareId, itemId).set({ shareId, itemId, claimedAtMs: nowMs, bought: false });

    // Tell the other givers (never the owner, never the claimer).
    try {
      const [ownerSnap, itemSnap, givers] = await Promise.all([
        db.collection('users').doc(list.ownerId).get(),
        db.collection('users').doc(list.ownerId).collection('items').doc(itemId).get(),
        giversForList(db, list)
      ]);
      const ownerName = (ownerSnap.exists && ownerSnap.data().displayName) || 'their';
      const itemName = (itemSnap.exists && itemSnap.data().name) || 'something';
      const santaUid = viewerUid ? await santaForListOwner(db, list) : null;
      const who = (santaUid && santaUid === viewerUid) ? `${ownerName === 'their' ? 'Their' : ownerName + '\u2019s'} Secret Santa` : (isPrivate ? 'Someone' : (claimerName || 'Someone'));
      const recipients = givers.filter(uid => uid !== viewerUid);
      await sendToUsers(db, recipients, {
        title: `${list.name || 'A list'}: claimed`,
        body: `${who} is getting ${itemName} for ${ownerName === 'their' ? 'them' : ownerName}.`,
        path: `/share.html?id=${encodeURIComponent(shareId)}`
      });
    } catch (err) {
      console.error('claim alert failed:', err.message);
    }

    return respond(200, { success: true, claimed: true, by: claimerName, mine: true, private: isPrivate });
  } catch (err) {
    console.error('toggle-claim error:', err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
