const { getDb, admin } = require('./_lib/firebaseAdmin');
const { sendToUsers } = require('./_lib/push');

// Runs once a day (schedule set in netlify.toml). For every dated occasion,
// reminds circle members who haven't added a list yet:
//   - "three weeks" nudge: from 21 days out
//   - "one week" nudge:    from 7 days out
// Each person gets each nudge at most once per occasion. Occasions started in
// the last 3 days are skipped, because everyone just got a "started" alert.

const DAY_MS = 24 * 60 * 60 * 1000;
const TZ = 'America/Los_Angeles';

// Today's date where the family lives, as "YYYY-MM-DD".
function todayYmd(now) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now);
  const get = (t) => parts.find(p => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function daysBetween(fromYmd, toYmd) {
  const a = Date.UTC(...fromYmd.split('-').map((n, i) => (i === 1 ? n - 1 : +n)));
  const b = Date.UTC(...toYmd.split('-').map((n, i) => (i === 1 ? n - 1 : +n)));
  return Math.round((b - a) / DAY_MS);
}

function stageFor(daysLeft) {
  if (daysLeft >= 1 && daysLeft <= 7) return 'oneWeek';
  if (daysLeft > 7 && daysLeft <= 21) return 'threeWeeks';
  return null;
}

async function runNudges(now) {
  const db = getDb();
  const today = todayYmd(now || new Date());
  const report = [];

  const circles = await db.collection('circles').get();
  for (const circleDoc of circles.docs) {
    const circle = circleDoc.data();
    const memberIds = circle.memberIds || [];
    if (memberIds.length < 2) continue;

    const occasions = await circleDoc.ref.collection('occasions').get();
    for (const occDoc of occasions.docs) {
      const occ = occDoc.data();
      if (!occ.date) continue;
      const daysLeft = daysBetween(today, occ.date);
      const stage = stageFor(daysLeft);
      if (!stage) continue;
      if (occ.createdAtMs && (now || new Date()).getTime() - occ.createdAtMs < 3 * DAY_MS) continue;

      // Who already has a list in this occasion?
      const ref = `${circleDoc.id}/${occDoc.id}`;
      const lists = await db.collection('sharedLists').where('circleIds', 'array-contains', circleDoc.id).get();
      const haveList = new Set();
      lists.forEach(l => {
        const d = l.data();
        if ((d.occasionRefs || []).includes(ref)) haveList.add(d.ownerId);
      });

      const alreadyNudged = new Set(((occ.nudges || {})[stage]) || []);
      const toNudge = memberIds.filter(uid => !haveList.has(uid) && !alreadyNudged.has(uid));
      if (!toNudge.length) continue;

      const when = daysLeft === 1 ? 'tomorrow' : `in ${daysLeft} days`;
      await sendToUsers(db, toNudge, {
        title: occ.name || 'Findery',
        body: `${occ.name} is ${when}. Add your list so ${circle.name || 'your circle'} knows what you'd like.`,
        path: `/?circle=${encodeURIComponent(circleDoc.id)}&occasion=${encodeURIComponent(occDoc.id)}`
      });
      // Remember everyone we tried, so nobody gets the same nudge twice
      // (even people with alerts off; they simply weren't sent anything).
      await occDoc.ref.update({ [`nudges.${stage}`]: admin.firestore.FieldValue.arrayUnion(...toNudge) });
      report.push({ circle: circleDoc.id, occasion: occDoc.id, stage, daysLeft, nudged: toNudge.length });
    }
  }
  return { today, report };
}

exports.handler = async () => {
  try {
    const result = await runNudges(new Date());
    console.log('occasion-nudges:', JSON.stringify(result));
    return { statusCode: 200, body: JSON.stringify({ success: true, ...result }) };
  } catch (err) {
    console.error('occasion-nudges error:', err);
    return { statusCode: 500, body: JSON.stringify({ success: false }) };
  }
};

// Exposed for testing.
exports.runNudges = runNudges;
exports._todayYmd = todayYmd;
