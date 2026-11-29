import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import { collection, doc, getFirestore, limit, onSnapshot, query, where } from 'firebase/firestore';
import config from './config.json';

// This page runs in the Android foreground service, independently of whichever
// shop screen is open. It shares the app's persisted owner login, and only
// signals new work. Native code still validates and exclusively claims each SMS.
const app = initializeApp(config, 'shopsuite-free');
const auth = getAuth(app),
  db = getFirestore(app);
const bridge = (window as any).ShopSuiteSmsLive;
let stops: (() => void)[] = [];
const signal = (kind: string) => bridge?.changed?.(kind);
onAuthStateChanged(auth, (user) => {
  stops.forEach((stop) => stop());
  stops = [];
  if (!user) {
    signal('signed-out');
    return;
  }
  const pending = query(collection(db, '_sms_messages'), where('status', '==', 'queued'), limit(1));
  stops.push(
    onSnapshot(
      pending,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
        signal(snapshot.empty ? 'connected' : 'queue');
      },
      () => signal('error'),
    ),
  );
  stops.push(
    onSnapshot(
      doc(db, '_sms_gateway', 'config'),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot.metadata.fromCache) signal('config');
      },
      () => signal('error'),
    ),
  );
});
