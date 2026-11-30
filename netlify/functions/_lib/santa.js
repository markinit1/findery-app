const crypto = require('crypto');

// Secret Santa helpers.
//
// Who's buying for whom is stored in santaAssignments/{circleId}_{occasionId}
// = { pairs: { giverUid: gifteeUid }, drawnAt }. That collection has no
// database rule, so the app can never read it: each person only ever learns
// their own giftee, through the circle-overview function.

function assignmentId(circleId, occasionId) {
  return `${circleId}_${occasionId}`;
}

function randomInt(max) {
  return crypto.randomInt(max);
}

// Shuffle everyone into one big loop: each person buys for the next one.
// Nobody can draw themselves, and nobody ends up in a closed pair (A↔B)
// unless there are only two people.
function drawPairs(uids) {
  const people = uids.slice();
  for (let i = people.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [people[i], people[j]] = [people[j], people[i]];
  }
  const pairs = {};
  people.forEach((uid, i) => { pairs[uid] = people[(i + 1) % people.length]; });
  return pairs;
}

// Spending limit: whole dollars from 1 to 10,000, or null for no limit.
function cleanLimit(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 && n <= 10000 ? n : null;
}

// The uid of the list owner's Secret Santa, if this list is in a Secret
// Santa occasion that has been drawn. Used to hide that person's name when
// they claim something on the owner's list.
async function santaForListOwner(db, listData) {
  const refs = Array.isArray(listData.occasionRefs) ? listData.occasionRefs : [];
  for (const ref of refs.slice(0, 5)) {
    const [circleId, occId] = String(ref).split('/');
    if (!circleId || !occId) continue;
    const snap = await db.collection('santaAssignments').doc(assignmentId(circleId, occId)).get();
    if (!snap.exists) continue;
    const pairs = snap.data().pairs || {};
    const giver = Object.keys(pairs).find(uid => pairs[uid] === listData.ownerId);
    if (giver) return giver;
  }
  return null;
}

module.exports = { assignmentId, drawPairs, cleanLimit, santaForListOwner };
