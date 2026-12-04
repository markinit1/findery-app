const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');

admin.initializeApp();
const db = admin.firestore();

const cheerio = require('cheerio');

// ===== Price reader =====
const SALE_CLASS = /(sale|now|current|promo|discount|special|final|reduced|offer)[-_ ]?price|price[-_ ]?(sale|now|current|promo|discount|special|final|reduced)|sale-?price|now-?price/i;
const OLD_PRICE_SELECTORS = [
  's', 'del', 'strike',
  '[class*="compare"]', '[class*="was-"]', '[class*="was_"]', '[class*="wasPrice"]', '[class*="old-price"]',
  '[class*="oldPrice"]', '[class*="regular-price"]', '[class*="regularPrice"]', '[class*="list-price"]',
  '[class*="listPrice"]', '[class*="original"]', '[class*="strike"]', '[class*="line-through"]', '[class*="msrp"]',
  '[class*="crossed"]', '[class*="before-price"]', '[data-testid*="list-price"]', '[aria-label*="original price" i]',
  '[aria-label*="was price" i]'
].join(', ');

function toNumber(value) {
  if (value === null || value === undefined) return null;
  const m = String(value).replace(/,/g, '').match(/\d+(?:\.\d{1,2})?/);
  const n = m ? parseFloat(m[0]) : NaN;
  return Number.isFinite(n) && n > 0 && n < 1000000 ? n : null;
}

function looksBlocked(html, $) {
  const title = ($('title').first().text() || '').toLowerCase();
  if (/robot check|are you a human|access denied|captcha|attention required|just a moment|pardon our interruption/.test(title)) return true;
  if (/api-services-support@amazon\.com|\/errors\/validateCaptcha|cf-chl-|px-captcha/i.test(html)) return true;
  return false;
}

// Price-looking amounts in text, skipping discount amounts like "Save $20"
// or "$10 off", which are not what you'd pay.
// "Comp. Value", "Compare at", "MSRP", "List price", "Valued at": a reference
// price the store compares against, never the price you'd pay.
function isComparisonPrice(before, after) {
  // Label right after the price: "$100 Comp. Value", "$200 MSRP".
  if (/^\s*(comp\.?(arable)?\s*value|comp\.?\s*val\b|msrp|list price|retail value)/.test(after)) return true;
  // Label right before the price: "Comp. Value $125", "Compare at $80" - unless
  // that label belongs to a price just before it ("$100 Comp. Value $19.99").
  const m = before.match(/(comp\.?(arable)?\s*value|compare at|compare to|msrp|list price|retail value|valued at|value:)[:\s]*$/);
  if (m) {
    const ahead = before.slice(0, before.length - m[0].length);
    if (!/\$\s?\d[\d,]*(\.\d{2})?\s*$/.test(ahead)) return true;
  }
  return false;
}

// Like pricesInText, but with where each price sits in the text.
function pricesWithPositions(text) {
  const out = [];
  const re = /(US\s?)?\$\s?(\d{1,6}(?:,\d{3})*(?:\.\d{2})?)/g;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
    const after = text.slice(re.lastIndex, re.lastIndex + 12).toLowerCase();
    if (/save\s*$|you save\s*$|off\s*$|savings:?\s*$|discount:?\s*$|over\s*$|orders?\s*$/.test(before)) continue;
    if (/^\s*off\b/.test(after)) continue;
    if (isComparisonPrice(text.slice(Math.max(0, m.index - 40), m.index).toLowerCase(), text.slice(re.lastIndex, re.lastIndex + 24).toLowerCase())) continue;
    // Installments: "4 payments of $37.25", "$25/mo", "or $12 a month".
    if (/(payments?|installments?)\s+of\s*$|\bor\s*$/.test(before) || /^\s*(\/\s*mo|a month|per month|\/month|x\s*\d)/.test(after)) continue;
    const n = toNumber(m[2]);
    if (n !== null) out.push({ n, start: m.index, end: re.lastIndex });
  }
  return out;
}

