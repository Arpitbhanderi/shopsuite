import type { Request, Response, NextFunction } from 'express';
let queue = Promise.resolve();
export function serializeWrite(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET') return next();
  const previous = queue; let release!: () => void;
  queue = new Promise<void>((resolve) => { release = resolve; });
  previous.then(() => { res.once('finish', release); res.once('close', release); next(); });
}
