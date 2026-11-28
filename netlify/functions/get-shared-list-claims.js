const { getDb } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return respond(405, { success: false, reason: 'method_not_allowed' });
  }

  const shareId = event.queryStringParameters && event.queryStringParameters.id;
  if (!shareId) {
    return respond(400, { success: false, reason: 'missing_id' });
  }

  try {
    const db = getDb();

    const listDoc = await db.collection('sharedLists').doc(shareId).get();
    if (!listDoc.exists) {
      return respond(404, { success: false, reason: 'not_found' });
    }

    // Spoiler lock: the list's owner never gets claim data back, even if
    // they open their own share link.
    const viewerUid = await getViewerUid(event);
    if (viewerUid && viewerUid === listDoc.data().ownerId) {
      return respond(200, { success: true, claims: {}, hidden: true });
    }

    const snapshot = await db.collection('sharedListClaims').doc(shareId).collection('claims').get();

    const claims = {};
    snapshot.forEach(doc => {
      claims[doc.id] = !!doc.data().claimed;
    });

    return respond(200, { success: true, claims });
  } catch (err) {
    console.error('get-shared-list-claims error:', err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};

function respond(statusCode, bodyObj) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(bodyObj)
  };
}