// A sale shown in plain text: the regular price and a lower one right next
// to each other ("$59.95 Now $29.97", "$150.00 $99.00 Sale"), not just any
// lower price somewhere further down the page (other products, add-ons).
function adjacentSale(text, regular) {
  const ps = pricesWithPositions(text);
  const SALE_WORDS = /\b(now|sale|save|\d+\s?% off|clearance|deal|was|reg\.?|orig\.?|price)\b/i;
  for (let i = 0; i < ps.length; i++) {
    if (Math.abs(ps[i].n - regular) >= 0.01) continue;
    for (const j of [i - 1, i + 1]) {
      const q = ps[j];
      if (!q || q.n >= regular || q.n < regular * 0.2) continue;
      const a = Math.min(ps[i].end, q.end) === ps[i].end ? ps[i] : q;
      const b = a === ps[i] ? q : ps[i];
      const between = text.slice(a.end, b.start);
      if (between.length > 30) continue;
      // Only spacing and sale words between the two prices.
      if (/[a-z]/i.test(between.replace(SALE_WORDS, '').replace(/\b(price|regular|reg|now|was|from|to)\b/gi, ''))) continue;
      const around = text.slice(Math.max(0, a.start - 40), Math.min(text.length, b.end + 40));
      if (SALE_WORDS.test(around) || between.trim() === '') return q.n;
    }
  }
  return null;
}

function pricesInText(text) {
  const out = [];
  const re = /(US\s?)?\$\s?(\d{1,6}(?:,\d{3})*(?:\.\d{2})?)/g;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 14), m.index).toLowerCase();
    const after = text.slice(re.lastIndex, re.lastIndex + 24).toLowerCase();
    const longBefore = text.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
    if (/save\s*$|you save\s*$|off\s*$|savings:?\s*$|discount:?\s*$|over\s*$|orders?\s*$/.test(before)) continue;
    if (/^\s*off\b/.test(after)) continue;
    if (isComparisonPrice(longBefore, after)) continue;
    const n = toNumber(m[2]);
    if (n !== null) out.push(n);
  }
  return out;
}

let pageUrlForLd = '';
let debugInfo = null;

// Choose the price for the variant being viewed:
//  1. the variant named in the link (?variant=123), or whose URL/color matches the page;
//  2. otherwise the most common in-stock price (a sale on every size shows here);
//  3. ties go to the first-listed offer (usually the default variant).
// An AggregateOffer on its own still uses its "from" price.
function pickOffer(offers, pageUrl) {
  if (!offers.length) return null;
  const inStock = offers.filter(o => !o.out);
  const pool = inStock.length ? inStock : offers;
  const distinct = new Set(pool.map(o => o.price));
  if (distinct.size === 1) return pool[0].price;

  let url = null;
  try { url = new URL(pageUrl); } catch (e) { url = null; }
  if (url) {
    const variantId = url.searchParams.get('variant');
    if (variantId) {
      const hit = offers.find(o => o.url.includes(variantId) || o.sku === variantId);
      if (hit) return hit.price;
    }
    const path = url.pathname.replace(/\/$/, '').toLowerCase();
    const lastSeg = path.split('/').pop();
    const byUrl = pool.filter(o => {
      try { return o.url && new URL(o.url, url).pathname.replace(/\/$/, '').toLowerCase() === path; } catch (e) { return false; }
    });
    const matches = byUrl.length ? byUrl : pool.filter(o => o.color && lastSeg && o.color.replace(/\s+/g, '-') === lastSeg);
    if (matches.length) return mostCommon(matches);
  }
  return mostCommon(pool);
}

function mostCommon(list) {
  const counts = new Map();
  list.forEach(o => counts.set(o.price, (counts.get(o.price) || 0) + 1));
  let best = list[0].price; let bestCount = 0;
  for (const o of list) {
    const c = counts.get(o.price);
    if (c > bestCount) { best = o.price; bestCount = c; }
  }
  return best;
}

