import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  type Firestore,
} from 'firebase/firestore';
import type { Auth } from 'firebase/auth';
import { smsTemplates, templateBodyProblem, type SmsTemplateId } from '../../../backend/src/smsTemplates';

export function normalizePhone(value: string) {
  const cleaned = String(value || '').replace(/[\s()-]/g, '');
  const phone = /^[6-9]\d{9}$/.test(cleaned) ? '+91' + cleaned : cleaned;
  if (!/^\+[1-9]\d{7,14}$/.test(phone))
    throw new Error('Enter a valid mobile number with country code, such as +91 9876543210.');
  return phone;
}
export async function smsRequest(
  db: Firestore,
  auth: Auth,
  staff: { id: string; name: string; role: string },
  method: string,
  path: string,
  body: any,
  requestId: string,
  apiKey: string,
) {
  const owner = staff.role === 'owner';
  if (!['owner', 'manager', 'cashier'].includes(staff.role)) throw new Error('Your staff role cannot send SMS.');
  const configRef = doc(db, '_sms_gateway', 'config');
  if (path === '/sms/templates' && method === 'GET') {
    const result = await getDocsFromServer(collection(db, '_sms_templates'));
    return result.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  }
  const templatePath = path.match(/^\/sms\/templates\/([a-zA-Z]+)$/);
  if (templatePath && ['PUT', 'DELETE'].includes(method)) {
    if (!owner) throw Object.assign(new Error('Only the owner can update shop defaults.'), { shopStatus: 403 });
    const id = templatePath[1] as SmsTemplateId;
    if (!smsTemplates.some((t) => t.id === id)) throw new Error('Unknown template.');
    const text = String(body.body || '').trim();
    if (method === 'PUT') {
      const problem = templateBodyProblem(id, text);
      if (problem) throw Object.assign(new Error(problem), { shopStatus: 400 });
    }
    const ref = doc(db, '_sms_templates', id);
    return runTransaction(db, async (tx) => {
      const current = await tx.get(ref),
        version = Number(current.data()?.version || 0);
      if (Number(body.expected_version) !== version)
        throw Object.assign(new Error('This template changed on another device. Reload it before saving.'), {
          shopStatus: 409,
        });
      const saved = {
        id,
        body: method === 'DELETE' ? null : text,
        version: version + 1,
        updated_by: staff.id,
        updated_at: serverTimestamp(),
      };
      tx.set(ref, saved);
      return { id, body: saved.body, version: saved.version };
    });
  }
  if (path === '/sms/gateway' && method === 'GET') return (await getDocFromServer(configRef)).data() || null;
  if (path === '/sms/gateway' && method === 'PUT') {
    if (!owner) throw new Error('Only the owner can configure the gateway.');
    if (body.enabled === false) {
      await runTransaction(db, async (tx) => {
        const saved = await tx.get(configRef);
        if (saved.exists()) tx.update(configRef, { enabled: false, updated_at: serverTimestamp() });
      });
      (window as any).ShopSuiteAndroid?.stopSmsGateway?.();
      return { ok: true };
    }
    const native = (window as any).ShopSuiteAndroid;
    if (!native?.enableSmsGateway || !native?.smsGatewayState)
      throw new Error('Install the latest ShopSuite APK on your sending phone, then connect from that phone.');
    const local = JSON.parse(native.smsGatewayState());
    const generation = crypto.randomUUID();
    await runTransaction(db, async (tx) => {
      tx.set(configRef, {
        device_id: local.device_id,
        generation,
        label: String(body.label || 'Shop Android phone').slice(0, 60),
        enabled: true,
        owner_id: staff.id,
        updated_at: serverTimestamp(),
        last_seen: null,
        health: 'Waiting for phone',
        daily_limit: 50,
      });
    });
    const user = auth.currentUser;
    if (!user) throw new Error('Please sign in again.');
    native.enableSmsGateway(
      JSON.stringify({
        id_token: await user.getIdToken(),
        refresh_token: user.refreshToken,
        api_key: apiKey,
        uid: user.uid,
        device_id: local.device_id,
        generation,
      }),
    );
    return { ok: true };
  }
  if (path === '/sms/messages' && method === 'GET') {
    const result = await getDocsFromServer(
      query(collection(db, '_sms_messages'), orderBy('created_at', 'desc'), limit(100)),
    );
    return result.docs.map((d) => ({ ...d.data(), id: d.id }));
  }
  if (path === '/sms/messages' && method === 'POST') {
    const phone = normalizePhone(body.phone),
      text = String(body.text || '').trim();
    if (!text || text.length > 480) throw new Error('Enter a message of 1–480 characters.');
    const gatewaySnapshot = await getDocFromServer(configRef);
    if (!gatewaySnapshot.data()?.enabled)
      throw Object.assign(
        new Error(
          'Connect and enable the Android SMS gateway first. On the SMS page, sign in as the owner on the sending Android phone and choose “Use this phone”.',
        ),
        { shopStatus: 400 },
      );
    const ref = doc(db, '_sms_messages', requestId);
    // Rules cap expiry at server time +24h. Leave room for desktop clock skew.
    const expiresAt = Timestamp.fromMillis(Date.now() + 23 * 60 * 60 * 1000);
    await runTransaction(db, async (tx) => {
      const [gateway, existing] = await Promise.all([tx.get(configRef), tx.get(ref)]);
      if (existing.exists()) return;
      if (!gateway.data()?.enabled)
        throw Object.assign(
          new Error('The Android SMS gateway was disabled while sending. Reconnect the sending phone and try again.'),
          { shopStatus: 400 },
        );
      tx.set(ref, {
        id: requestId,
        phone,
        text,
        customer_id: String(body.customer_id || ''),
        customer_name: String(body.customer_name || '').slice(0, 120),
        source: String(body.source || 'Manual').slice(0, 120),
        status: 'queued',
        created_by: staff.id,
        created_by_name: staff.name,
        created_at: serverTimestamp(),
        expires_at: expiresAt,
        device_id: '',
        generation: '',
        updated_at: serverTimestamp(),
        error: '',
      });
    });
    return { id: requestId, status: 'queued' };
  }
  const cancel = path.match(/^\/sms\/messages\/([a-f0-9-]+)\/cancel$/);
  if (cancel && method === 'POST') {
    const ref = doc(db, '_sms_messages', cancel[1]);
    await runTransaction(db, async (tx) => {
      const saved = await tx.get(ref);
      if (!saved.exists() || saved.data().status !== 'queued')
        throw new Error('Only a queued SMS can be cancelled. Refresh its status.');
      tx.update(ref, { status: 'cancelled', updated_at: serverTimestamp() });
    });
    return { ok: true };
  }
  throw new Error('SMS action is unavailable.');
}
