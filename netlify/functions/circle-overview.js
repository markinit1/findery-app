const { getDb } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond } = require('./_lib/http');
const { assignmentId } = require('./_lib/santa');

// GET ?circleId=...  (signed-in members only)
// Everything the circle screen needs in one call: members, occasions, and the
// lists members have shared with this circle. Other people's lists can't be
// read from the app directly (database rules), so they come through here.
// Claim counts are included only for other people's lists (never your own),
// and only as a number: no names.
exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return respond(405, { success: false, reason: 'method_not_allowed' });
  }

  const uid = await getViewerUid(event);
  if (!uid) return respond(401, { success: false, reason: 'sign_in_required' });

  const circleId = event.queryStringParameters && event.queryStringParameters.circleId;
  if (!circleId) return respond(400, { success: false, reason: 'missing_circle' });

  try {
    const db = getDb();
    const circleRef = db.collection('circles').doc(circleId);
    const circleSnap = await circleRef.get();
    if (!circleSnap.exists) return respond(404, { success: false, reason: 'circle_not_found' });

    const circle = circleSnap.data();
    const memberIds = Array.isArray(circle.memberIds) ? circle.memberIds : [];
    if (!memberIds.includes(uid)) return respond(403, { success: false, reason: 'not_a_member' });

    const membersMap = circle.members || {};
    const members = memberIds.map(id => ({
      uid: id,
      name: (membersMap[id] && membersMap[id].name) || 'Someone',
      isMe: id === uid
    }));

    const [occSnap, listSnap] = await Promise.all([
      circleRef.collection('occasions').get(),
      db.collection('sharedLists').where('circleIds', 'array-contains', circleId).get()
    ]);

    // Only lists whose owner is still in the circle.
    const lists = [];
    listSnap.forEach(doc => {
      const d = doc.data();
      if (!memberIds.includes(d.ownerId)) return;
      const refsHere = (Array.isArray(d.occasionRefs) ? d.occasionRefs : [])
        .filter(r => typeof r === 'string' && r.startsWith(circleId + '/'))
        .map(r => r.slice(circleId.length + 1));
      lists.push({
        id: doc.id,
        name: d.name || 'Untitled list',
        ownerId: d.ownerId,
        ownerName: (membersMap[d.ownerId] && membersMap[d.ownerId].name) || 'Someone',
        isMine: d.ownerId === uid,
        eventDate: typeof d.eventDate === 'string' ? d.eventDate : null,
        itemCount: Array.isArray(d.itemIds) ? d.itemIds.length : 0,
        itemIds: Array.isArray(d.itemIds) ? d.itemIds : [],
        occasionIds: refsHere
      });
    });

    // How many items on each other person's list are already claimed.
    await Promise.all(lists.map(async (l) => {
      const allIds = l.itemIds;
      delete l.itemIds;
      // "Just watching" items aren't shown to givers, so don't count them.
      const docs = await Promise.all(allIds.map(id => db.collection('users').doc(l.ownerId).collection('items').doc(id).get()));
      const ids = allIds.filter((id, i) => docs[i].exists && docs[i].data().priority !== 'low');
      l.itemCount = ids.length;
      if (l.isMine) return;
      const claims = await db.collection('sharedListClaims').doc(l.id).collection('claims').get();
      l.claimedCount = claims.docs.filter(c => c.data().claimed && ids.includes(c.id)).length;
    }));

    const occasions = [];
    for (const doc of occSnap.docs) {
      const o = doc.data();
      const s = o.santa || {};
      const santa = {
        enabled: !!s.enabled,
        limit: typeof s.limit === 'number' ? s.limit : null,
        drawn: !!s.drawnAtMs,
        participantCount: s.participantCount || 0,
        myGiftee: null,
        inDraw: false
      };
      // Only ever your own giftee, never anyone else's pairing.
      if (santa.enabled && santa.drawn) {
        const a = await db.collection('santaAssignments').doc(assignmentId(circleId, doc.id)).get();
        const pairs = a.exists ? (a.data().pairs || {}) : {};
        if (pairs[uid]) {
          santa.inDraw = true;
          const giftee = pairs[uid];
          santa.myGiftee = { uid: giftee, name: (membersMap[giftee] && membersMap[giftee].name) || 'Someone', stillMember: memberIds.includes(giftee) };
        }
      }
      occasions.push({
        id: doc.id,
        name: o.name || 'Occasion',
        date: typeof o.date === 'string' ? o.date : null,
        theme: o.theme || 'classic',
        createdByName: o.createdByName || null,
        createdBy: o.createdBy || null,
        isMine: o.createdBy === uid,
        hideClaimed: !!o.hideClaimed,
        santa
      });
    }
    // Soonest dated occasions first, undated last.
    occasions.sort((a, b) => {
      if (a.date && b.date) return a.date.localeCompare(b.date);
      if (a.date) return -1;
      if (b.date) return 1;
      return a.name.localeCompare(b.name);
    });

    return respond(200, {
      success: true,
      circle: {
        id: circleId,
        name: circle.name || 'Circle',
        inviteCode: circle.inviteCode || null,
        createdBy: circle.createdBy || null
      },
      members,
      occasions,
      lists
    });
  } catch (err) {
    console.error('circle-overview error:', err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
