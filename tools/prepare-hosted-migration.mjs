// Run immediately before cutover, after closing every old PC copy of the app.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const folder = process.env.EMI_DATA_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'EMI Manager');
const store = JSON.parse(readFileSync(path.join(folder, 'emi-data.json'), 'utf8'));
const access = JSON.parse(readFileSync(path.join(folder, 'access.json'), 'utf8'));
if (!Object.values(access.staff).some(staff => staff.role === 'owner' && staff.active)) throw new Error('Owner account is missing');
const destination = path.join(folder, 'cloud-migration'); mkdirSync(destination, { recursive: true });
writeFileSync(path.join(destination, 'shop-migration.json'), JSON.stringify({ format: 'shopsuite-hosted-v1', exported_at: new Date().toISOString(), store, access: { staff: access.staff } }), { mode: 0o600 });
console.log('Private migration file prepared in the shop data folder. Upload as a server secret; never include it in the APK, EXE or source repository.');
