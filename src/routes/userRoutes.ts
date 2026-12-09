import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requirePerm, type AuthedRequest } from '../middleware/auth.js';

export const userRouter = Router();
userRouter.use(requireAuth);

userRouter.post('/users', requirePerm('users', 'create'), async (req, res) => {
  const { name, email, role, status, password } = req.body as {
    name: string;
    email: string;
    role: string;
    status?: string;
    password?: string;
  };
  const cleanEmail = email.trim().toLowerCase();
  const dup = await prisma.user.findUnique({ where: { email: cleanEmail } });
  if (dup) {
    res.status(409).json({ error: `User email "${email}" already exists` });
    return;
  }
  const passwordHash = await bcrypt.hash(password || '1234', 10);
  const created = await prisma.user.create({
    data: { name: name.trim(), email: cleanEmail, role, status: status || 'Active', passwordHash },
    select: { id: true, name: true, email: true, role: true, status: true },
  });
  res.status(201).json(created);
});

userRouter.put('/users/:id', async (req: AuthedRequest, res) => {
  const id = String(req.params.id);
  const { name, email, role, status } = req.body as {
    name: string;
    email: string;
    role: string;
    status: string;
  };

  // Allow updating own profile name/email OR require users.edit permission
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

  const cleanEmail = email.trim().toLowerCase();
  const dup = await prisma.user.findFirst({
    where: { id: { not: id }, email: cleanEmail },
  });
  if (dup) {
    res.status(409).json({ error: `User email "${email}" already exists` });
    return;
  }

  const updated = await prisma.user.update({
    where: { id },
    data: isSelf ? { name: name.trim(), email: cleanEmail } : { name: name.trim(), email: cleanEmail, role, status },
    select: { id: true, name: true, email: true, role: true, status: true },
  });
  res.json(updated);
});

userRouter.patch('/users/:id/toggle-status', requirePerm('users', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const updated = await prisma.user.update({
    where: { id },
    data: { status: user.status === 'Active' ? 'Inactive' : 'Active' },
    select: { id: true, name: true, email: true, role: true, status: true },
  });
  res.json(updated);
});

userRouter.delete('/users/:id', requirePerm('users', 'delete'), async (req: AuthedRequest, res) => {
  const id = String(req.params.id);
  if (req.auth!.userId === id) {
    res.status(409).json({ error: 'Cannot delete your own active account' });
    return;
  }
  await prisma.user.delete({ where: { id } });
  res.json({ deleted: true });
});

userRouter.patch('/permissions', requirePerm('users', 'edit'), async (req, res) => {
  const { role, module, key, value } = req.body as {
    role: string;
    module: string;
    key: 'view' | 'create' | 'edit' | 'delete';
    value: boolean;
  };
  const field =
    key === 'view' ? 'canView' : key === 'create' ? 'canCreate' : key === 'edit' ? 'canEdit' : 'canDelete';

  const updated = await prisma.rolePermission.upsert({
    where: { role_module: { role, module } },
    update: { [field]: value },
    create: { role, module, [field]: value },
  });
  res.json(updated);
});

userRouter.put('/settings/appearance', requirePerm('settings', 'edit'), async (req, res) => {
  const { collegeName, collegeSubtitle, accentColor, compactSidebar } = req.body;
  const updated = await prisma.appSettings.upsert({
    where: { id: 'default' },
    update: { collegeName, collegeSubtitle, accentColor: accentColor || 'rose', compactSidebar: !!compactSidebar },
    create: {
      id: 'default',
      collegeName,
      collegeSubtitle,
      accentColor: accentColor || 'rose',
      compactSidebar: !!compactSidebar,
    },
  });
  res.json(updated);
});