function readJsonLd($) {
  const result = { name: null, price: null, imageUrl: null };
  $('script[type="application/ld+json"]').each((_, el) => {
    let parsed;
    try { parsed = JSON.parse($(el).contents().text()); } catch (e) { return; }
    const roots = Array.isArray(parsed) ? parsed : [parsed];
    for (const root of roots) {
      const nodes = root && root['@graph'] ? root['@graph'] : [root];
      for (const node of nodes) {
        if (!node) continue;
        const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
        if (!types.includes('Product') && !types.includes('ProductGroup')) continue;
        if (!result.name && typeof node.name === 'string') result.name = node.name;
        if (!result.imageUrl && node.image) {
          const img = Array.isArray(node.image) ? node.image[0] : node.image;
          result.imageUrl = typeof img === 'string' ? img : (img && img.url) || null;
        }
        // Gather every offer with what it belongs to (variant URL, color, SKU), so
        // we can pick the one for the variant on this page. A product group often
        // lists every color and size; the cheapest of those may be a different
        // color on clearance, not the one being viewed.
        const offers = [];
        const addOffers = (raw, variant) => {
          const list = Array.isArray(raw) ? raw : [raw];
          for (const o of list) {
            if (!o) continue;
            const prices = [];
            [o.price].forEach(p => { const n = toNumber(p); if (n !== null) prices.push(n); });
            const specs = o.priceSpecification ? (Array.isArray(o.priceSpecification) ? o.priceSpecification : [o.priceSpecification]) : [];
            for (const sp of specs) {
              if (sp && /Strikethrough|ListPrice|MSRP/i.test(String(sp.priceType || ''))) continue;
              const n = toNumber(sp && sp.price);
              if (n !== null) prices.push(n);
            }
            const low = toNumber(o.lowPrice);
            if (!prices.length && low === null) continue;
            offers.push({
              price: prices.length ? Math.min(...prices) : low,
              aggregate: !prices.length && low !== null,
              out: !!(o.availability && /OutOfStock|Discontinued|SoldOut/i.test(String(o.availability))),
              url: String(o.url || (variant && variant.url) || ''),
              sku: String(o.sku || (variant && (variant.sku || variant.productID)) || ''),
              color: String((variant && variant.color) || o.color || '').toLowerCase()
            });
          }
        };
        if (node.offers) addOffers(node.offers, null);
        if (Array.isArray(node.hasVariant)) node.hasVariant.forEach(v => v && v.offers && addOffers(v.offers, v));
        const chosen = pickOffer(offers, pageUrlForLd);
        if (debugInfo) debugInfo.jsonLd.push({ type: types.join(','), offers: offers.slice(0, 40), chosen });
        if (chosen !== null) {
          result.price = result.price === null ? chosen : Math.min(result.price, chosen);
        }
      }
    }
  });
  return result;
}

// A price shown in an element whose class says it's the sale / current price.
function readSaleElement($) {
  let best = null;
  $('[class], [data-testid], [itemprop]').each((_, el) => {
    const $el = $(el);
    const cls = `${$el.attr('class') || ''} ${$el.attr('data-testid') || ''}`;
    if (!SALE_CLASS.test(cls)) return;
    if ($el.children().length > 6) return; // a big container, not a price tag
    const prices = pricesInText($el.text());
    const fromAttr = toNumber($el.attr('content'));
    const n = fromAttr !== null ? fromAttr : (prices.length ? prices[0] : null);
    if (n !== null && debugInfo && debugInfo.saleElements.length < 15) {
      debugInfo.saleElements.push({ price: n, tag: el.tagName, class: cls.trim().slice(0, 120), text: $el.text().replace(/\s+/g, ' ').trim().slice(0, 120) });
    }
    if (n !== null && (best === null || n < best)) best = n;
  });
  return best;
}

// The visible page, starting at the product heading.
function readVisibleText(html) {
  const $c = cheerio.load(html);
  $c('script, style, nav, header, footer, noscript, svg').remove();
  $c(OLD_PRICE_SELECTORS).remove();
  const full = $c('body').text().replace(/\s+/g, ' ');
  const h1 = $c('h1').first().text().replace(/\s+/g, ' ').trim();
  let scan = full;
  if (h1) {
    const idx = full.indexOf(h1);
    if (idx !== -1) scan = full.slice(idx);
  }
  const windowText = scan.slice(0, 700);
  const prices = pricesInText(windowText);
  if (!prices.length) return { price: null, saleHint: false, nearby: [], windowText };
  const saleHint = /\b(now|sale|save|\d+\s?% off|clearance|deal|was|reg\.?|orig\.?)\b/i.test(windowText);
  const nearby = prices.slice(0, 4);
  // "$59.95 Now $29.97": with sale wording around, the lowest of the first
  // few prices is the one you'd pay (ignoring anything under 20% of the
  // highest, which is likely an add-on or a "save" amount).
  if (saleHint && nearby.length > 1) {
    const max = Math.max(...nearby);
    const sane = nearby.filter(n => n >= max * 0.2);
    return { price: Math.min(...sane), saleHint, nearby, windowText };
  }
  return { price: prices[0], saleHint, nearby, windowText };
}

