import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const ROLES = ['Admin', 'Exam Cell', 'Staff', 'Invigilator'] as const;
const MODULES = [
  'dashboard',
  'teachers',
  'students',
  'subjects',
  'classes',
  'exams',
  'allotment',
  'users',
  'settings',
  'reports',
] as const;

async function main() {
  // 1. Default App Settings
  await prisma.appSettings.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      collegeName: 'Sri Sakthi College of Engineering & Tech',
      collegeSubtitle: 'Controller of Examinations • Hall Allotment Portal',
      accentColor: 'blue',
      compactSidebar: false,
    },
  });

  // 2. Initial Admin User from environment variables
  const adminName = (process.env.ADMIN_INITIAL_USERNAME || 'Admin').trim();
  const adminEmail = (process.env.ADMIN_INITIAL_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_INITIAL_PASSWORD || '';

  if (!adminEmail || adminPassword.length < 8) {
    throw new Error(
      'Missing or invalid ADMIN_INITIAL_EMAIL / ADMIN_INITIAL_PASSWORD (min 8 chars) in .env'
    );
  }

  const adminHash = await bcrypt.hash(adminPassword, 10);
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      name: adminName,
      passwordHash: adminHash,
      role: 'Admin',
      status: 'Active',
    },
    create: {
      name: adminName,
      email: adminEmail,
      passwordHash: adminHash,
      role: 'Admin',
      status: 'Active',
      mustChangePassword: false,
    },
  });

  // 3. Default Role Permissions Matrix
  for (const role of ROLES) {
    for (const mod of MODULES) {
      let perms = { canView: false, canCreate: false, canEdit: false, canDelete: false };
      if (role === 'Admin') {
        perms = { canView: true, canCreate: true, canEdit: true, canDelete: true };
      } else if (role === 'Exam Cell') {
        perms = {
          canView: true,
          canCreate: mod !== 'users' && mod !== 'settings',
          canEdit: mod !== 'users',
          canDelete: mod === 'exams' || mod === 'allotment',
        };
      } else if (role === 'Staff') {
        perms = {
          canView: mod !== 'users' && mod !== 'settings',
          canCreate: mod === 'students' || mod === 'subjects',
          canEdit: mod === 'students',
          canDelete: false,
        };
      } else {
        perms = {
          canView: mod === 'dashboard' || mod === 'allotment' || mod === 'reports',
          canCreate: false,
          canEdit: false,
          canDelete: false,
        };
      }

      await prisma.rolePermission.upsert({
        where: { role_module: { role, module: mod } },
        update: {},
        create: { role, module: mod, ...perms },
      });
    }
  }

  // 4. Default Room Types
  const roomTypes = [
    { name: 'Standard Exam Hall', description: 'Regular classroom with 2-seater benches' },
    { name: 'Drawing / Seminar Hall', description: 'Large hall with single-seater desks' },
    { name: 'Computer Lab', description: 'Lab with partitioned workstations' },
  ];
  for (const rt of roomTypes) {
    await prisma.roomType.upsert({
      where: { name: rt.name },
      update: {},
      create: rt,
    });
  }

  console.log('EHMS PostgreSQL seed completed.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
