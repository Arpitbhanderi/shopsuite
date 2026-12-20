// Cloud Functions for Razorpay AutoPay (region Mumbai).
//  - razorpay: called by the signed-in web app; checks the staff role.
//  - razorpayWebhook: receives Razorpay events; checks Razorpay's signature.
// Keys live in Secret Manager: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET.
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onCall, onRequest, HttpsError, type FunctionsErrorCode } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { logger } from 'firebase-functions';
import { runShop, ShopError, type Actor } from './shop.js';
import { razorpayClient, RazorpayError } from './razorpayApi.js';
import { verifySignature, handleEvent } from './razorpayCore.js';
import { runAction, ActionError } from './actions.js';

initializeApp();
const db = getFirestore();
db.settings({ ignoreUndefinedProperties: true });
const KEY_ID = defineSecret('RAZORPAY_KEY_ID');
const KEY_SECRET = defineSecret('RAZORPAY_KEY_SECRET');
const WEBHOOK_SECRET = defineSecret('RAZORPAY_WEBHOOK_SECRET');
const REGION = 'asia-south1';
const RAZORPAY_ACTOR: Actor = { id: 'razorpay', name: 'Razorpay', role: 'owner' };

const CODES: Record<number, FunctionsErrorCode> = { 400: 'invalid-argument', 403: 'permission-denied', 404: 'not-found', 409: 'failed-precondition', 412: 'failed-precondition', 503: 'unavailable' };
function client() {
  try { return razorpayClient(KEY_ID.value().trim(), KEY_SECRET.value().trim()); } catch { return null; }
}

export const razorpay = onCall({ region: REGION, secrets: [KEY_ID, KEY_SECRET], timeoutSeconds: 120, maxInstances: 2 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const profile = (await db.doc(`_spark_staff/${uid}`).get()).data();
  if (!profile?.active) throw new HttpsError('permission-denied', 'Your staff account is disabled or has not been approved.');
  const actor: Actor = { id: uid, name: String(profile.name || 'Staff'), role: String(profile.role) };
  const { action, ...data } = (request.data || {}) as any;
  try {
    return await runAction({ actor, razorpay: client(), run: (name, work) => runShop(db, actor, name, work) }, String(action || ''), data);
  } catch (error: any) {
    const status = error instanceof ActionError || error instanceof ShopError || error instanceof RazorpayError ? error.status : error.status || 500;
    if (status >= 500) logger.error('Razorpay action failed', { action, error: error.message });
    throw new HttpsError(CODES[status] || (status < 500 ? 'failed-precondition' : 'internal'), error.message || 'AutoPay action failed');
  }
});

export const razorpayWebhook = onRequest({ region: REGION, secrets: [WEBHOOK_SECRET], timeoutSeconds: 60, maxInstances: 2 }, async (req, res) => {
  if (req.method !== 'POST') { res.status(405).send('POST only'); return; }
  if (!verifySignature(req.rawBody, String(req.get('x-razorpay-signature') || ''), WEBHOOK_SECRET.value().trim())) {
    logger.warn('Rejected Razorpay webhook with a bad signature');
    res.status(401).send('Bad signature');
    return;
  }
  const event = req.body;
  // Razorpay may deliver an event more than once; the event ID makes it safe to repeat.
  const eventId = String(req.get('x-razorpay-event-id') || '');
  const seen = eventId ? db.doc(`_razorpay_events/${eventId}`) : null;
  if (seen && (await seen.get()).exists) { res.json({ ok: true, duplicate: true }); return; }
  try {
    const result = await runShop(db, RAZORPAY_ACTOR, `POST /razorpay/webhook/${event?.event || 'event'}`, (shop) => handleEvent(shop, event));
    if (seen) await seen.set({ event: event?.event || '', at: new Date().toISOString(), result: JSON.parse(JSON.stringify(result)) });
    logger.info('Razorpay webhook', { event: event?.event, result });
    res.json({ ok: true });
  } catch (error: any) {
    logger.error('Razorpay webhook failed', { event: event?.event, error: error.message });
    res.status(500).send('Could not record the event; Razorpay will retry.');
  }
});
