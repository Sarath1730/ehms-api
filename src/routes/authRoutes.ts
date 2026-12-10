import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../lib/asyncHandler.js';
import { appendAuditLog } from '../lib/auditLog.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, signToken, type AuthedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

const loginSchema = z.object({
  email: z.string().trim().min(1, 'Email and password are required').email('Invalid email format'),
  password: z.string().min(1, 'Email and password are required'),
});

const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name, email, and password (min 8 chars) are required'),
  email: z.string().trim().min(1, 'Email is required').email('Invalid email format'),
  password: z.string().min(8, 'Name, email, and password (min 8 chars) are required'),
  role: z.string().trim().optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password and new password (min 8 chars) required'),
  newPassword: z.string().min(8, 'Current password and new password (min 8 chars) required'),
});

authRouter.post(
  '/login',
  authLimiter,
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as z.infer<typeof loginSchema>;

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });
    if (!user) {
      res.status(401).json({ error: 'Account not found. Please check your email or register.' });
      return;
    }
    if (user.status === 'Inactive') {
      res.status(403).json({ error: 'Your account is inactive. Please contact Admin.' });
      return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid password' });
      return;
    }

    const token = signToken({ userId: user.id, role: user.role, tokenVersion: user.tokenVersion });
    await appendAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_LOGIN',
      entityType: 'User',
      entityId: user.id,
      ipAddress: req.ip,
    });

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status,
        mustChangePassword: Boolean(user.mustChangePassword),
      },
    });
  })
);

authRouter.post(
  '/register',
  authLimiter,
  validateBody(registerSchema),
  asyncHandler(async (req, res) => {
    const { name, email, password, role } = req.body as z.infer<typeof registerSchema>;

    const cleanEmail = email.toLowerCase();
    const allowedPublicRoles = ['Exam Cell', 'Staff', 'Invigilator'];
    const requestedRole = role?.trim();
    if (requestedRole) {
      if (requestedRole.toLowerCase() === 'admin') {
        res.status(403).json({ error: 'Admin role cannot be self-assigned via public registration.' });
        return;
      }
      if (!allowedPublicRoles.includes(requestedRole)) {
        res.status(400).json({ error: 'Invalid role selected for public registration.' });
        return;
      }
    }

    const existing = await prisma.user.findUnique({ where: { email: cleanEmail } });
    if (existing) {
      res.status(409).json({ error: `Account with email "${email}" already exists` });
      return;
    }

    const assignedRole = requestedRole || 'Staff';
    const passwordHash = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: {
        name,
        email: cleanEmail,
        passwordHash,
        role: assignedRole,
        status: 'Active',
        mustChangePassword: false,
      },
    });

    const token = signToken({ userId: user.id, role: user.role, tokenVersion: user.tokenVersion });
    await appendAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_REGISTER',
      entityType: 'User',
      entityId: user.id,
      details: { role: assignedRole },
      ipAddress: req.ip,
    });

    res.status(201).json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status,
        mustChangePassword: Boolean(user.mustChangePassword),
      },
    });
  })
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.auth!.userId },
      select: { id: true, name: true, email: true, role: true, status: true, mustChangePassword: true },
    });
    res.json({ user });
  })
);

authRouter.post(
  '/logout',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    await prisma.user.update({
      where: { id: req.auth!.userId },
      data: { tokenVersion: { increment: 1 } },
    });
    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'AUTH_LOGOUT',
      entityType: 'User',
      entityId: req.auth!.userId,
      ipAddress: req.ip,
    });
    res.json({ loggedOut: true });
  })
);

authRouter.post(
  '/change-password',
  requireAuth,
  validateBody(changePasswordSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { currentPassword, newPassword } = req.body as z.infer<typeof changePasswordSchema>;

    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, mustChangePassword: false, tokenVersion: { increment: 1 } },
    });
    const token = signToken({ userId: updated.id, role: updated.role, tokenVersion: updated.tokenVersion });

    await appendAuditLog({
      actorId: updated.id,
      actorRole: updated.role,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'User',
      entityId: updated.id,
      ipAddress: req.ip,
    });

    res.json({ message: 'Password updated successfully', token, mustChangePassword: false });
  })
);
