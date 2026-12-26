const crypto = require('crypto');
const { getDb, admin } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond, parseBody, cleanText, cleanTheme, cleanDate } = require('./_lib/http');
const { sendToUsers } = require('./_lib/push');
const { assignmentId, drawPairs, cleanLimit } = require('./_lib/santa');

// All circle and occasion changes go through here, so the database rules can
// stay "members may read, nobody may write" for circles from the app itself.
//
// POST { action, ... } with "Authorization: Bearer <Firebase ID token>".
//   create        { name }                        -> { circleId }
//   join          { code }                        -> { circleId, name, alreadyMember }
//   leave         { circleId }
//   newInvite     { circleId }                    -> { inviteCode }
//   startOccasion { circleId, name, date, theme } -> { occasionId }
//   setName       { name }   (your display name, copied into every circle you're in)
//   announceLists { listId } (after you add a list to occasions: tells the circle, once per occasion)
//   santaSettings { circleId, occasionId, enabled, limit }   (occasion starter only)
//   occasionSettings { circleId, occasionId, hideClaimed }   (occasion starter only)
//   editOccasion  { circleId, occasionId, name, date, theme, fillListDates }  (occasion starter only)
//                 fillListDates: also give the date to lists in this occasion that have none -> { filled }
//   drawNames     { circleId, occasionId }                    (occasion starter only; also redraws)
//   startOccasion also accepts santa: { enabled, limit }

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I lookalikes

function newInviteCode() {
  const bytes = crypto.randomBytes(10);
  let code = '';
  for (const b of bytes) code += INVITE_ALPHABET[b % INVITE_ALPHABET.length];
  return code;
}

async function getDisplayName(db, uid) {
  const userDoc = await db.collection('users').doc(uid).get();
  const data = userDoc.exists ? userDoc.data() : {};
  if (data.displayName) return data.displayName;
  if (data.email) return String(data.email).split('@')[0];
  return 'Someone';
}

