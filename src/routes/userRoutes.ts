import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { asyncHandler } from '../lib/asyncHandler.js';
import { appendAuditLog } from '../lib/auditLog.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requirePerm, type AuthedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

const VALID_ROLES = ['Admin', 'Exam Cell', 'Staff', 'Invigilator'] as const;
const VALID_STATUSES = ['Active', 'Inactive'] as const;

const createUserSchema = z.object({
  name: z.string().trim().min(1, 'Name, email, and role are required'),
  email: z.string().trim().min(1, 'Email is required').email('Invalid email format'),
  role: z.enum(VALID_ROLES, { message: 'Invalid role' }),
  status: z.enum(VALID_STATUSES).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').optional(),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1, 'Name and email are required'),
  email: z.string().trim().min(1, 'Email is required').email('Invalid email format'),
  role: z.enum(VALID_ROLES, { message: 'Invalid role' }).optional(),
  status: z.enum(VALID_STATUSES, { message: 'Invalid status' }).optional(),
});

const permissionSchema = z.object({
  role: z.string().trim().min(1, 'role is required'),
  module: z.string().trim().min(1, 'module is required'),
  key: z.enum(['view', 'create', 'edit', 'delete'], { message: 'Invalid permission key' }),
  value: z.boolean(),
});

export const userRouter = Router();

userRouter.post(
  '/users',
  requireAuth,
  requirePerm('users', 'create'),
  validateBody(createUserSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { name, email, role, status, password } = req.body as z.infer<typeof createUserSchema>;
    if (role === 'Admin' && req.auth!.role !== 'Admin') {
      res.status(403).json({ error: 'Only Admin can create Admin accounts' });
      return;
    }

    const cleanEmail = email.toLowerCase();
    const dup = await prisma.user.findUnique({ where: { email: cleanEmail } });
    if (dup) {
      res.status(409).json({ error: `User email "${email}" already exists` });
      return;
    }

    const generatedPassword = password ? null : crypto.randomBytes(9).toString('base64url');
    const passwordHash = await bcrypt.hash(password || generatedPassword!, 10);
    const created = await prisma.user.create({
      data: {
        name,
        email: cleanEmail,
        role,
        status: status ?? 'Active',
        mustChangePassword: Boolean(generatedPassword),
        passwordHash,
      },
      select: { id: true, name: true, email: true, role: true, status: true, mustChangePassword: true },
    });

    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: created.id,
      details: { role: created.role, email: created.email, mustChangePassword: created.mustChangePassword },
      ipAddress: req.ip,
    });

    res.status(201).json(generatedPassword ? { ...created, temporaryPassword: generatedPassword } : created);
  })
);

userRouter.put(
  '/users/:id',
  requireAuth,
  validateBody(updateUserSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const { name, email, role, status } = req.body as z.infer<typeof updateUserSchema>;

    const isSelf = req.auth!.userId === id;
    if (!isSelf) {
      const perm = await prisma.rolePermission.findUnique({
        where: { role_module: { role: req.auth!.role, module: 'users' } },
      });
      if (!perm?.canEdit) {
        res.status(403).json({ error: 'Permission denied: users.edit' });
        return;
      }
    }

    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    if (!isSelf && (target.role === 'Admin' || role === 'Admin') && req.auth!.role !== 'Admin') {
      res.status(403).json({ error: 'Only Admin can assign or modify Admin accounts' });
      return;
    }

    const cleanEmail = email.toLowerCase();
    const dup = await prisma.user.findFirst({
      where: { id: { not: id }, email: cleanEmail },
    });
    if (dup) {
      res.status(409).json({ error: `User email "${email}" already exists` });
      return;
    }

    const updated = await prisma.user.update({
      where: { id },
      data: isSelf
        ? { name, email: cleanEmail }
        : {
            name,
            email: cleanEmail,
            role: role ?? target.role,
            status: status ?? target.status,
          },
      select: { id: true, name: true, email: true, role: true, status: true },
    });

    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: isSelf ? 'USER_PROFILE_UPDATED' : 'USER_UPDATED',
      entityType: 'User',
      entityId: updated.id,
      details: isSelf ? { name: updated.name } : { role: updated.role, status: updated.status },
      ipAddress: req.ip,
    });

    res.json(updated);
  })
);

userRouter.patch(
  '/users/:id/toggle-status',
  requireAuth,
  requirePerm('users', 'edit'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    if (req.auth!.userId === id) {
      res.status(409).json({ error: 'Cannot deactivate your own active account' });
      return;
    }
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (user.role === 'Admin' && req.auth!.role !== 'Admin') {
      res.status(403).json({ error: 'Only Admin can change status of an Admin account' });
      return;
    }
    const nextStatus = user.status === 'Active' ? 'Inactive' : 'Active';
    const updated = await prisma.user.update({
      where: { id },
      data: {
        status: nextStatus,
        ...(nextStatus === 'Inactive' ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: { id: true, name: true, email: true, role: true, status: true },
    });

    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'USER_STATUS_TOGGLED',
      entityType: 'User',
      entityId: updated.id,
      details: { status: updated.status },
      ipAddress: req.ip,
    });

    res.json(updated);
  })
);

userRouter.delete(
  '/users/:id',
  requireAuth,
  requirePerm('users', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    if (req.auth!.userId === id) {
      res.status(409).json({ error: 'Cannot delete your own active account' });
      return;
    }
    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (target.role === 'Admin' && req.auth!.role !== 'Admin') {
      res.status(403).json({ error: 'Only Admin can delete Admin accounts' });
      return;
    }
    await prisma.user.delete({ where: { id } });

    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'USER_DELETED',
      entityType: 'User',
      entityId: id,
      details: { email: target.email, role: target.role },
      ipAddress: req.ip,
    });

    res.json({ deleted: true });
  })
);

userRouter.patch(
  '/permissions',
  requireAuth,
  requirePerm('users', 'edit'),
  validateBody(permissionSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { role, module, key, value } = req.body as z.infer<typeof permissionSchema>;
    if (role === 'Admin') {
      res.status(403).json({ error: 'Admin role permissions cannot be modified' });
      return;
    }
    if (module === 'users' && req.auth!.role !== 'Admin') {
      res.status(403).json({ error: 'Only Admin can modify users module permissions' });
      return;
    }

    const field =
      key === 'view' ? 'canView' : key === 'create' ? 'canCreate' : key === 'edit' ? 'canEdit' : 'canDelete';

    const updated = await prisma.rolePermission.upsert({
      where: { role_module: { role, module } },
      update: { [field]: value },
      create: { role, module, [field]: value },
    });

    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'PERMISSION_UPDATED',
      entityType: 'RolePermission',
      entityId: updated.id,
      details: { role, module, key, value },
      ipAddress: req.ip,
    });

    res.json(updated);
  })
);