// Abra promotions (a Shopify discount add-on). Some stores, like DUX, run an
// automatic sale through Abra: the page arrives at full price and a script
// swaps in the sale price a moment later. The promotion itself is written into
// the page as window.Abra.publicPromotion, so we can read it and work out the
// sale price ourselves.
//
// abraSalePrice(html, pageUrl, regularPrice) -> { price, title, percent, amount } | null
// abraSummary(html, pageUrl) -> compact description for the price diagnostic

function readJsStringLiteral(src, start) {
  const q = src[start];
  let i = start + 1;
  let out = '';
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') { out += c + (src[i + 1] || ''); i += 2; continue; }
    if (c === q) return { raw: out, end: i + 1 };
    out += c;
    i++;
  }
  return null;
}

function decodeLiteral(raw, quote) {
  // Turn the inside of a JS string literal into its value, via JSON rules.
  let body = raw;
  if (quote === "'") body = body.replace(/\\'/g, "'").replace(/(^|[^\\])"/g, '$1\\"');
  if (quote === '`') body = body.replace(/\\`/g, '`').replace(/(^|[^\\])"/g, '$1\\"');
  return JSON.parse('"' + body + '"');
}

function readBalancedObject(src, start) {
  let depth = 0;
  let inStr = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (c === '\\') { i++; continue; }
      if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'") { inStr = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  return null;
}

function extractPromotion(html) {
  let from = 0;
  while (true) {
    const at = html.indexOf('publicPromotion', from);
    if (at < 0) return null;
    from = at + 15;
    const eq = html.indexOf('=', at);
    if (eq < 0 || eq - at > 40) continue;
    let i = eq + 1;
    while (/\s/.test(html[i])) i++;
    if (html.startsWith('JSON.parse(', i)) { i += 11; while (/\s/.test(html[i])) i++; }
    try {
      if (html[i] === '{') {
        const text = readBalancedObject(html, i);
        if (text) return JSON.parse(text);
      } else if (html[i] === '"' || html[i] === "'" || html[i] === '`') {
        const lit = readJsStringLiteral(html, i);
        if (lit) return JSON.parse(decodeLiteral(lit.raw, html[i]));
      }
    } catch (e) { /* try the next mention */ }
  }
}

function handleFromUrl(pageUrl) {
  try {
    const m = new URL(pageUrl).pathname.match(/\/products\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]).toLowerCase() : null;
  } catch (e) { return null; }
}

function activeNow(o, now) {
  if (!o) return true;
  if (o.status && String(o.status).toUpperCase() !== 'ACTIVE') return false;
  const s = o.startsAt ? Date.parse(o.startsAt) : null;
  const e = o.endsAt ? Date.parse(o.endsAt) : null;
  if (s && now < s) return false;
  if (e && now >= e) return false;
  return true;
}

