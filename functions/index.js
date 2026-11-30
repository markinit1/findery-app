const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');

admin.initializeApp();
const db = admin.firestore();

const { readProduct } = require('./priceParser');

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Returns { price, status } where status is:
//   'ok'       a price was read
//   'blocked'  the store refused us (e.g. Amazon's robot check, or an error page)
//   'no_price' the page loaded but had no readable price
// The price reading itself is in priceParser.js, shared with the app's
// paste-a-link parser so the two always agree.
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

        if (parsed.status === 'ok') {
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
