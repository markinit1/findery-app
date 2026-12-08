// "Find a better price" (Drop 8).
//
// POST { action, ... }  (sign-in required)
//   status                          -> { hasOwnKey, sharedAvailable, usedToday, dailyLimit }
//   saveKey  { apiKey }             -> saves the user's own Claude key (never sent back)
//   removeKey
//   cached   { itemId, shareId? }   -> last search for this item, or null
//   search   { itemId, shareId? }   -> runs Claude + web search, saves and returns results
//   verify   { itemId, shareId? }   -> visits each result link and confirms the price
//
// Without shareId the item is the viewer's own. With shareId the item must be
// on that shared list (anyone signed in who has the link can search it).
//
// Key rule (Mark, 2026-11-30): the viewer's own key if they've saved one;
// otherwise Mark's key (Netlify env ANTHROPIC_API_KEY), limited to
// DAILY_LIMIT searches per person per day (Pacific time).
//
// Netlify's free plan stops a function after 30 seconds, so the search and the
// price checks are two separate calls.

const { admin, getAdminApp } = require('./_lib/firebaseAdmin');
const { getViewerUid } = require('./_lib/viewer');
const { respond, parseBody } = require('./_lib/http');
const { readProduct } = require('./_lib/priceParser');

const DAILY_LIMIT = Number(process.env.BETTER_PRICE_DAILY_LIMIT) || 5;
const MODEL = process.env.BETTER_PRICE_MODEL || 'claude-haiku-5-5';
const CLAUDE_TIMEOUT_MS = 24000;
const PAGE_TIMEOUT_MS = 7000;
const MAX_RESULTS = 6;

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Overridable in tests.
let fetchImpl = (...args) => fetch(...args);

function todayPacific() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
}

function storeFromUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    const known = {
      'amazon.com': 'Amazon', 'a.co': 'Amazon', 'walmart.com': 'Walmart', 'target.com': 'Target',
      'ebay.com': 'eBay', 'ae.com': 'American Eagle', 'basspro.com': 'Bass Pro Shops',
      'cabelas.com': "Cabela's", 'rei.com': 'REI', 'homedepot.com': 'The Home Depot',
      'lowes.com': "Lowe's", 'bestbuy.com': 'Best Buy', 'costco.com': 'Costco', 'kohls.com': "Kohl's"
    };
    if (known[host]) return known[host];
    const base = host.split('.').slice(-2, -1)[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch (e) {
    return '';
  }
}

function sameSite(a, b) {
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } };
  const ha = host(a); const hb = host(b);
  if (!ha || !hb) return false;
  const amazon = (h) => h === 'a.co' || h.endsWith('amazon.com');
  if (amazon(ha) && amazon(hb)) return true;
  return ha === hb || ha.endsWith('.' + hb) || hb.endsWith('.' + ha);
}

// Find the item and check the viewer may search it.
async function resolveItem(db, viewerUid, itemId, shareId) {
  if (typeof itemId !== 'string' || !itemId || itemId.includes('/')) return { error: 'bad_item' };
  let ownerUid = viewerUid;
  if (shareId) {
    if (typeof shareId !== 'string' || shareId.includes('/')) return { error: 'bad_item' };
    const listSnap = await db.collection('sharedLists').doc(shareId).get();
    if (!listSnap.exists) return { error: 'not_found' };
    const list = listSnap.data();
    if (!(list.itemIds || []).includes(itemId)) return { error: 'not_found' };
    ownerUid = list.ownerId;
  }
  const itemSnap = await db.collection('users').doc(ownerUid).collection('items').doc(itemId).get();
  if (!itemSnap.exists) return { error: 'not_found' };
  const d = itemSnap.data();
  return {
    ownerUid,
    item: { name: d.name || '', price: typeof d.price === 'number' ? d.price : null, store: d.store || '', url: d.url || '' },
    cacheRef: db.collection('users').doc(viewerUid).collection('priceSearches').doc(`${ownerUid}_${itemId}`)
  };
}