// The store's own product number for this page (Shopify), e.g. 7633027596336.
function pageProductId(html) {
  const pats = [
    /ShopifyAnalytics\.meta\s*=\s*[\s\S]{0,600}?"product"\s*:\s*\{\s*"id"\s*:\s*"?(\d{6,})/,
    /"rid"\s*:\s*(\d{6,})\s*,\s*"rtyp"\s*:\s*"product"/,
    /"rtyp"\s*:\s*"product"\s*,\s*"rid"\s*:\s*(\d{6,})/,
    /gid:\/\/shopify\/Product\/(\d{6,})/
  ];
  for (const re of pats) { const m = html.match(re); if (m) return m[1]; }
  return null;
}

function idListIncludes(list, id) {
  if (!Array.isArray(list) || !id) return false;
  return list.some(x => String(x) === id || String(x) === `gid://shopify/Product/${id}`);
}

function entryIncludes(entry, handle, productId) {
  return listIncludes(entry.products, handle) || idListIncludes(entry.productIds, productId) ||
    idListIncludes(entry.products, productId);
}

function listIncludes(list, handle) {
  if (!Array.isArray(list)) return false;
  return list.some(p => {
    if (typeof p === 'string') return p.toLowerCase() === handle;
    if (p && typeof p === 'object') return [p.handle, p.productHandle, p.slug].some(h => typeof h === 'string' && h.toLowerCase() === handle);
    return false;
  });
}

// Find a percentage or fixed amount anywhere in a discount entry.
function readValue(entry) {
  let found = null;
  const visit = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 4 || found) return;
    if (Array.isArray(o)) { if (o.length <= 5) o.forEach(x => visit(x, depth + 1)); return; }
    const type = String(o.type || o.valueType || o.kind || o.__typename || '').toUpperCase();
    for (const k of Object.keys(o)) {
      const v = o[k];
      const num = typeof v === 'number' ? v : (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? parseFloat(v) : null);
      if (num === null) continue;
      if (/percent/i.test(k)) { found = { percent: num <= 1 ? num * 100 : num }; return; }
      if (/^(value|amount)$/i.test(k) && /PERCENT/.test(type)) { found = { percent: num <= 1 ? num * 100 : num }; return; }
      if (/^(value|amount|amountOff|discountAmount)$/i.test(k) && /FIXED|AMOUNT|MONEY/.test(type)) { found = { amount: num }; return; }
    }
    for (const k of Object.keys(o)) if (!/^products?$|handles?$/i.test(k)) visit(o[k], depth + 1);
  };
  visit(entry, 0);
  return found;
}

// Conditions we don't try to reason about (buy X, spend $Y): skip those entries.
function hasRequirement(entry) {
  const s = JSON.stringify(entry, (k, v) => (/^products?$/i.test(k) ? undefined : v));
  return /minimum|minQuantity|minAmount|minSubtotal|threshold|buyQuantity|"quantity"\s*:\s*[2-9]/i.test(s);
}

function discountsOf(promo) {
  const d = promo && promo.discounts;
  if (!d) return [];
  return Array.isArray(d) ? d : Object.values(d);
}

function abraSalePrice(html, pageUrl, regularPrice, now = Date.now()) {
  if (typeof regularPrice !== 'number' || !(regularPrice > 0) || html.indexOf('publicPromotion') < 0) return null;
  const promo = extractPromotion(html);
  const handle = handleFromUrl(pageUrl);
  const productId = pageProductId(html);
  if (!promo || !(handle || productId) || !activeNow(promo, now)) return null;
  let best = null;
  for (const disc of discountsOf(promo)) {
    if (!/automatic/i.test(String(disc.typeName || disc.type || ''))) continue; // codes need typing in at checkout
    if (!activeNow(disc, now)) continue;
    if (disc.appliesOnOneTimePurchase === false) continue;
    const dv = disc.discountValue || disc.value || {};
    const entries = Array.isArray(dv.productDiscounts) ? dv.productDiscounts : [dv];
    for (const entry of entries) {
      if (!activeNow({ startsAt: entry.startsAt, endsAt: entry.endsAt }, now)) continue;
      const applies = String(entry.type || '').toUpperCase() === 'ALL' || entryIncludes(entry, handle, productId);
      if (!applies || hasRequirement(entry)) continue;
      const v = readValue(entry);
      if (!v) continue;
      let price = v.percent !== undefined ? regularPrice * (1 - v.percent / 100) : regularPrice - v.amount;
      price = Math.round(price * 100) / 100;
      if (!(price > 0) || price < regularPrice * 0.2 || price >= regularPrice) continue;
      if (!best || price < best.price) best = { price, title: disc.title || promo.title || '', percent: v.percent, amount: v.amount };
    }
  }
  return best;
}

function compact(o, handle, depth = 0) {
  if (depth > 9) return '...';
  if (Array.isArray(o)) {
    if (o.length > 6) return { count: o.length, includesThisProduct: handle ? listIncludes(o, handle) : null, first: o.slice(0, 3).map(x => compact(x, handle, depth + 1)) };
    return o.map(x => compact(x, handle, depth + 1));
  }
  if (o && typeof o === 'object') {
    const out = {};
    for (const k of Object.keys(o)) out[k] = compact(o[k], handle, depth + 1);
    return out;
  }
  return typeof o === 'string' && o.length > 120 ? o.slice(0, 120) + '...' : o;
}

