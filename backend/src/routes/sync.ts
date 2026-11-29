import { Router, Request, Response } from 'express';
import { getBackupStatus, pushNow } from '../db/cloudBackup.js';
import { createSnapshot, listSnapshots, previewSnapshot, readSnapshot } from '../db/backupHistory.js';
import { getStoreSnapshot } from '../db/localdb.js';

const router = Router();
router.get('/history', (_req,res) => res.json(listSnapshots()));
router.post('/snapshot', (_req,res) => res.status(201).json(createSnapshot()));
router.get('/history/:id/preview', (req,res) => {const result=previewSnapshot(req.params.id);if(!result)return res.status(404).json({error:'Snapshot not found'});res.json(result);});
router.get('/history/:id/download', (req,res) => {const record=readSnapshot(req.params.id);if(!record)return res.status(404).json({error:'Snapshot not found'});res.attachment(`shopsuite-backup-${record.created_at.slice(0,10)}.json`).json(record.store);});

// Complete current records for an off-site copy (owner only, like all /sync routes).
router.get('/export', (_req,res) => {
  const { _requests, ...store } = getStoreSnapshot() as any;
  res.attachment(`shopsuite-backup-${new Date().toISOString().slice(0,10)}.json`).json(store);
});

// Current cloud backup status (shown in the sidebar)
router.get('/status', (_req: Request, res: Response) => {
  res.json(getBackupStatus());
});

// Manual "back up now"
router.post('/now', async (_req: Request, res: Response) => {
  res.json(await pushNow());
});

export default router;
