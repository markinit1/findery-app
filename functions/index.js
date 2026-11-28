const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');
const cheerio = require('cheerio');

admin.initializeApp();
const db = admin.firestore();

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Same parsing strategy as the Netlify "paste a link" function: structured
// data first (JSON-LD, Open Graph, microdata), then plain page-content
// fallbacks for sites that don't tag anything cleanly.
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
    if (!pageResponse.ok) return null;
    html = await pageResponse.text();
  } catch (err) {
    return null;
  }

  try {
    const $ = cheerio.load(html);
    const result = { name: null, price: null, imageUrl: null };

    // 1. JSON-LD Product schema
    $('script[type="application/ld+json"]').each((_, el) => {
      if (result.name && result.price && result.imageUrl) return;
      let parsed;
      try {
        parsed = JSON.parse($(el).contents().text());
      } catch (e) {
        return;
      }
      const candidates = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of candidates) {
        const nodes = item['@graph'] ? item['@graph'] : [item];
        for (const node of nodes) {
          const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
          if (!types.includes('Product')) continue;
          if (!result.name && typeof node.name === 'string') result.name = node.name;
          if (!result.imageUrl && node.image) {
            if (typeof node.image === 'string') result.imageUrl = node.image;
            else if (Array.isArray(node.image) && node.image.length) {
              result.imageUrl = typeof node.image[0] === 'string' ? node.image[0] : node.image[0].url;
            } else if (node.image.url) result.imageUrl = node.image.url;
          }
          if (!result.price && node.offers) {
            // If several offers are listed, use the lowest — that's the
            // sale price when a regular price is listed alongside it.
            const offers = Array.isArray(node.offers) ? node.offers : [node.offers];
            const candidates = offers
              .map(o => parseFloat(o && (o.price || o.lowPrice)))
              .filter(n => !isNaN(n));
            if (candidates.length) result.price = Math.min(...candidates);
          }
        }
      }
    });

    // 2. Open Graph / meta fallbacks
    if (!result.price) {
      result.price =
        $('meta[property="product:price:amount"]').attr('content') ||
        $('meta[property="og:price:amount"]').attr('content') ||
        null;
    }

    // 3. Microdata fallback (eBay and older platforms)
    if (!result.price) {
      const priceEl = $('[itemprop="price"]').first();
      if (priceEl.length) result.price = priceEl.attr('content') || priceEl.text();
    }

    // 4. Plain page-content fallback
    if (!result.price) {
      const $content = cheerio.load(html);
      $content('script, style, nav, header, footer, noscript').remove();
    // Also drop crossed-out / "was" / compare-at prices, so a page showing
    // "$150.00 $90.00" reads as $90.00 and not the old price.
    $content('s, del, strike, [class*="compare"], [class*="was-"], [class*="old-price"], [class*="regular-price"], [class*="line-through"]').remove();
      const fullBodyText = $content('body').text();

      // Scope to content starting at the product heading, so site-wide
      // header/nav promo banners never get mistaken for the real price.
      const h1Text = $content('h1').first().text().trim();
      let scanText = fullBodyText;
      if (h1Text) {
        const idx = fullBodyText.indexOf(h1Text);
        if (idx !== -1) scanText = fullBodyText.slice(idx);
      }

      const usMatch = scanText.match(/US\s?\$\s?[\d,]+\.\d{2}/);
      const allMatches = scanText.match(/\$\s?\d{1,5}(?:,\d{3})*(?:\.\d{2})?/g);
      if (usMatch) {
        result.price = usMatch[0];
      } else if (allMatches && allMatches.length) {
        // First match after the heading — proximity to the title is the
        // strongest relevance signal, not raw frequency.
        result.price = allMatches[0];
      }
    }

    if (result.price) {
      const match = String(result.price).match(/[\d,.]+/);
      result.price = match ? parseFloat(match[0].replace(/,/g, '')) : null;
    }

    return result;
  } catch (err) {
    return null;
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
    const itemsWithUrl = snapshot.docs.filter(doc => {
      const url = doc.data().url;
      return typeof url === 'string' && url.trim().length > 0;
    });

    console.log(`Checking prices for ${itemsWithUrl.length} item(s).`);

    for (const doc of itemsWithUrl) {
      const data = doc.data();
      try {
        const parsed = await fetchProductData(data.url);
        const now = admin.firestore.FieldValue.serverTimestamp();

        if (parsed && parsed.price !== null && parsed.price !== undefined) {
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
              priceCheckedAt: now
            });

            // Only notify on genuine drops — not increases, and not the
            // first-ever price recorded for an item (currentPrice null).
            if (typeof currentPrice === 'number' && newPrice < currentPrice) {
              await sendPriceDropNotification(doc, data, currentPrice, newPrice);
            }
          } else {
            await doc.ref.update({ priceCheckedAt: now });
          }
        } else {
          // Couldn't get a price this run (site blocked us, page changed, etc.)
          // — still record that we tried, so "last checked" stays honest.
          await doc.ref.update({ priceCheckedAt: now });
        }
      } catch (err) {
        console.error(`Error checking item ${doc.id}:`, err.message);
      }

      // Be polite between requests — avoid hammering any one site.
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