function abraSummary(html, pageUrl) {
  if (html.indexOf('publicPromotion') < 0) return null;
  const promo = extractPromotion(html);
  if (!promo) return { found: true, parsed: false };
  const handle = handleFromUrl(pageUrl);
  const productId = pageProductId(html);
  const tiers = [];
  for (const disc of discountsOf(promo)) {
    const dv = disc.discountValue || {};
    (Array.isArray(dv.productDiscounts) ? dv.productDiscounts : []).forEach((entry, i) => {
      tiers.push({
        discount: disc.title, tier: i + 1, value: entry.value,
        byHandle: listIncludes(entry.products, handle), byProductId: idListIncludes(entry.productIds, productId),
        otherKeys: Object.keys(entry).filter(k => !/^(products|productIds|value)$/.test(k))
      });
    });
  }
  return { found: true, parsed: true, handle, productId, tiers, promotion: compact(promo, handle) };
}

function readProduct(html, pageUrl, debug) {
  debugInfo = debug ? { jsonLd: [], saleElements: [] } : null;
  const $ = cheerio.load(html);
  const blocked = looksBlocked(html, $);
  pageUrlForLd = pageUrl || '';
  const ld = readJsonLd($);

  const name = ld.name ||
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') || null;

  let imageUrl = ld.imageUrl ||
    $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') || null;

  const metaSale = toNumber($('meta[property="product:sale_price:amount"]').attr('content')) ||
    toNumber($('meta[property="og:sale_price:amount"]').attr('content'));
  const metaPrice = toNumber($('meta[property="product:price:amount"]').attr('content')) ||
    toNumber($('meta[property="og:price:amount"]').attr('content'));
  const microdata = (() => {
    const el = $('[itemprop="price"]').first();
    return el.length ? toNumber(el.attr('content') || el.text()) : null;
  })();
  const saleElement = readSaleElement($);
  const visible = readVisibleText(html);

  // Structured price first (most reliable), then fall back to what's on the page.
  let price = ld.price ?? metaSale ?? metaPrice ?? microdata ?? null;
  // Stores often leave the regular price in their structured data during a
  // sale. If the page clearly shows a lower sale price, trust the page.
  // From plain text, only when the page shows the regular price AND a lower
  // one side by side ("$150.00 $99.00"), the usual sale layout.
  const textSale = price !== null && visible.windowText ? adjacentSale(visible.windowText, price) : null;
  const pageSale = saleElement ?? textSale;
  if (price !== null && pageSale !== null && pageSale < price && pageSale >= price * 0.2) {
    price = pageSale;
  }
  if (price === null) price = saleElement ?? visible.price;

  // A sale a promotions add-on (Abra) applies with a script after the page loads.
  const abra = price !== null ? abraSalePrice(html, pageUrl, price) : null;
  if (abra && abra.price < price) price = abra.price;

  if (debugInfo) {
    debugInfo.abra = abra;
    Object.assign(debugInfo, {
      ldPrice: ld.price, metaSale, metaPrice, microdata, saleElement,
      visible: { price: visible.price, saleHint: visible.saleHint, nearby: visible.nearby },
      textSale, final: price
    });
  }

  let finalName = name;
  if (!finalName) {
    const $c = cheerio.load(html);
    finalName = $c('h1').first().text() || $('title').first().text() || null;
  }
  if (finalName) finalName = finalName.trim().replace(/\s+/g, ' ').slice(0, 200) || null;

  const out = { name: blocked ? null : finalName, price: blocked ? null : price, imageUrl: blocked ? null : imageUrl, blocked };
  if (debugInfo) { out.debug = debugInfo; debugInfo = null; }
  return out;
}
// ===== End of price reader =====

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Returns { price, status } where status is:
//   'ok'       a price was read
//   'blocked'  the store refused us (e.g. Amazon's robot check, or an error page)
//   'no_price' the page loaded but had no readable price
// The price reading itself is the price reader above, the same logic the
// app's paste-a-link parser uses, so the two always agree.
async function fetchProductData(targetUrl) {
  let html;
  try {
    const pageResponse = await fetch(targetUrl, {
      headers: {
        'User-Agent': DESKTOP_USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9'
      },
      redirect: 'follow'
    });
    if (!pageResponse.ok) return { price: null, status: 'blocked' };
    html = await pageResponse.text();
  } catch (err) {
    return { price: null, status: 'blocked' };
  }
  try {
    const product = readProduct(html, targetUrl);
    if (product.blocked) return { price: null, status: 'blocked' };
    if (typeof product.price !== 'number') return { price: null, status: 'no_price' };
    return { price: product.price, status: 'ok' };
  } catch (err) {
    return { price: null, status: 'no_price' };
  }
}

