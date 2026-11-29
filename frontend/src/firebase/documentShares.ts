import {
  collection,
  doc,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
export async function documentShareRequest(
  db: Firestore,
  staff: { id: string; role: string },
  method: string,
  path: string,
  body: any,
) {
  if (!['owner', 'manager', 'cashier'].includes(staff.role)) throw new Error('Your role cannot share documents.');
  const root = collection(db, '_document_shares');
  if (method === 'POST' && path === '/document-shares') {
    const data = String(body.pdf || '');
    if (!data.startsWith('JVBERi0') || !/^[A-Za-z0-9+/]+=*$/.test(data) || data.length > 1600000)
      throw new Error('The PDF is too large to share. Save it as a PDF and share the file directly.');
    const bytes = crypto.getRandomValues(new Uint8Array(32)),
      id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const chunks = data.match(/.{1,200000}/g)!;
    const ref = doc(root, id),
      batch = writeBatch(db),
      expires = Timestamp.fromMillis(Date.now() + 7 * 86400000 - 60000);
    batch.set(ref, {
      id,
      created_by: staff.id,
      created_at: serverTimestamp(),
      expires_at: expires,
      revoked: false,
      title: String(body.title || 'ShopSuite document').slice(0, 120),
      file_name: String(body.file_name || 'document.pdf')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 120),
      kind: String(body.kind || ''),
      record_id: String(body.record_id || ''),
      chunk_count: chunks.length,
    });
    chunks.forEach((data, index) => batch.set(doc(ref, 'chunks', String(index)), { data, index }));
    await batch.commit();
    return { id, url: location.origin + '/document.html#' + id, expires_at: expires.toDate().toISOString() };
  }
  const revoke = path.match(/^\/document-shares\/([a-f0-9]{64})\/revoke$/);
  if (method === 'POST' && revoke) {
    const batch = writeBatch(db);
    batch.update(doc(root, revoke[1]), { revoked: true });
    await batch.commit();
    return { ok: true };
  }
  if (method === 'GET' && path === '/document-shares') {
    const result = await getDocsFromServer(query(root, where('created_by', '==', staff.id), limit(100)));
    return result.docs.map((d) => ({ ...d.data(), id: d.id }));
  }
  throw new Error('Document sharing action is unavailable.');
}
