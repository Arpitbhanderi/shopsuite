// Bundles the Cloud Functions (with the shared business engine) into functions/lib.
import { build } from 'esbuild';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
await build({
  entryPoints: [path.join(root, 'functions/src/index.ts')],
  outfile: path.join(root, 'functions/lib/index.js'),
  bundle: true, platform: 'node', format: 'esm', target: 'node22',
  external: ['firebase-admin', 'firebase-admin/*', 'firebase-functions', 'firebase-functions/*'],
  logLevel: 'warning',
});
console.log('Cloud Functions bundled to functions/lib/index.js');
