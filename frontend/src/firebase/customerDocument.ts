import { initializeApp } from 'firebase/app';
import { doc, getDocFromServer, getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import config from './config.json';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
const db = getFirestore(initializeApp(config, 'shopsuite-customer-document'));
if (import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATORS === '1' && location.hostname === 'localhost')
  connectFirestoreEmulator(db, 'localhost', 8089);
let sequence = 0,
  blobUrl = '';
let closePdf: (() => void) | undefined;
async function load() {
  const request = ++sequence;
  closePdf?.();
  closePdf = undefined;
  if (blobUrl) {
    URL.revokeObjectURL(blobUrl);
    blobUrl = '';
  }
  const container = document.getElementById('preview')!;
  container.replaceChildren();
  container.hidden = true;
  const download = document.getElementById('download') as HTMLAnchorElement;
  download.hidden = true;
  document.getElementById('status')!.textContent = 'Loading your document...';
  const id = location.hash.slice(1);
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid document link.');
  const ref = doc(db, '_document_shares', id),
    metadata = (await getDocFromServer(ref)).data();
  if (!metadata || metadata.revoked || metadata.expires_at.toMillis() < Date.now())
    throw new Error('This document link has expired or was disabled. Please contact ShopSuite.');
  const count = Number(metadata.chunk_count);
  if (!Number.isInteger(count) || count < 1 || count > 8) throw new Error('Document unavailable.');
  const chunks = await Promise.all(
    Array.from({ length: count }, (_, i) => getDocFromServer(doc(ref, 'chunks', String(i)))),
  );
  if (request !== sequence) return;
  const encoded = chunks.map((chunk) => chunk.data()?.data || '').join('');
  if (!encoded.startsWith('JVBERi0')) throw new Error('Document unavailable.');
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  blobUrl = url;
  document.getElementById('title')!.textContent = metadata.title;
  download.href = url;
  download.download = metadata.file_name;
  download.hidden = false;
  document.getElementById('status')!.textContent = 'PDF ready to download. Preparing preview...';
  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const task = pdfjs.getDocument({ data: bytes.slice() });
    closePdf = () => {
      void task.destroy();
    };
    const pdf = await task.promise;
    if (request !== sequence) {
      await task.destroy();
      return;
    }
    container.hidden = false;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      if (request !== sequence) return;
      const canvas = document.createElement('canvas'),
        base = page.getViewport({ scale: 1 });
      const width = Math.min(container.clientWidth || window.innerWidth - 32, 950);
      const viewport = page.getViewport({ scale: (width / base.width) * Math.min(devicePixelRatio || 1, 2) });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute('aria-label', `Page ${pageNumber} of ${pdf.numPages}`);
      container.append(canvas);
      await page.render({ canvas, viewport }).promise;
      canvas.dataset.ready = 'true';
    }
    document.getElementById('status')!.textContent =
      `${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'} - download the PDF to keep a copy. This link expires after seven days.`;
  } catch (error) {
    if (request === sequence)
      document.getElementById('status')!.textContent =
        'PDF ready to download. Preview could not load; tap Download PDF or refresh to try again.';
  }
}
function navigate() {
  const hash = location.hash;
  void load().catch(() => {
    if (location.hash === hash)
      document.getElementById('status')!.textContent =
        'This document is unavailable, expired, or disabled. Please contact ShopSuite, or check your connection and try again.';
  });
}
window.addEventListener('hashchange', navigate);
navigate();
