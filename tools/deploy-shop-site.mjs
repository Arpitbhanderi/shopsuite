// Publishes the public shop website (frontend/public/shop) at the root of its own
// Firebase site, https://shopsuiteshop.web.app, for Razorpay's website check.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '.test-data', 'shop-site');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'public'), { recursive: true });
for (const file of fs.readdirSync(path.join(root, 'frontend/public/shop')))
  fs.copyFileSync(path.join(root, 'frontend/public/shop', file), path.join(out, 'public', file));
fs.copyFileSync(path.join(root, 'frontend/public/brand-icon.png'), path.join(out, 'public', 'brand-icon.png'));
fs.writeFileSync(
  path.join(out, 'firebase.json'),
  JSON.stringify(
    {
      hosting: {
        site: 'shopsuiteshop',
        public: 'public',
        cleanUrls: true,
        headers: [{ source: '**', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }] }],
      },
    },
    null,
    2,
  ),
);
const result = spawnSync('npx', ['firebase-tools', 'deploy', '--only', 'hosting', '--project', 'your-firebase-project', '--non-interactive'], {
  cwd: out,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);