function buildPrompt(item) {
  const lines = [
    'I want to buy this product and need the best current price from reputable US retailers.',
    `Product: ${item.name}`
  ];
  if (item.store) lines.push(`Seen at: ${item.store}`);
  if (item.price != null) lines.push(`Price seen: $${item.price.toFixed(2)}`);
  if (item.url) lines.push(`Link: ${item.url}`);
  lines.push(
    '',
    'Search the web for this same product at other stores. Also include the store where it was seen, with its current price, if you find it.',
    'Rules:',
    '- Only use product page URLs that appeared in your search results. Never guess or build a URL.',
    '- "match" is "same" only when it is clearly the identical product (same brand, model, size or variant). Otherwise "similar".',
    '- Skip marketplace listings from unknown sellers, used items, and price comparison sites.',
    '- If you cannot find the exact product elsewhere, list the closest matches as "similar" rather than returning nothing.',
    '- Keep any notes before the JSON to one short sentence.',
    '- price is the current price in US dollars as a number; onSale is true when the page shows a reduced price.',
    `- At most ${MAX_RESULTS} results, cheapest first.`,
    '',
    'Finish with only this JSON and nothing after it:',
    '{"results":[{"store":"","title":"","price":0,"onSale":false,"url":"","match":"same"}],"summary":"one short sentence"}'
  );
  return lines.join('\n');
}

