import { Router } from 'express';
import { asyncHandler } from '../lib/asyncHandler.js';
import { listAuditLogs } from '../lib/auditLog.js';
import { requireAuth, requirePerm, type AuthedRequest } from '../middleware/auth.js';

export const auditRouter = Router();

// Append-only AuditLog: intentionally read-only endpoint (no PUT/PATCH/DELETE)
auditRouter.get(
  '/audit-logs',
  requireAuth,
  requirePerm('users', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.auth!.role !== 'Admin') {
      res.status(403).json({ error: 'Only Admin can view audit logs' });
      return;
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const action = typeof req.query.action === 'string' ? req.query.action.trim() : undefined;
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.trim() : undefined;

    const result = await listAuditLogs({ page, limit, action, entityType });
    res.json(result);
  })
);
