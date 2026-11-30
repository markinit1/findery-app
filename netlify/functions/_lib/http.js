// Small shared helpers for the JSON Netlify functions.

function respond(statusCode, bodyObj) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(bodyObj)
  };
}

function parseBody(event) {
  try {
    return JSON.parse(event.body || '{}');
  } catch (e) {
    return null;
  }
}

// Trim and cap a user-typed string. Returns '' if it isn't a string.
function cleanText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

const THEMES = ['classic', 'christmas', 'birthday'];

function cleanTheme(value) {
  return THEMES.includes(value) ? value : 'classic';
}

// "YYYY-MM-DD" or null.
function cleanDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

module.exports = { respond, parseBody, cleanText, cleanTheme, cleanDate, THEMES };
