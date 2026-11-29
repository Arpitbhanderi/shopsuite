import { serializeWrite } from './middleware/writeQueue.js';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import path from 'path';
import { existsSync, readFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import customersRouter from './routes/customers.js';
import emisRouter from './routes/emis.js';
import paymentsRouter from './routes/payments.js';
import reportsRouter from './routes/reports.js';
import seedRouter from './routes/seed.js';
import syncRouter from './routes/sync.js';
import shopRouter from './routes/shop.js';
import documentsRouter from './routes/documents.js';
import businessRouter from './routes/business.js';
import suppliersRouter from './routes/suppliers.js';
import accessRouter from './routes/access.js';
import { protect } from './security/access.js';
import { hubRequest } from './db/hubStore.js';
import { getStoreRevision, readAudit } from './db/localdb.js';
import { pairingInfo } from './security/hub.js';

const app = express();
if (process.env.HOSTED_MODE === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req,res,next)=>{
  res.locals.documentNonce = randomBytes(18).toString('base64');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','SAMEORIGIN');
  res.setHeader('Referrer-Policy','no-referrer');
  if(req.path.startsWith('/api/'))res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self'${req.path.endsWith('/print')?" 'unsafe-inline'":` 'nonce-${res.locals.documentNonce}'`}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://generativelanguage.googleapis.com; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`);
  next();
});

// Middleware
app.use(express.json({ limit: '512kb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cors({
  origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  credentials: true,
}));

// Request logging
app.use((req: Request, _res: Response, next: NextFunction) => {
  console.log(`${req.method} ${req.path}`);
  next();
});

// Authentication covers every business route, including printed documents.
app.use('/api', protect);
app.use('/api', serializeWrite);
app.use('/api/access', accessRouter);
app.get('/api/devices', async (_req,res) => { res.json(await pairingInfo()); });
app.get('/api/audit', (req,res) => { res.json(readAudit(Math.min(2000, Math.max(1, Number(req.query.limit) || 500)))); });
app.get('/api/sync/revision', (_req,res) => { res.json({ revision: getStoreRevision(), updated_at: new Date().toISOString() }); });
const business = express.Router();
business.use('/customers', customersRouter);
business.use('/emis', emisRouter);
business.use('/payments', paymentsRouter);
business.use('/reports', reportsRouter);
// Sample data must never be mixed into a real shop by accident.
if (process.env.ENABLE_SEED === '1') business.use('/seed', seedRouter);
business.use('/sync', syncRouter);
business.use('/', documentsRouter);
business.use('/shop', shopRouter);
business.use('/business', businessRouter);
business.use('/suppliers', suppliersRouter);
app.use('/api', (req,res,next) => hubRequest(req,res,() => business(req,res,next)));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', mode: process.env.HOSTED_MODE === '1' ? 'hosted' : 'shop-computer', timestamp: new Date().toISOString() });
});

// Serve the built frontend (desktop mode) when it exists
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDist = process.env.FRONTEND_DIST ||
  path.join(__dirname, '../../frontend/dist');

if (existsSync(path.join(frontendDist, 'index.html'))) {
  const sendFrontend = (_req: Request, res: Response) => {
    res.type('html').send(readFileSync(path.join(frontendDist, 'index.html'), 'utf8').replace('<head>', `<head><meta name="document-nonce" content="${res.locals.documentNonce}">`));
  };
  app.get('/index.html', sendFrontend);
  app.use(express.static(frontendDist, { index: false }));
  app.get(/^(?!\/api).*/, sendFrontend);
}

// 404 handler
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' });
});

// Error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

export default app;
