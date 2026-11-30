const { getDb } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond } = require('./_lib/http');

// GET ?id=<shareId>&guestId=<optional guest id>
// Returns { claims: { itemId: { by: "Mom" | null, mine: true|false } } }.
// Spoiler lock: the list's owner always gets an empty set back.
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
    if (viewerUid && viewerUid === listDoc.data().ownerId) {
      return respond(200, { success: true, claims: {}, hidden: true });
    }

    const snapshot = await db.collection('sharedListClaims').doc(shareId).collection('claims').get();
    const claims = {};
    snapshot.forEach(doc => {
      const c = doc.data();
      if (!c.claimed) return;
      claims[doc.id] = {
        by: c.claimerName || null,
        mine: !!((viewerUid && c.claimerUid === viewerUid) || (guestId && c.guestId && c.guestId === guestId)),
        // Old claims (before names) can be undone by anyone, as before.
        legacy: !c.claimerUid && !c.guestId
      };
    });

    return respond(200, { success: true, claims });
  } catch (err) {
    console.error('get-shared-list-claims error:', err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
