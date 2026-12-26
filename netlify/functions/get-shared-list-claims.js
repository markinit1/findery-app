const { getDb } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond } = require('./_lib/http');
const { santaForListOwner } = require('./_lib/santa');

// GET ?id=<shareId>&guestId=<optional guest id>
// Returns { claims: { itemId: { by: "Mom" | null, mine: true|false } } }.
// Spoiler lock: the list's owner gets nothing back, except gifts that are
// already revealed: items the giver marked "given", or everything once the
// owner has tapped Reveal after the event.
exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return respond(405, { success: false, reason: 'method_not_allowed' });
  }

  const q = event.queryStringParameters || {};
  const shareId = q.id;
  if (!shareId) return respond(400, { success: false, reason: 'missing_id' });
  const guestId = typeof q.guestId === 'string' ? q.guestId : null;

  try {
    const db = getDb();
    const listDoc = await db.collection('sharedLists').doc(shareId).get();
    if (!listDoc.exists) return respond(404, { success: false, reason: 'not_found' });

    const viewerUid = await getViewerUid(event);
    const isOwner = !!viewerUid && viewerUid === listDoc.data().ownerId;
    const revealed = !!listDoc.data().revealedAt;

    // In a Secret Santa, the owner's Santa shows as "Secret Santa" to
    // everyone else until the Reveal, so the pairing stays secret.
    const santaUid = revealed ? null : await santaForListOwner(db, listDoc.data());

    // Occasion setting (Drop 17): hide items someone has claimed from the other
    // givers while people are still shopping (until the day after the occasion).
    let hideClaimed = false;
    if (!isOwner) {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
      for (const ref of (listDoc.data().occasionRefs || [])) {
        const [c, o] = String(ref).split('/');
        if (!c || !o) continue;
        const occ = await db.collection('circles').doc(c).collection('occasions').doc(o).get();
        if (occ.exists && occ.data().hideClaimed && !(occ.data().date && occ.data().date < today)) { hideClaimed = true; break; }
      }
    }

    const snapshot = await db.collection('sharedListClaims').doc(shareId).collection('claims').get();
    const claims = {};
    snapshot.forEach(doc => {
      const c = doc.data();
      if (!c.claimed) return;
      if (isOwner && !revealed && !c.given) return;
      const isSanta = !!santaUid && c.claimerUid === santaUid;
      const isViewer = !!viewerUid && c.claimerUid === viewerUid;
      // Private claims: other givers see "Someone"; the recipient sees the
      // name once it's revealed (given, or after Reveal).
      const hideName = !!c.private && !isViewer && !(isOwner && (revealed || c.given));
      claims[doc.id] = {
        given: !!c.given,
        private: !!c.private,
        by: hideName ? null : (isSanta && !isViewer && !c.given) ? 'Secret Santa' : (c.claimerName || null),
        mine: !!((viewerUid && c.claimerUid === viewerUid) || (guestId && c.guestId && c.guestId === guestId)),
        // Old claims (before names) can be undone by anyone, as before.
        legacy: !c.claimerUid && !c.guestId
      };
    });

    return respond(200, { success: true, claims, hideClaimed, ...(isOwner ? { hidden: !revealed, revealed } : {}) });
  } catch (err) {
    console.error('get-shared-list-claims error:', err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
