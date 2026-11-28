const { admin, getAdminApp } = require('./firebaseAdmin');

// Returns the Firebase user ID of whoever made this request, or null if they
// aren't signed in (public share-link visitors) or the token is bad/expired.
// The browser sends it as "Authorization: Bearer <Firebase ID token>".
async function getViewerUid(event) {
  const headers = event.headers || {};
  const header = headers.authorization || headers.Authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  try {
    getAdminApp();
    const decoded = await admin.auth().verifyIdToken(match[1]);
    return decoded.uid || null;
  } catch (err) {
    // An invalid or expired token just means "treat them as a visitor".
    return null;
  }
}

module.exports = { getViewerUid };
