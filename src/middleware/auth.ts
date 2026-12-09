import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma.js';

export interface AuthPayload {
  userId: string;
  role: string;
}

export interface AuthedRequest extends Request {
  auth?: AuthPayload;
}

const JWT_SECRET = process.env.JWT_SECRET || 'ehms-super-secret-change-in-production';

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    const token = header.slice(7);
    const decoded = jwt.verify(token, JWT_SECRET) as AuthPayload;
    const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
    if (!user || user.status === 'Inactive') {
      res.status(401).json({ error: 'Account inactive or not found' });
      return;
    }
    req.auth = { userId: user.id, role: user.role };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requirePerm(module: string, action: 'view' | 'create' | 'edit' | 'delete') {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const perm = await prisma.rolePermission.findUnique({
      where: { role_module: { role: req.auth.role, module } },
    });
    const allowed =
      action === 'view'
        ? perm?.canView
        : action === 'create'
        ? perm?.canCreate
        : action === 'edit'
        ? perm?.canEdit
        : perm?.canDelete;

    if (!allowed) {
      res.status(403).json({ error: `Permission denied: ${module}.${action}` });
      return;
    }
    next();
  };
}
