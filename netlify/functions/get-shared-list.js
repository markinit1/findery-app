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

    const listData = listDoc.data();
    const ownerId = listData.ownerId;
    const itemIds = Array.isArray(listData.itemIds) ? listData.itemIds : [];

    const itemDocs = await Promise.all(
      itemIds.map(itemId =>
        db.collection('users').doc(ownerId).collection('items').doc(itemId).get()
      )
    );

    // Priority (Drop 17): "Just watching" (low) items stay private to the owner;
    // "Want it now" (high) items come first.
    const RANK = { high: 0, medium: 1 };
    const items = itemDocs
      .filter(doc => doc.exists && doc.data().priority !== 'low')
      .map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          name: data.name || 'Untitled find',
          price: typeof data.price === 'number' ? data.price : null,
          imageUrl: data.imageUrl || null,
          url: data.url || null,
          store: data.store || null,
          size: typeof data.size === 'string' && data.size ? data.size : null,
          color: typeof data.color === 'string' && data.color ? data.color : null,
          priority: data.priority === 'high' ? 'high' : 'medium'
        };
      })
      .map((item, i) => ({ item, i }))
      .sort((a, b) => (RANK[a.item.priority] - RANK[b.item.priority]) || (a.i - b.i))
      .map(x => x.item);

    // Lets the share page recognize the owner viewing their own list, so it
    // can hide claim buttons. Only a true/false goes back, never the owner's ID.
    const viewerUid = await getViewerUid(event);
    const isOwner = !!viewerUid && viewerUid === ownerId;

    // If this list is part of an occasion (e.g. "Christmas 2026"), pass along
    // that occasion's decoration theme so the share page can match it.
    let theme = 'classic';
    const occasionRefs = Array.isArray(listData.occasionRefs) ? listData.occasionRefs : [];
    for (const ref of occasionRefs.slice(0, 5)) {
      const parts = typeof ref === 'string' ? ref.split('/') : [];
      if (parts.length !== 2 || !parts[0] || !parts[1]) continue;
      const occ = await db.collection('circles').doc(parts[0]).collection('occasions').doc(parts[1]).get();
      if (occ.exists && occ.data().theme && occ.data().theme !== 'classic') {
        theme = occ.data().theme;
        break;
      }
    }

    const ownerSnap = await db.collection('users').doc(ownerId).get();
    const ownerName = (ownerSnap.exists && ownerSnap.data().displayName) || null;
    // "My sizes" the owner chose to fill in (shirt, pants, shoe...), shown to givers.
    const rawSizes = (ownerSnap.exists && ownerSnap.data().sizes) || {};
    const ownerSizes = {};
    ['shirt', 'pants', 'shoe', 'hat', 'ring', 'other'].forEach(k => {
      if (typeof rawSizes[k] === 'string' && rawSizes[k].trim()) ownerSizes[k] = rawSizes[k].trim().slice(0, 60);
    });

    return respond(200, {
      success: true,
      listName: listData.name || 'Wishlist',
      eventDate: typeof listData.eventDate === 'string' ? listData.eventDate : null,
      isOwner,
      theme,
      ownerName,
      ownerSizes,
      items
    });
  } catch (err) {
    console.error('get-shared-list error:', err);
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
