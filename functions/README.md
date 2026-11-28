# Findery Cloud Function: checkPrices

Runs every 12 hours on Google Cloud (project: findery-app, region us-central1).
Rechecks the price of every item that has a URL, records price history,
and sends a push notification when a price drops.

This code was recovered from the deployed function on 2026-11-28 and is now
kept here so GitHub holds the master copy. Netlify does not use this folder.

## Deploying a change (from a Mac with Node.js and the Firebase CLI)
1. Download this repo and open Terminal in its top folder.
2. firebase login        (one time per Mac)
3. firebase deploy --only functions --project findery-app

Don't edit or redeploy from the Google Cloud console; change the code here
first so GitHub and the live function stay the same.
