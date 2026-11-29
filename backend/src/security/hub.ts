import https from 'https';
import os from 'os';
import path from 'path';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'fs';
import { X509Certificate } from 'crypto';
import { generate } from 'selfsigned';
import QRCode from 'qrcode';
import { getDataDir } from '../db/localdb.js';
import type { Express } from 'express';
import { hostedOrigin } from './hosted.js';
let fingerprint = '';
let port = 8787;
export async function hubCertificate() {
  const folder = path.join(getDataDir(), 'network'); mkdirSync(folder, { recursive: true });
  const keyFile = path.join(folder, 'server-key.pem'), certFile = path.join(folder, 'server-cert.pem');
  if (!existsSync(keyFile) || !existsSync(certFile)) {
    const generated = await generate([{ name: 'commonName', value: 'ShopSuite Shop' }], { keySize: 2048, algorithm: 'sha256', notAfterDate: new Date(Date.now() + 3650 * 86400_000) });
    writeFileSync(keyFile, generated.private); writeFileSync(certFile, generated.cert);
  }
  const cert = readFileSync(certFile, 'utf8');
  fingerprint = new X509Certificate(cert).fingerprint256.replace(/:/g, '').toLowerCase();
  return { key: readFileSync(keyFile, 'utf8'), cert, fingerprint };
}
export async function startHub(app: Express, requestedPort = Number(process.env.HUB_PORT || 8787)) {
  const certificate = await hubCertificate();
  const server = https.createServer(certificate, app);
  await new Promise<void>((resolve,reject) => { server.once('error', reject); server.listen(requestedPort, '0.0.0.0', () => resolve()); });
  port = (server.address() as any).port;
  return { server, url: `https://localhost:${port}`, fingerprint };
}
export async function pairingInfo() {
  if (process.env.HOSTED_MODE === '1') {
    const url = hostedOrigin();
    const code = Buffer.from(JSON.stringify({ url, mode: 'hosted', fingerprint: '' })).toString('base64url');
    const link = `shopsuite://pair?code=${code}`;
    return { mode: 'hosted', fingerprint: '', port: 443, addresses: [{ url, code, link, qr: await QRCode.toDataURL(link, { width: 320, margin: 2 }) }] };
  }
  const addresses = Object.values(os.networkInterfaces()).flat().filter((item): item is os.NetworkInterfaceInfo => !!item && item.family === 'IPv4' && !item.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address)).map(item => item.address);
  return { port, addresses: await Promise.all([...new Set(addresses)].map(async address => {
    const url = `https://${address}:${port}`;
    const code = Buffer.from(JSON.stringify({ url, fingerprint })).toString('base64url');
    const link = `shopsuite://pair?code=${code}`;
    return { url, code, link, qr: await QRCode.toDataURL(link, { width: 320, margin: 2 }) };
  })), fingerprint, mode: 'shop-computer' };
}
