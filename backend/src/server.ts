import { importItemsCsv } from './routes/documents.js';
import dotenv from 'dotenv';
import { prepareHostedStorage } from './security/hosted.js';
import { initializeDb, getDataDir } from './db/localdb.js';
import { initCloudBackup, restoreFromCloudIfEmpty } from './db/cloudBackup.js';

dotenv.config();
prepareHostedStorage();
const { default: app } = await import('./app.js');

const PORT = Number(process.env.PORT || 5000);

async function start() {
  initializeDb();
  initCloudBackup();
  if (process.env.HOSTED_MODE !== '1') {
    await restoreFromCloudIfEmpty();
    await importItemsCsv().catch((error) => console.error('Catalogue import:', error));
  }

  // Without sign-in the API is only reachable from this computer. Other devices
  // need AUTH_REQUIRED=1 (hosted and desktop hub modes always set it).
  const host = process.env.HOST || (process.env.AUTH_REQUIRED === '1' ? '0.0.0.0' : '127.0.0.1');
  const server = app.listen(PORT, host, () => {
    const port = (server.address() as any).port;
    console.log(`ShopSuite ready!\nServer running on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}\nData folder: ${getDataDir()}`);
    if (host !== '127.0.0.1' && process.env.AUTH_REQUIRED !== '1') console.warn('WARNING: the API is reachable from the network without sign-in. Set AUTH_REQUIRED=1.');
  });
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}

start();
