// Size and color of the exact variant a product link points to (Drop 16), so
// "Fetch" can fill them in. Only used when adding an item (parse-url); the
// price checker doesn't need it.
//
// readVariantDetails(html, pageUrl) -> { size: string|null, color: string|null }
//
// Sources, in order:
//  1. Structured data (JSON-LD): the Product / hasVariant entry for this link
//     (?variant=ID, or the variant whose URL matches the page), its color/size.
//  2. Shopify product data in the page: the variant's option1-3 values, named
//     by the product's option names ("Size", "Color", ...).

const SIZE_NAME = /size|waist|inseam|length|fit|shoe|width|chest|neck|sleeve/i;
const COLOR_NAME = /colou?r|pattern|camo|finish|shade|print/i;

function clean(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') v = v.name || v.value || v['@value'] || '';
  const s = String(v).replace(/\s+/g, ' ').trim();
  if (!s || s.length > 40 || /^default( title)?$/i.test(s)) return null;
  return s;
}

function jsonLdNodes(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    const t = [].concat(n['@type'] || []).join(',');
    if (/Product/i.test(t)) out.push(n);
    if (n['@graph']) walk(n['@graph']);
  };
  while ((m = re.exec(html))) {
    try { walk(JSON.parse(m[1].trim())); } catch (e) { /* skip bad block */ }
  }
  return out;
}

function pathOf(u, base) {
  try { return new URL(u, base).pathname.replace(/\/$/, '').toLowerCase(); } catch (e) { return ''; }
}

function fromJsonLd(html, pageUrl) {
  let url;
  try { url = new URL(pageUrl); } catch (e) { return null; }
  const variantId = url.searchParams.get('variant');
  const path = pathOf(pageUrl);
  const nodes = jsonLdNodes(html);
  const candidates = [];
  nodes.forEach(n => {
    if (Array.isArray(n.hasVariant)) n.hasVariant.forEach(v => v && candidates.push(v));
    candidates.push(n);
  });
  const offerUrl = (v) => {
    const o = Array.isArray(v.offers) ? v.offers[0] : v.offers;
    return String(v.url || (o && o.url) || '');
  };
  let pick = null;
  if (variantId) pick = candidates.find(v => offerUrl(v).includes(variantId) || String(v.sku || '') === variantId || String(v.productID || '') === variantId);
  if (!pick) pick = candidates.find(v => offerUrl(v) && pathOf(offerUrl(v), pageUrl) === path && (v.color || v.size));
  if (!pick) {
    const last = path.split('/').pop();
    pick = candidates.find(v => v.color && String(clean(v.color) || '').toLowerCase().replace(/\s+/g, '-') === last);
  }
  if (!pick) {
    const singles = nodes.filter(n => !Array.isArray(n.hasVariant));
    if (singles.length === 1 && (singles[0].color || singles[0].size)) pick = singles[0];
  }
  if (!pick) return null;
  return { size: clean(pick.size), color: clean(pick.color) };
}

function fromShopify(html, pageUrl) {
  let variantId = null;
  try { variantId = new URL(pageUrl).searchParams.get('variant'); } catch (e) { return null; }
  if (!variantId) return null;
  // Option names: ["Size","Color"] or [{"name":"Size",...},{"name":"Color",...}].
  let names = null;
  const simple = html.match(/"options"\s*:\s*\[\s*("(?:[^"\\]|\\.){1,40}"(?:\s*,\s*"(?:[^"\\]|\\.){1,40}"){0,2})\s*\]/);
  if (simple) {
    try { names = JSON.parse(`[${simple[1]}]`); } catch (e) { names = null; }
  }
  if (!names) {
    const objs = html.match(/"options"\s*:\s*\[\s*\{[\s\S]{0,1500}?\}\s*\]/);
    if (objs) names = Array.from(objs[0].matchAll(/"name"\s*:\s*"((?:[^"\\]|\\.){1,40})"/g)).map(x => x[1]);
  }
  if (!names || !names.length) return null;
  // The variant's own record: "id":ID ... "option1":"..","option2":"..".
  const at = html.search(new RegExp(`"id"\\s*:\\s*"?${variantId}"?\\s*,`));
  if (at < 0) return null;
  const chunk = html.slice(at, at + 1500);
  const opt = (i) => { const m = chunk.match(new RegExp(`"option${i}"\\s*:\\s*"((?:[^"\\\\]|\\\\.){0,60})"`)); return m ? m[1] : null; };
  const out = { size: null, color: null };
  names.forEach((name, i) => {
    const value = clean(opt(i + 1));
    if (!value) return;
    if (!out.size && SIZE_NAME.test(name)) out.size = value;
    else if (!out.color && COLOR_NAME.test(name)) out.color = value;
  });
  return (out.size || out.color) ? out : null;
}

function readVariantDetails(html, pageUrl) {
  const a = fromJsonLd(html, pageUrl) || {};
  let size = a.size || null;
  let color = a.color || null;
  if (!size || !color) {
    const b = fromShopify(html, pageUrl) || {};
    size = size || b.size || null;
    color = color || b.color || null;
  }
  return { size, color };
}

module.exports = { readVariantDetails };
