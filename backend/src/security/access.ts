import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from 'crypto';
import { promisify } from 'util';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, statSync } from 'fs';
import path from 'path';
import { getDataDir } from '../db/localdb.js';
import type { Request, Response, NextFunction } from 'express';
import { hostedOrigin } from './hosted.js';

const scrypt = promisify(scryptCallback);
export type Role = 'owner' | 'manager' | 'cashier' | 'technician';
export interface Staff { id: string; email: string; name: string; role: Role; active: boolean; password_hash: string; version: number }
export const authRequired = () => process.env.AUTH_REQUIRED === '1';
const SESSION_DAYS = 90;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export async function passwordHash(password: string) {
  if (password.length < 10 || password.length > 128) throw new Error('Use a password with 10 to 128 characters');
  const salt = randomBytes(24).toString('hex');
  const key = await scrypt(password, salt, 64) as Buffer;
  return salt + ':' + key.toString('hex');
}
async function passwordMatches(password: string, saved: string) {
  const [salt, expected] = saved.split(':');
  if (!salt || !expected || password.length > 128) return false;
  const derived = await scrypt(password, salt, 64) as Buffer;
  const key = Buffer.from(expected, 'hex');
  return derived.length === key.length && timingSafeEqual(derived, key);
}
type AccessStore = { staff: Record<string, Staff>; sessions: Record<string, any> };
// Kept in memory and re-read only when the file changes on disk (for example a
// provisioning script), instead of parsing it on every request.
let cached: { file: string; mtime: number; store: AccessStore } | null = null;
function readLocal(): AccessStore {
  const file = path.join(getDataDir(), 'access.json');
  if (!existsSync(file)) return { staff: {}, sessions: {} };
  const mtime = statSync(file).mtimeMs;
  if (!cached || cached.file !== file || cached.mtime !== mtime) cached = { file, mtime, store: JSON.parse(readFileSync(file, 'utf8')) };
  return structuredClone(cached.store);
}
function writeLocal(store: AccessStore) {
  mkdirSync(getDataDir(), { recursive: true });
  const file = path.join(getDataDir(), 'access.json');
  // Expired and signed-out sessions are dropped so the file does not grow forever.
  const now = Date.now();
  store.sessions = Object.fromEntries(Object.entries(store.sessions || {}).filter(([, session]) => Number(session?.expires) > now));
  writeFileSync(file + '.tmp', JSON.stringify(store)); renameSync(file + '.tmp', file);
  cached = { file, mtime: statSync(file).mtimeMs, store: structuredClone(store) };
}
async function read(kind: 'staff' | 'sessions', id: string): Promise<any> {
  return readLocal()[kind][id];
}
async function save(kind: 'staff' | 'sessions', id: string, data: any) {
  const store = readLocal(); (store[kind] as any)[id] = data; writeLocal(store);
}
export async function allStaff(): Promise<Staff[]> {
  return Object.values(readLocal().staff);
}
export const publicStaff = ({ password_hash, version, ...staff }: Staff) => staff;
export async function provisionOwner(email: string, password: string) {
  const id = hash(email.trim().toLowerCase());
  const existing = await read('staff', id);
  if (existing) { if (existing.role !== 'owner') throw new Error('This account already exists with another role'); return publicStaff(existing); }
  const staff: Staff = { id, email: email.trim().toLowerCase(), name: 'ShopSuite', role: 'owner', active: true, password_hash: await passwordHash(password), version: 1 };
  await save('staff', id, staff); return publicStaff(staff);
}
export async function addStaff(data: any) {
  const email = String(data.email || '').trim().toLowerCase();
  const name = String(data.name || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || name.length > 100 || !['manager','cashier','technician'].includes(data.role)) throw new Error('Enter name, email, and a valid staff role');
  const id = hash(email);
  if (await read('staff', id)) throw new Error('A staff account with that email already exists');
  const staff: Staff = { id, email, name, role: data.role, active: true, password_hash: await passwordHash(String(data.password || '')), version: 1 };
  await save('staff', id, staff); return publicStaff(staff);
}
export async function editStaff(id: string, data: any) {
  const staff: Staff = await read('staff', id);
  if (!staff || staff.role === 'owner') throw new Error('The primary owner cannot be disabled or changed here');
  if (data.role && !['manager','cashier','technician'].includes(data.role)) throw new Error('Invalid staff role');
  if (data.role) staff.role = data.role;
  if (typeof data.active === 'boolean') staff.active = data.active;
  if (data.password) staff.password_hash = await passwordHash(data.password);
  staff.version++; // Revoke every previous device session on access changes.
  await save('staff', id, staff); return publicStaff(staff);
}
function cookieOptions(req: Request) { return { httpOnly: true, secure: process.env.HOSTED_MODE === '1' || req.secure, sameSite: 'strict' as const, path: '/', maxAge: SESSION_DAYS * 86400_000 }; }
function requestOrigin(req: Request) { return process.env.HOSTED_MODE === '1' ? hostedOrigin() : `${req.protocol}://${req.get('Host')}`; }
const sessionToken = (req: Request) => (req.get('Cookie') || '').split(';').map(value => value.trim()).find(value => value.startsWith('zv_session='))?.slice('zv_session='.length);
const attempts = new Map<string, { count: number; until: number }>();
export async function login(req: Request, res: Response) {
  const address = req.ip || 'unknown';
  const key = address + ':' + hash(String(req.body.email || '').toLowerCase());
  const current = attempts.get(key);
  if (current && current.until > Date.now() && current.count >= 10) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const staff: Staff = await read('staff', hash(String(req.body.email || '').trim().toLowerCase()));
  if (!staff?.active || !await passwordMatches(String(req.body.password || ''), staff.password_hash)) {
    attempts.set(key, { count: current && current.until > Date.now() ? current.count + 1 : 1, until: Date.now() + 900_000 });
    // Cap memory used by random account attempts.
    if (attempts.size > 5000) attempts.delete(attempts.keys().next().value!);
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  }
  attempts.delete(key);
  const token = randomBytes(32).toString('hex');
  await save('sessions', hash(token), { staff_id: staff.id, version: staff.version, expires: Date.now() + SESSION_DAYS * 86400_000, created_at: new Date().toISOString(), device: String(req.get('User-Agent') || '').slice(0,200) });
  res.cookie('zv_session', token, cookieOptions(req));
  res.json(publicStaff(staff));
}
export async function logout(req: Request, res: Response) {
  const token = sessionToken(req);
  if (token) await save('sessions', hash(token), { expires: 0 });
  res.clearCookie('zv_session', { path: '/' }); res.json({ ok: true });
}
export function allowed(staff: { role: Role }, req: Request) {
  const route = req.path;
  if (route === '/sync/revision' || route === '/sync/status') return true;
  if (staff.role === 'owner') return true;
  if (route.startsWith('/access/')) return route === '/access/me' || route === '/access/logout';
  if (route.startsWith('/sync/') || route === '/devices' || route === '/audit' || route.startsWith('/seed') || route === '/shop/settings' && req.method !== 'GET') return false;
  if (req.method === 'DELETE') return false;
  if (staff.role === 'manager') return true;
  if (staff.role === 'technician') return route.startsWith('/shop/repairs') || req.method === 'GET' && (route.startsWith('/products') || route.startsWith('/customers') || route === '/shop/settings');
  // Cashiers can bill, take payments and maintain customers; they cannot change
  // stock, supplier balances, reports, business settings or account access.
  return route.startsWith('/customers') || route.startsWith('/visits') || route.startsWith('/invoices') && !route.endsWith('/return') || route.startsWith('/estimates') || route.startsWith('/payments') || req.method === 'GET' && (route.startsWith('/products') || route.startsWith('/emis') || route === '/shop/settings' || route.startsWith('/shop/next-number') || route === '/shop/credit-accounts' || route === '/shop/overview');
}
export async function protect(req: Request, res: Response, next: NextFunction) {
  if (authRequired() && !['GET','HEAD','OPTIONS'].includes(req.method)) {
    const origin = req.get('Origin');
    if (origin && origin !== requestOrigin(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
  }
  if (!authRequired() || req.path === '/health' || req.path === '/access/config' || req.path === '/access/login') return next();
  const token = sessionToken(req);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return res.status(401).json({ error: 'Please sign in.' });
  try {
    const session = await read('sessions', hash(token));
    const staff: Staff | null = session?.staff_id ? await read('staff', session.staff_id) : null;
    if (!session || session.expires < Date.now() || !staff?.active || session.version !== staff.version) return res.status(401).json({ error: 'Your access has expired or was revoked. Please sign in.' });
    (req as any).staff = publicStaff(staff);
    if (!allowed(staff, req)) return res.status(403).json({ error: 'Your staff role does not have access to this action.' });
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
      const origin = req.get('Origin');
      if (origin && origin !== requestOrigin(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    }
    if (session.expires - Date.now() < 30 * 86400_000) {
      session.expires = Date.now() + SESSION_DAYS * 86400_000;
      await save('sessions', hash(token), session); res.cookie('zv_session', token, cookieOptions(req));
    }
    next();
  } catch { res.status(503).json({ error: 'Sign-in service is unavailable. Your saved session has been kept; try again when connected.' }); }
}