exports.checkPrices = onSchedule(
  {
    schedule: 'every 12 hours',
    retryCount: 0,
    memory: '256MiB',
    timeoutSeconds: 540
  },
  async () => {
    const snapshot = await db.collectionGroup('items').get();
    // Skip items already bought or received ("Got it"): no need to watch their price.
    const itemsWithUrl = snapshot.docs.filter(doc => {
      const d = doc.data();
      if (d.purchased || d.received) return false;
      return typeof d.url === 'string' && d.url.trim().length > 0;
    });

    console.log(`Checking prices for ${itemsWithUrl.length} item(s).`);

    for (const doc of itemsWithUrl) {
      const data = doc.data();
      try {
        const parsed = await fetchProductData(data.url);
        const now = admin.firestore.FieldValue.serverTimestamp();

        // A sale price the user entered ("I'm seeing a lower price") wins for
        // 2 weeks, unless the store's own price drops below it.
        const manual = data.manualSale;
        const manualActive = manual && typeof manual.price === 'number' && typeof manual.untilMs === 'number' && Date.now() < manual.untilMs;

        if (parsed.status === 'ok' && manualActive && parsed.price >= manual.price) {
          await doc.ref.update({ priceCheckedAt: now, priceCheckStatus: 'ok' });
        } else if (parsed.status === 'ok') {
          if (manual) await doc.ref.update({ manualSale: admin.firestore.FieldValue.delete() });
          const newPrice = parsed.price;
          const currentPrice = data.price;
          const changed = currentPrice === null || currentPrice === undefined || newPrice !== currentPrice;

          if (changed) {
            await doc.ref.collection('priceHistory').add({
              price: newPrice,
              previousPrice: currentPrice ?? null,
              checkedAt: now
            });
            await doc.ref.update({
              price: newPrice,
              previousPrice: currentPrice ?? null,
              priceCheckedAt: now,
              priceCheckStatus: 'ok'
            });

            // Only notify on genuine drops: not increases, and not the
            // first-ever price recorded for an item (currentPrice null).
            if (typeof currentPrice === 'number' && newPrice < currentPrice) {
              await sendPriceDropNotification(doc, data, currentPrice, newPrice);
            }
          } else {
            await doc.ref.update({ priceCheckedAt: now, priceCheckStatus: 'ok' });
          }
        } else {
          // Couldn't get a price this run. Record why, so the app can say
          // "Amazon blocks price checks" instead of a misleading "last checked".
          await doc.ref.update({ priceCheckedAt: now, priceCheckStatus: parsed.status });
        }
      } catch (err) {
        console.error(`Error checking item ${doc.id}:`, err.message);
      }

      // Be polite between requests - avoid hammering any one site.
      await new Promise(resolve => setTimeout(resolve, 1500));
    }

    console.log('Price check run complete.');
  }
);

async function sendPriceDropNotification(itemDoc, itemData, oldPrice, newPrice) {
  try {
    const ownerId = itemDoc.ref.parent.parent.id;
    const userDoc = await db.collection('users').doc(ownerId).get();
    const token = userDoc.exists ? userDoc.data().fcmToken : null;
    if (!token) return;

    await admin.messaging().send({
      token,
      notification: {
        title: 'Price drop on Findery',
        body: `${itemData.name || 'An item'} dropped from $${oldPrice.toFixed(2)} to $${newPrice.toFixed(2)}`
      },
      webpush: {
        // Replace with your actual Netlify site URL so tapping the
        // notification opens the app instead of a blank tab.
        fcmOptions: { link: 'https://findery-app.netlify.app/' }
      }
    });
  } catch (err) {
    console.error('Error sending price-drop notification:', err.message);
  }
}
