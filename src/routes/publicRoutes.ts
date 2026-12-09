import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

export const publicRouter = Router();

// Public endpoint for /find-hall (works without login across all student devices)
publicRouter.get('/public/find-hall', async (req, res) => {
  const reg = String(req.query.reg || '').trim();
  const settings = await prisma.appSettings.findUnique({ where: { id: 'default' } });

  if (!reg) {
    res.json({ collegeName: settings?.collegeName ?? 'EHMS College', student: null, allotments: [] });
    return;
  }

  const student = await prisma.student.findFirst({
    where: { registerNo: { equals: reg, mode: 'insensitive' } },
    include: { classGroup: true },
  });

  if (!student) {
    res.json({ collegeName: settings?.collegeName ?? 'EHMS College', student: null, allotments: [] });
    return;
  }

  const seatRows = await prisma.seatAllocation.findMany({
    where: { studentId: student.id },
    include: {
      allotment: { include: { room: true, invigilator: true } },
      exam: true,
      subject: true,
    },
  });

  const allotments = seatRows
    .map((s) => ({
      date: s.allotment.date,
      session: s.allotment.session,
      startTime: s.exam?.startTime ?? '09:30',
      endTime: s.exam?.endTime ?? '12:30',
      subjectCode: s.subject?.code ?? '—',
      subjectName: s.subject?.name ?? 'Exam',
      roomNo: s.allotment.room.roomNo,
      building: s.allotment.room.building,
      seatLabel: s.seatLabel,
      invigilatorName: s.allotment.invigilator?.name ?? 'Assigned at Hall',
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  res.json({
    collegeName: settings?.collegeName ?? 'EHMS College',
    student: {
      id: student.id,
      registerNo: student.registerNo,
      name: student.name,
      className: student.classGroup.name,
      department: student.classGroup.department,
    },
    allotments,
  });
});

// Public branding for Login/Register screens
publicRouter.get('/public/branding', async (_req, res) => {
  const settings = await prisma.appSettings.findUnique({ where: { id: 'default' } });
  res.json(
    settings ?? {
      collegeName: 'Sri Sakthi College of Engineering & Tech',
      collegeSubtitle: 'Controller of Examinations • Hall Allotment Portal',
      accentColor: 'rose',
      compactSidebar: false,
    }
  );
});

// Authenticated bootstrap endpoint to load full store from PostgreSQL
publicRouter.get('/bootstrap', requireAuth, async (req: AuthedRequest, res) => {
  const [
    teachers,
    classes,
    subjects,
    students,
    roomTypes,
    rooms,
    exams,
    allotments,
    users,
    permRows,
    settings,
  ] = await Promise.all([
    prisma.teacher.findMany({ orderBy: { employeeId: 'asc' } }),
    prisma.classGroup.findMany({ orderBy: { name: 'asc' } }),
    prisma.subject.findMany({ orderBy: { code: 'asc' } }),
    prisma.student.findMany({ orderBy: { registerNo: 'asc' } }),
    prisma.roomType.findMany({ orderBy: { name: 'asc' } }),
    prisma.room.findMany({ orderBy: { roomNo: 'asc' } }),
    prisma.exam.findMany({ orderBy: { date: 'desc' } }),
    prisma.roomAllotment.findMany({ include: { seats: true }, orderBy: { date: 'desc' } }),
    req.auth!.role === 'Admin'
      ? prisma.user.findMany({
          select: { id: true, name: true, email: true, role: true, status: true },
          orderBy: { createdAt: 'desc' },
        })
      : prisma.user.findMany({
          where: { id: req.auth!.userId },
          select: { id: true, name: true, email: true, role: true, status: true },
        }),
    prisma.rolePermission.findMany(),
    prisma.appSettings.findUnique({ where: { id: 'default' } }),
  ]);

  const permissions: Record<string, Record<string, { view: boolean; create: boolean; edit: boolean; delete: boolean }>> = {};
  for (const row of permRows) {
    if (!permissions[row.role]) permissions[row.role] = {};
    permissions[row.role][row.module] = {
      view: row.canView,
      create: row.canCreate,
      edit: row.canEdit,
      delete: row.canDelete,
    };
  }

  res.json({
    teachers,
    classes,
    subjects,
    students,
    roomTypes,
    rooms,
    exams,
    allotments: allotments.map((a) => ({
      id: a.id,
      date: a.date,
      session: a.session,
      roomId: a.roomId,
      invigilatorId: a.invigilatorId ?? '',
      createdAt: a.createdAt.toISOString(),
      seats: a.seats.map((s) => ({
        seatLabel: s.seatLabel,
        row: s.row,
        col: s.col,
        benchSlot: s.benchSlot,
        studentId: s.studentId,
        examId: s.examId ?? '',
        classId: s.classId,
        subjectId: s.subjectId ?? '',
      })),
    })),
    users,
    permissions,
    appearance: settings ?? {
      collegeName: 'Sri Sakthi College of Engineering & Tech',
      collegeSubtitle: 'Controller of Examinations • Hall Allotment Portal',
      accentColor: 'rose',
      compactSidebar: false,
    },
  });
});
