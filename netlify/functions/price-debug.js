// Diagnostic: shows how Findery's price reader sees a product page.
// GET /.netlify/functions/price-debug?url=https://store.com/product
// Returns only the numbers it found and where they came from (no page content
// beyond short snippets), so a misread price can be traced.
const { readProduct, abraSummary } = require('./_lib/priceParser');

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// ?scan=1: look for a discount the page applies with a script after loading
// (the price shows normally first, then a sale price appears). Returns short
// snippets of the page's scripts and data around discount-looking words, and
// which outside script services the page loads.
function scanForDiscounts(html, price) {
  const scripts = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) scripts.push({ attrs: m[1], body: m[2] });
  const hosts = new Set();
  scripts.forEach(sc => {
    const src = (sc.attrs.match(/src=["']([^"']+)/i) || [])[1];
    if (src) { try { hosts.add(new URL(src, 'https://x.invalid').hostname); } catch (e) { /* skip */ } }
  });
  const words = /(discount|compare_at|compareAt|sale_price|salePrice|percent(age)?_?off|% off|promo|automatic|price_rule|priceRule|markdown|strike)/gi;
  const snippets = [];
  const cents = typeof price === 'number' ? String(Math.round(price * 100)) : null;
  scripts.forEach((sc, i) => {
    if (!sc.body || sc.body.length < 20) return;
    let w; words.lastIndex = 0;
    let count = 0;
    while ((w = words.exec(sc.body)) && count < 3 && snippets.length < 30) {
      const start = Math.max(0, w.index - 120);
      snippets.push({ script: i, type: (sc.attrs.match(/type=["']([^"']+)/i) || [])[1] || 'js', id: (sc.attrs.match(/id=["']([^"']+)/i) || [])[1] || '', text: sc.body.slice(start, w.index + 180).replace(/\s+/g, ' ') });
      count++;
      words.lastIndex = w.index + 200;
    }
  });
  // Elements in the page itself that look like discount placeholders.
  const markup = [];
  const tagRe = /<[^>]+(discount|sale|badge|strike|compare)[^>]*>/gi;
  let t;
  while ((t = tagRe.exec(html)) && markup.length < 15) markup.push(t[0].slice(0, 200));
  return {
    scriptCount: scripts.length,
    outsideScriptHosts: Array.from(hosts).slice(0, 40),
    snippets,
    markup,
    priceInCents: cents,
    centsMentions: cents ? (html.match(new RegExp('\\b' + cents + '\\b', 'g')) || []).length : 0
  };
}

exports.handler = async (event) => {
  const url = (event.queryStringParameters || {}).url || '';
  const json = (code, body) => ({ statusCode: code, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body, null, 2) });
  if (!/^https:\/\/[^\s]+$/i.test(url)) return json(400, { error: 'Pass ?url=https://...' });
  let host;
  try { host = new URL(url).hostname; } catch (e) { return json(400, { error: 'bad url' }); }
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) || host.endsWith('.internal')) return json(400, { error: 'not allowed' });
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': DESKTOP_USER_AGENT, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' } });
    const html = await res.text();
    const r = readProduct(html, res.url || url, true);
    const out = { status: res.status, finalUrl: res.url, bytes: html.length, price: r.price, name: r.name, blocked: r.blocked, debug: r.debug };
    const q = event.queryStringParameters || {};
    if (q.scan) out.scan = scanForDiscounts(html, r.price);
    if (q.abra || q.scan) out.abra = abraSummary(html, res.url || url);
    // ?find=TEXT&len=N: longer extracts (up to 6000 chars) starting a little
    // before each of the first 3 places TEXT appears, to read a whole data block.
    if (q.find) {
      const len = Math.min(6000, Math.max(200, parseInt(q.len, 10) || 2500));
      const extracts = [];
      let from = 0;
      while (extracts.length < 3) {
        const at = html.indexOf(q.find, from);
        if (at < 0) break;
        extracts.push(html.slice(Math.max(0, at - 100), at + len));
        from = at + q.find.length;
      }
      out.find = { text: q.find, matches: extracts.length, extracts };
    }
    return json(200, out);
  } catch (err) {
    return json(502, { error: 'fetch_failed', detail: String(err.message || err).slice(0, 200) });
  }
};
