// Diagnostic: shows how Findery's price reader sees a product page.
// GET /.netlify/functions/price-debug?url=https://store.com/product
// Returns only the numbers it found and where they came from (no page content
// beyond short snippets), so a misread price can be traced.
const { readProduct } = require('./_lib/priceParser');

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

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
    return json(200, { status: res.status, finalUrl: res.url, bytes: html.length, price: r.price, name: r.name, blocked: r.blocked, debug: r.debug });
  } catch (err) {
    return json(502, { error: 'fetch_failed', detail: String(err.message || err).slice(0, 200) });
  }
};