// Pull the last {...} JSON object out of Claude's text.
function parseClaudeJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/g);
  const candidates = [];
  if (fenced) fenced.forEach(f => candidates.push(f.replace(/```(?:json)?/g, '').trim()));
  const first = text.indexOf('{"results"');
  if (first >= 0) candidates.push(text.slice(first, text.lastIndexOf('}') + 1));
  for (let i = candidates.length - 1; i >= 0; i--) {
    try {
      const obj = JSON.parse(candidates[i]);
      if (obj && Array.isArray(obj.results)) return obj;
    } catch (e) { /* try the next one */ }
  }
  return null;
}

// Comparable form of a link: no www., lower-case host, no query/hash, no trailing slash.
function normLink(u) {
  try {
    const x = new URL(String(u).trim());
    const host = x.hostname.toLowerCase().replace(/^www\./, '');
    const path = decodeURIComponent(x.pathname).replace(/\/+$/, '').toLowerCase();
    return host + path;
  } catch (e) { return ''; }
}
function hostOf(u) {
  try { return new URL(String(u).trim()).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return ''; }
}

async function postClaude(apiKey, body, msLeft) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), msLeft);
  try {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body)
    });
    if (res.status === 401 || res.status === 403) return { error: 'bad_key' };
    if (res.status === 429 || res.status === 529) return { error: 'claude_busy' };
    if (res.status === 400) {
      const b = await res.json().catch(() => ({}));
      const msg = (b.error && b.error.message) || '';
      return { error: /credit|billing|balance/i.test(msg) ? 'no_credit' : 'claude_error', detail: msg.slice(0, 200) };
    }
    if (!res.ok) return { error: 'claude_error' };
    return { data: await res.json() };
  } catch (err) {
    return { error: err.name === 'AbortError' ? 'timeout' : 'claude_unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

async function callClaude(apiKey, item) {
  const started = Date.now();
  const tools = [{
    type: 'web_search_20250305',
    name: 'web_search',
    max_uses: 3,
    user_location: { type: 'approximate', country: 'US', timezone: 'America/Los_Angeles' }
  }];
  const messages = [{ role: 'user', content: buildPrompt(item) }];
  const content = [];
  let stopReason = '';
  // A long search can pause partway ("pause_turn"); send it back to finish,
  // as long as there's time left before Netlify's 30-second limit.
  for (let round = 0; round < 3; round++) {
    const msLeft = CLAUDE_TIMEOUT_MS - (Date.now() - started);
    if (msLeft < 4000) break;
    const r = await postClaude(apiKey, { model: MODEL, max_tokens: 4000, tools, messages }, msLeft);
    if (r.error) {
      if (content.length && r.error === 'timeout') break; // use what we have
      return r;
    }
    (r.data.content || []).forEach(b => content.push(b));
    stopReason = r.data.stop_reason || '';
    if (stopReason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: r.data.content });
  }

  // Every link the search returned or cited. Results must come from these
  // pages (or at least these stores), so Claude can't make up a link.
  const seen = new Set();
  const hosts = new Set();
  const text = [];
  let searches = 0;
  content.forEach(block => {
    if (block.type === 'server_tool_use') searches++;
    if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
      block.content.forEach(x => { if (x && x.url) { seen.add(normLink(x.url)); hosts.add(hostOf(x.url)); } });
    }
    if (block.type === 'text') {
      text.push(block.text || '');
      (block.citations || []).forEach(c => { if (c && c.url) { seen.add(normLink(c.url)); hosts.add(hostOf(c.url)); } });
    }
  });
  const diag = { stopReason, searches, pagesFound: seen.size, listed: 0, kept: 0, needCheck: 0, ms: Date.now() - started };
  const parsed = parseClaudeJson(text.join('\n'));
  if (!parsed) return { error: 'no_results', diag: { ...diag, parsed: false } };
  diag.parsed = true;
  diag.listed = parsed.results.length;

  const out = [];
  const urls = new Set();
  for (const r of parsed.results) {
    if (!r || typeof r.url !== 'string' || !/^https?:\/\//i.test(r.url.trim())) continue;
    const url = r.url.trim().replace(/^http:/i, 'https:');
    const key = normLink(url);
    if (!key || urls.has(key)) continue;
    // Exact page from the search: trusted. Same store, different page: keep it
    // only if the price check can open it and read a price ("verify").
    let needsCheck = false;
    if (!seen.has(key)) {
      if (!hosts.has(hostOf(url))) continue;
      needsCheck = true;
    }
    const price = typeof r.price === 'number' ? r.price : parseFloat(String(r.price || '').replace(/[^0-9.]/g, ''));
    if (!(price > 0)) continue;
    urls.add(key);
    if (needsCheck) diag.needCheck++;
    out.push({
      store: String(r.store || '').slice(0, 60) || storeFromUrl(url),
      title: String(r.title || '').slice(0, 160),
      price: Math.round(price * 100) / 100,
      onSale: !!r.onSale,
      url: url.slice(0, 1000),
      match: r.match === 'same' ? 'same' : 'similar',
      confirmed: null,
      needsCheck
    });
    if (out.length >= MAX_RESULTS) break;
  }
  diag.kept = out.length;
  return { results: out, summary: String(parsed.summary || '').slice(0, 300), diag };
}

// Cheapest first; rows with no price go last.
function byPrice(a, b) {
  const pa = typeof a.price === 'number' ? a.price : Infinity;
  const pb = typeof b.price === 'number' ? b.price : Infinity;
  return pa - pb;
}

// Always list the store the item came from, so the summary never mentions a
// price that isn't in the list. Uses the item's own link and last known price;
// "verify" then checks that link like the others.
function withOriginal(results, item) {
  const out = results.slice();
  if (item.url && /^https?:\/\//i.test(item.url)) {
    const idx = out.findIndex(r => sameSite(r.url, item.url));
    if (idx >= 0) {
      out[idx] = { ...out[idx], original: true };
    } else {
      out.push({
        store: item.store || storeFromUrl(item.url),
        title: item.name,
        price: item.price,
        onSale: false,
        url: item.url,
        match: 'same',
        confirmed: null,
        original: true
      });
    }
  }
  return out.sort(byPrice);
}

async function checkOne(result) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const res = await fetchImpl(result.url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': DESKTOP_USER_AGENT, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' }
    });
    if (!res.ok) return { ...result, confirmed: false };
    const html = await res.text();
    const read = readProduct(html, result.url);
    if (read.blocked || typeof read.price !== 'number') return { ...result, confirmed: false };
    // The page's own price wins over what the search said.
    const changed = typeof result.price !== 'number' || Math.abs(read.price - result.price) >= 0.01;
    return { ...result, price: read.price, confirmed: true, priceChanged: changed };
  } catch (e) {
    return { ...result, confirmed: false };
  } finally {
    clearTimeout(timer);
  }
}

async function getKey(db, uid) {
  const snap = await db.collection('users').doc(uid).collection('private').doc('claude').get();
  const key = snap.exists ? snap.data().apiKey : null;
  return typeof key === 'string' && key ? key : null;
}

async function usage(db, uid) {
  const snap = await db.collection('priceSearchUsage').doc(uid).get();
  const d = snap.exists ? snap.data() : {};
  return d.day === todayPacific() ? (d.count || 0) : 0;
}

function serialize(cache) {
  if (!cache) return null;
  return {
    results: cache.results || [],
    summary: cache.summary || '',
    searchedAtMs: cache.searchedAtMs || null,
    verifiedAtMs: cache.verifiedAtMs || null,
    itemName: cache.itemName || '',
    diag: cache.diag || null
  };
}

async function handler(event) {
  if (event.httpMethod !== 'POST') return respond(405, { error: 'method_not_allowed' });
  const body = parseBody(event);
  if (!body) return respond(400, { error: 'bad_request' });
  const uid = await getViewerUid(event);
  if (!uid) return respond(401, { error: 'sign_in_required' });

  getAdminApp();
  const db = admin.firestore();
  const sharedKey = process.env.ANTHROPIC_API_KEY || '';

  try {
    switch (body.action) {
      case 'status': {
        const [own, used] = await Promise.all([getKey(db, uid), usage(db, uid)]);
        return respond(200, { hasOwnKey: !!own, sharedAvailable: !!sharedKey, usedToday: used, dailyLimit: DAILY_LIMIT });
      }

      case 'saveKey': {
        const key = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
        if (!/^sk-ant-[A-Za-z0-9_\-]{20,}$/.test(key)) return respond(400, { error: 'bad_key_format' });
        await db.collection('users').doc(uid).collection('private').doc('claude').set({ apiKey: key, savedAtMs: Date.now() });
        return respond(200, { ok: true });
      }

      case 'removeKey': {
        await db.collection('users').doc(uid).collection('private').doc('claude').delete();
        return respond(200, { ok: true });
      }

      case 'cached': {
        const r = await resolveItem(db, uid, body.itemId, body.shareId);
        if (r.error) return respond(404, { error: r.error });
        const snap = await r.cacheRef.get();
        return respond(200, { search: snap.exists ? serialize(snap.data()) : null });
      }

      case 'search': {
        const r = await resolveItem(db, uid, body.itemId, body.shareId);
        if (r.error) return respond(404, { error: r.error });
        if (!r.item.name) return respond(400, { error: 'no_name' });

        let apiKey = await getKey(db, uid);
        let usingShared = false;
        if (!apiKey) {
          if (!sharedKey) return respond(403, { error: 'no_key' });
          // Count the search before calling Claude, in a transaction, so two taps can't overspend.
          const usageRef = db.collection('priceSearchUsage').doc(uid);
          const allowed = await db.runTransaction(async (tx) => {
            const snap = await tx.get(usageRef);
            const d = snap.exists ? snap.data() : {};
            const count = d.day === todayPacific() ? (d.count || 0) : 0;
            if (count >= DAILY_LIMIT) return false;
            tx.set(usageRef, { day: todayPacific(), count: count + 1 });
            return true;
          });
          if (!allowed) return respond(429, { error: 'daily_limit', dailyLimit: DAILY_LIMIT });
          apiKey = sharedKey;
          usingShared = true;
        }

        const found = await callClaude(apiKey, r.item);
        if (found.error) {
          // A bad own key shouldn't look like Mark's key failed, and vice versa.
          const error = found.error === 'bad_key' && usingShared ? 'shared_key_problem' : found.error;
          const errorStatus = error === 'no_results' ? 200 : 502;
          if (error === 'no_results') {
            const cache = { results: withOriginal([], r.item), summary: '', searchedAtMs: Date.now(), verifiedAtMs: null, itemName: r.item.name, diag: found.diag || null };
            await r.cacheRef.set(cache);
            return respond(200, { search: serialize(cache), usedShared: usingShared });
          }
          return respond(errorStatus, { error });
        }
        const cache = { results: withOriginal(found.results, r.item), summary: found.summary, searchedAtMs: Date.now(), verifiedAtMs: null, itemName: r.item.name, diag: found.diag || null };
        await r.cacheRef.set(cache);
        return respond(200, { search: serialize(cache), usedShared: usingShared });
      }

      case 'verify': {
        const r = await resolveItem(db, uid, body.itemId, body.shareId);
        if (r.error) return respond(404, { error: r.error });
        const snap = await r.cacheRef.get();
        if (!snap.exists) return respond(404, { error: 'no_search' });
        const cache = snap.data();
        const checked = (await Promise.all((cache.results || []).map(checkOne)))
          // A link that wasn't itself in the search results stays only if it opened and showed a price.
          .filter(x => !x.needsCheck || x.confirmed);
        checked.sort(byPrice);
        if (cache.diag) cache.diag.droppedAfterCheck = (cache.results || []).length - checked.length;
        const updated = { ...cache, results: checked, verifiedAtMs: Date.now() };
        await r.cacheRef.set(updated);
        return respond(200, { search: serialize(updated) });
      }

      default:
        return respond(400, { error: 'unknown_action' });
    }
  } catch (err) {
    console.error('better-price error:', err);
    return respond(500, { error: 'server_error' });
  }
}

exports.handler = handler;
exports._test = { setFetch: (f) => { fetchImpl = f; }, parseClaudeJson, sameSite, storeFromUrl, todayPacific, withOriginal };
exports.sameSite = sameSite;
