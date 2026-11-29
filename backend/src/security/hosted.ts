import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'fs';
import path from 'path';
import { getDataDir } from '../db/localdb.js';

export function hostedOrigin(): string {
  const url = new URL(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '');
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('PUBLIC_URL must be an HTTPS website origin');
  return url.origin;
}

// Hosted mode requires one server and a permanent disk, including staff sessions.
export function prepareHostedStorage() {
  if (process.env.HOSTED_MODE !== '1') return;
  hostedOrigin();
  if (!process.env.EMI_DATA_DIR || process.env.PERSISTENT_STORAGE !== '1') throw new Error('Hosted mode requires an explicitly configured permanent data disk');
  process.env.AUTH_REQUIRED = '1';
  process.env.HUB_MODE = '1';
  process.env.FIREBASE_BACKUP_PREFIX = 'hosted_';
  const folder = getDataDir(); mkdirSync(folder, { recursive: true });
  const database = path.join(folder, 'emi-data.json'), access = path.join(folder, 'access.json');
  if (existsSync(database) && existsSync(access)) return;
  if (existsSync(database) || existsSync(access)) throw new Error('Incomplete hosted migration: both data and staff access files are required');
  const source = process.env.INITIAL_SHOP_FILE;
  if (!source || !existsSync(source)) throw new Error('Upload the private shop migration file before starting the hosted service');
  const migration = JSON.parse(readFileSync(source, 'utf8'));
  if (migration.format !== 'shopsuite-hosted-v1' || !migration.store || !migration.access?.staff || !Object.values(migration.access.staff).some((staff: any) => staff.role === 'owner' && staff.active && /^[a-f0-9]{48}:[a-f0-9]{128}$/.test(staff.password_hash))) throw new Error('Invalid migration file or missing owner account');
  const write = (file: string, value: unknown) => { writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600 }); renameSync(file + '.tmp', file); };
  write(database, migration.store);
  write(access, { staff: migration.access.staff, sessions: {} });
}
