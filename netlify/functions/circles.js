const crypto = require('crypto');
const { getDb, admin } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond, parseBody, cleanText, cleanTheme, cleanDate } = require('./_lib/http');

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
          createdAt: FieldValue.serverTimestamp()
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

      default:
        return respond(400, { success: false, reason: 'unknown_action' });
    }
  } catch (err) {
    console.error('circles error:', body.action, err);
    return respond(500, { success: false, reason: 'server_error' });
  }
};
