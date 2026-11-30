const { admin } = require('./firebaseAdmin');

const SITE = 'https://findery-app.netlify.app';

// Send a push notification to each of these users who:
//   - has turned on notifications on a device (users/{uid}.fcmToken), and
//   - hasn't switched off family alerts (users/{uid}.notifyFamily === false).
// Never throws: a failed push must never break the action that caused it.
// Returns the list of uids a push was sent to (handy for logs and tests).
async function sendToUsers(db, uids, { title, body, path }) {
  const unique = Array.from(new Set((uids || []).filter(Boolean)));
  const sentTo = [];
  await Promise.all(unique.map(async (uid) => {
    try {
      const snap = await db.collection('users').doc(uid).get();
      if (!snap.exists) return;
      const user = snap.data();
      if (user.notifyFamily === false || !user.fcmToken) return;
      await admin.messaging().send({
        token: user.fcmToken,
        notification: { title, body },
        webpush: { fcmOptions: { link: SITE + (path || '/') } }
      });
      sentTo.push(uid);
    } catch (err) {
      console.error(`push to ${uid} failed:`, err.message);
    }
  }));
  return sentTo;
}

// Everyone in any circle this list is shared with, except the list's owner.
// This is the audience for anything that must stay a surprise to the owner.
async function giversForList(db, listData) {
  const circleIds = Array.isArray(listData.circleIds) ? listData.circleIds : [];
  const people = new Set();
  await Promise.all(circleIds.map(async (circleId) => {
    const snap = await db.collection('circles').doc(circleId).get();
    if (!snap.exists) return;
    const memberIds = snap.data().memberIds || [];
    // Only count circles the owner still belongs to.
    if (!memberIds.includes(listData.ownerId)) return;
    memberIds.forEach(uid => people.add(uid));
  }));
  people.delete(listData.ownerId);
  return Array.from(people);
}

module.exports = { sendToUsers, giversForList };
