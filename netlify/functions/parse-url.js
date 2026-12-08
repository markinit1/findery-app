const cheerio = require('cheerio');
const { readProduct } = require('./_lib/priceParser');
const { readVariantDetails } = require('./_lib/variantDetails');

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Shared links often arrive wrapped in text, e.g. "I'm sharing the love with
// you! Check out ... https://www.ae.com/...". Pull out the first web link.
function extractUrl(text) {
  if (typeof text !== 'string') return null;
  const match = text.match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  // Trim punctuation that often trails a link in a sentence.
  return match[0].replace(/[),.!?;:'"\]]+$/, '');
}

// Make image addresses safe to load inside the app (which is served over
// https): "//cdn..." and "http://cdn..." both become "https://cdn...".
function secureImageUrl(src, pageUrl) {
  if (!src || typeof src !== 'string') return null;
  let url = src.trim();
  if (!url) return null;
  if (url.startsWith('//')) url = 'https:' + url;
  else if (!/^https?:\/\//i.test(url) && !/^data:/i.test(url)) {
    try { url = new URL(url, pageUrl).href; } catch (e) { return null; }
  }
  return url.replace(/^http:\/\//i, 'https://');
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return respond(405, { success: false, reason: 'method_not_allowed' });
  }

  let targetUrl;
  try {
    const body = JSON.parse(event.body || '{}');
    targetUrl = extractUrl(body.url);
  } catch (e) {
    return respond(400, { success: false, reason: 'bad_request' });
  }

  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return respond(400, { success: false, reason: 'invalid_url' });
  }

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

    if (!pageResponse.ok) {
      return respond(200, { success: false, reason: 'fetch_failed', status: pageResponse.status, url: targetUrl, store: guessStore(targetUrl) });
    }
    html = await pageResponse.text();
  } catch (err) {
    return respond(200, { success: false, reason: 'network_error', url: targetUrl, store: guessStore(targetUrl) });
  }

  try {
    const store = guessStore(targetUrl);
    const product = readProduct(html, targetUrl);
    if (product.blocked) {
      // e.g. Amazon's robot check. Nothing useful on the page.
      return respond(200, { success: false, reason: 'blocked', store, url: targetUrl });
    }

    let imageUrl = product.imageUrl;
    if (!imageUrl) {
      // Last resort: the first image that isn't a logo or icon.
      const $c = cheerio.load(html);
      $c('header, nav, footer').remove();
      $c('img').each((_, el) => {
        if (imageUrl) return;
        const src = $c(el).attr('src') || $c(el).attr('data-src');
        if (src && !/logo|icon|sprite|spacer|pixel|avatar/i.test(src)) imageUrl = src;
      });
    }

    let variant = { size: null, color: null };
    try { variant = readVariantDetails(html, targetUrl); } catch (e) { /* optional extra */ }
    const result = {
      name: product.name,
      price: product.price,
      imageUrl: secureImageUrl(imageUrl, targetUrl),
      store,
      size: variant.size,
      color: variant.color
    };
    const foundAnything = !!(result.name || result.price !== null || result.imageUrl);
    // url: the cleaned-up link, so the app saves just the link, not the share text.
    return respond(200, { success: foundAnything, url: targetUrl, ...result });
  } catch (err) {
    return respond(200, { success: false, reason: 'parse_error', url: targetUrl });
  }
};

// A friendly store name from the link.
function guessStore(targetUrl) {
  try {
    const host = new URL(targetUrl).hostname.replace(/^www\./, '');
    const KNOWN_STORES = {
      'ae.com': 'American Eagle', 'aerie.com': 'Aerie', 'basspro.com': 'Bass Pro Shops',
      'cabelas.com': "Cabela's", 'rei.com': 'REI', 'llbean.com': 'L.L.Bean', 'target.com': 'Target',
      'walmart.com': 'Walmart', 'oldnavy.gap.com': 'Old Navy', 'gap.com': 'Gap', 'nike.com': 'Nike',
      'campingworld.com': 'Camping World', 'homedepot.com': 'Home Depot', 'lowes.com': "Lowe's",
      'costco.com': 'Costco', 'kohls.com': "Kohl's", 'nordstrom.com': 'Nordstrom', 'macys.com': "Macy's",
      'a.co': 'Amazon', 'amzn.to': 'Amazon'
    };
    const known = Object.keys(KNOWN_STORES).find(d => host === d || host.endsWith('.' + d));
    if (known) return KNOWN_STORES[known];
    if (host.includes('amazon')) return 'Amazon';
    if (host.includes('ebay')) return 'eBay';
    const label = host.split('.')[0];
    return label.charAt(0).toUpperCase() + label.slice(1);
  } catch (e) {
    return null;
  }
}

function respond(statusCode, bodyObj) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj)
  };
}

exports._extractUrl = extractUrl;
exports._secureImageUrl = secureImageUrl;