async function loadCircleForMember(db, circleId, uid) {
  if (typeof circleId !== 'string' || !circleId) return { error: respond(400, { success: false, reason: 'missing_circle' }) };
  const ref = db.collection('circles').doc(circleId);
  const snap = await ref.get();
  if (!snap.exists) return { error: respond(404, { success: false, reason: 'circle_not_found' }) };
  const data = snap.data();
  if (!Array.isArray(data.memberIds) || !data.memberIds.includes(uid)) {
    return { error: respond(403, { success: false, reason: 'not_a_member' }) };
  }
  return { ref, data };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return respond(405, { success: false, reason: 'method_not_allowed' });
  }

  const uid = await getViewerUid(event);
  if (!uid) return respond(401, { success: false, reason: 'sign_in_required' });

  const body = parseBody(event);
  if (!body) return respond(400, { success: false, reason: 'bad_request' });

  const db = getDb();
  const FieldValue = admin.firestore.FieldValue;

  try {
    switch (body.action) {
      case 'create': {
        const name = cleanText(body.name, 40);
        if (!name) return respond(400, { success: false, reason: 'missing_name' });
        const myName = await getDisplayName(db, uid);
        const ref = db.collection('circles').doc();
        await ref.set({
          name,
          createdBy: uid,
          createdAt: FieldValue.serverTimestamp(),
          memberIds: [uid],
          members: { [uid]: { name: myName, joinedAt: Date.now() } },
          inviteCode: newInviteCode()
        });
        return respond(200, { success: true, circleId: ref.id });
      }

      case 'join': {
        const code = cleanText(body.code, 20).toUpperCase();
        if (!code) return respond(400, { success: false, reason: 'missing_code' });
        const found = await db.collection('circles').where('inviteCode', '==', code).limit(1).get();
        if (found.empty) return respond(404, { success: false, reason: 'invite_not_found' });
        const doc = found.docs[0];
        const data = doc.data();
        if ((data.memberIds || []).includes(uid)) {
          return respond(200, { success: true, circleId: doc.id, name: data.name, alreadyMember: true });
        }
        const myName = await getDisplayName(db, uid);
        await doc.ref.update({
          memberIds: FieldValue.arrayUnion(uid),
          [`members.${uid}`]: { name: myName, joinedAt: Date.now() }
        });
        return respond(200, { success: true, circleId: doc.id, name: data.name, alreadyMember: false });
      }

      case 'leave': {
        const { ref, error } = await loadCircleForMember(db, body.circleId, uid);
        if (error) return error;
        await ref.update({
          memberIds: FieldValue.arrayRemove(uid),
          [`members.${uid}`]: FieldValue.delete()
        });
        return respond(200, { success: true });
      }

      case 'newInvite': {
        const { ref, error } = await loadCircleForMember(db, body.circleId, uid);
        if (error) return error;
        const inviteCode = newInviteCode();
        await ref.update({ inviteCode });
        return respond(200, { success: true, inviteCode });
      }

      case 'startOccasion': {
        const { ref, error } = await loadCircleForMember(db, body.circleId, uid);
        if (error) return error;
        const name = cleanText(body.name, 50);
        if (!name) return respond(400, { success: false, reason: 'missing_name' });
        const myName = await getDisplayName(db, uid);
        const occRef = ref.collection('occasions').doc();
        await occRef.set({
          name,
          date: cleanDate(body.date),
          theme: cleanTheme(body.theme),
          createdBy: uid,
          createdByName: myName,
          createdAt: FieldValue.serverTimestamp(),
          createdAtMs: Date.now(),
          santa: {
            enabled: !!(body.santa && body.santa.enabled),
            limit: body.santa ? cleanLimit(body.santa.limit) : null,
            drawnAtMs: null,
            participantCount: 0
          }
        });
        const circleData = (await ref.get()).data();
        await sendToUsers(db, (circleData.memberIds || []).filter(m => m !== uid), {
          title: circleData.name || 'Findery',
          body: `${myName} started ${name}. Add your list!`,
          path: `/?circle=${encodeURIComponent(ref.id)}&occasion=${encodeURIComponent(occRef.id)}`
        });
        return respond(200, { success: true, occasionId: occRef.id });
      }

      case 'setName': {
        const name = cleanText(body.name, 30);
        if (!name) return respond(400, { success: false, reason: 'missing_name' });
        await db.collection('users').doc(uid).set({ displayName: name }, { merge: true });
        const mine = await db.collection('circles').where('memberIds', 'array-contains', uid).get();
        const batch = db.batch();
        mine.forEach(doc => batch.update(doc.ref, { [`members.${uid}.name`]: name }));
        await batch.commit();
        return respond(200, { success: true, name });
      }

      // Drop 17: "Hide claimed items while shopping" (occasion starter only).
      case 'occasionSettings': {
        const { ref, error } = await loadCircleForMember(db, body.circleId, uid);
        if (error) return error;
        if (typeof body.occasionId !== 'string' || !body.occasionId) return respond(400, { success: false, reason: 'missing_occasion' });
        const occRef = ref.collection('occasions').doc(body.occasionId);
        const occSnap = await occRef.get();
        if (!occSnap.exists) return respond(404, { success: false, reason: 'occasion_not_found' });
        if (occSnap.data().createdBy !== uid) return respond(403, { success: false, reason: 'starter_only' });
        await occRef.update({ hideClaimed: !!body.hideClaimed });
        return respond(200, { success: true, hideClaimed: !!body.hideClaimed });
      }

      case 'editOccasion': {
        const { ref, error } = await loadCircleForMember(db, body.circleId, uid);
        if (error) return error;
        if (typeof body.occasionId !== 'string' || !body.occasionId) return respond(400, { success: false, reason: 'missing_occasion' });
        const occRef = ref.collection('occasions').doc(body.occasionId);
        const occSnap = await occRef.get();
        if (!occSnap.exists) return respond(404, { success: false, reason: 'occasion_not_found' });
        if (occSnap.data().createdBy !== uid) return respond(403, { success: false, reason: 'starter_only' });
        const name = cleanText(body.name, 50);
        if (!name) return respond(400, { success: false, reason: 'missing_name' });
        const date = cleanDate(body.date);
        await occRef.update({ name, date, theme: cleanTheme(body.theme) });

        let filled = 0;
        if (date && body.fillListDates) {
          const occKey = `${ref.id}/${occRef.id}`;
          const lists = await db.collection('sharedLists').where('occasionRefs', 'array-contains', occKey).get();
          for (const l of lists.docs) {
            if (l.data().eventDate) continue;
            await l.ref.update({ eventDate: date });
            filled++;
          }
        }
        return respond(200, { success: true, name, date, filled });
      }

      case 'santaSettings':
      case 'drawNames': {
        const { ref, data: circleData, error } = await loadCircleForMember(db, body.circleId, uid);
        if (error) return error;
        if (typeof body.occasionId !== 'string' || !body.occasionId) return respond(400, { success: false, reason: 'missing_occasion' });
        const occRef = ref.collection('occasions').doc(body.occasionId);
        const occSnap = await occRef.get();
        if (!occSnap.exists) return respond(404, { success: false, reason: 'occasion_not_found' });
        const occ = occSnap.data();
        if (occ.createdBy !== uid) return respond(403, { success: false, reason: 'starter_only' });
        const santa = occ.santa || {};
        const assignRef = db.collection('santaAssignments').doc(assignmentId(ref.id, occRef.id));

        if (body.action === 'santaSettings') {
          const enabled = !!body.enabled;
          const update = { 'santa.enabled': enabled, 'santa.limit': cleanLimit(body.limit) };
          if (!enabled) {
            // Turning it off forgets the draw.
            update['santa.drawnAtMs'] = null;
            update['santa.participantCount'] = 0;
            await assignRef.delete();
          }
          await occRef.update(update);
          return respond(200, { success: true });
        }

        // drawNames
        if (!santa.enabled) return respond(400, { success: false, reason: 'santa_off' });
        const members = circleData.memberIds || [];
        if (members.length < 3) return respond(400, { success: false, reason: 'need_three' });
        const redraw = !!santa.drawnAtMs;
        await assignRef.set({ pairs: drawPairs(members), drawnAtMs: Date.now() });
        await occRef.update({ 'santa.drawnAtMs': Date.now(), 'santa.participantCount': members.length });
        await sendToUsers(db, members, {
          title: `${occ.name}: Secret Santa`,
          body: redraw
            ? 'Names were drawn again. Open Findery to see who you\u2019re buying for now.'
            : 'Names are drawn! Open Findery to see who you\u2019re buying for.',
          path: `/?circle=${encodeURIComponent(ref.id)}&occasion=${encodeURIComponent(occRef.id)}`
        });
        return respond(200, { success: true, participants: members.length, redraw });
      }

      case 'announceLists': {
        if (typeof body.listId !== 'string' || !body.listId) return respond(400, { success: false, reason: 'missing_list' });
        const listRef = db.collection('sharedLists').doc(body.listId);
        const listSnap = await listRef.get();
        if (!listSnap.exists || listSnap.data().ownerId !== uid) {
          return respond(403, { success: false, reason: 'not_your_list' });
        }
        const list = listSnap.data();
        const announced = Array.isArray(list.announcedRefs) ? list.announcedRefs : [];
        const fresh = (Array.isArray(list.occasionRefs) ? list.occasionRefs : []).filter(r => !announced.includes(r));
        const myName = await getDisplayName(db, uid);
        const done = [];
        for (const ref of fresh) {
          const [circleId, occId] = String(ref).split('/');
          if (!circleId || !occId) continue;
          const circleSnap = await db.collection('circles').doc(circleId).get();
          if (!circleSnap.exists || !(circleSnap.data().memberIds || []).includes(uid)) continue;
          const occSnap = await circleSnap.ref.collection('occasions').doc(occId).get();
          if (!occSnap.exists) continue;
          await sendToUsers(db, circleSnap.data().memberIds.filter(m => m !== uid), {
            title: occSnap.data().name || 'Findery',
            body: `${myName} added their list.`,
            path: `/?circle=${encodeURIComponent(circleId)}&occasion=${encodeURIComponent(occId)}`
          });
          done.push(ref);
        }
        if (done.length) await listRef.update({ announcedRefs: FieldValue.arrayUnion(...done) });
        return respond(200, { success: true, announced: done.length });
      }

      default:
        return respond(400, { success: false, reason: 'unknown_action' });
    }
  } catch (err) {
    console.error('circles error:', body.action, err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
