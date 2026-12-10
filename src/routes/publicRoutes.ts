import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../lib/asyncHandler.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

export const publicRouter = Router();

const findHallLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many hall lookup requests. Please wait a minute and try again.' },
});

// Public endpoint for /find-hall (works without login across all student devices)
publicRouter.get(
  '/public/find-hall',
  findHallLimiter,
  asyncHandler(async (req, res) => {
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
        allotment: { include: { room: true } },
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
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    res.json({
      collegeName: settings?.collegeName ?? 'EHMS College',
      student: {
        registerNo: student.registerNo,
        name: student.name,
        className: student.classGroup.name,
        department: student.classGroup.department,
      },
      allotments,
    });
  })
);

// Public branding for Login/Register screens
publicRouter.get(
  '/public/branding',
  asyncHandler(async (_req, res) => {
    const settings = await prisma.appSettings.findUnique({ where: { id: 'default' } });
    res.json(
      settings ?? {
        collegeName: 'Exam Hall Management System',
        collegeSubtitle: 'Controller of Examinations • Hall Allotment Portal',
        accentColor: 'rose',
        compactSidebar: false,
      }
    );
  })
);

// Authenticated bootstrap endpoint scoped by RolePermission
publicRouter.get(
  '/bootstrap',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const [permRows, settings] = await Promise.all([
      prisma.rolePermission.findMany(),
      prisma.appSettings.findUnique({ where: { id: 'default' } }),
    ]);

    const allPermissions: Record<
      string,
      Record<string, { view: boolean; create: boolean; edit: boolean; delete: boolean }>
    > = {};
    for (const row of permRows) {
      if (!allPermissions[row.role]) allPermissions[row.role] = {};
      allPermissions[row.role][row.module] = {
        view: row.canView,
        create: row.canCreate,
        edit: row.canEdit,
        delete: row.canDelete,
      };
    }

    const rolePerms = allPermissions[req.auth!.role] ?? {};
    const canView = (mod: string) => rolePerms[mod]?.view === true;

    const [teachers, classes, subjects, students, roomTypes, rooms, exams, allotments, users] = await Promise.all([
      canView('teachers') ? prisma.teacher.findMany({ orderBy: { employeeId: 'asc' } }) : Promise.resolve([]),
      canView('classes') ? prisma.classGroup.findMany({ orderBy: { name: 'asc' } }) : Promise.resolve([]),
      canView('subjects') ? prisma.subject.findMany({ orderBy: { code: 'asc' } }) : Promise.resolve([]),
      canView('students') ? prisma.student.findMany({ orderBy: { registerNo: 'asc' } }) : Promise.resolve([]),
      canView('exams') ? prisma.roomType.findMany({ orderBy: { name: 'asc' } }) : Promise.resolve([]),
      canView('exams') ? prisma.room.findMany({ orderBy: { roomNo: 'asc' } }) : Promise.resolve([]),
      canView('exams') ? prisma.exam.findMany({ orderBy: { date: 'desc' } }) : Promise.resolve([]),
      canView('allotment') || canView('reports')
        ? prisma.roomAllotment.findMany({ include: { seats: true }, orderBy: { date: 'desc' } })
        : Promise.resolve([]),
      canView('users')
        ? prisma.user.findMany({
            select: { id: true, name: true, email: true, role: true, status: true },
            orderBy: { createdAt: 'desc' },
          })
        : prisma.user.findMany({
            where: { id: req.auth!.userId },
            select: { id: true, name: true, email: true, role: true, status: true },
          }),
    ]);

    const permissions = canView('users') ? allPermissions : { [req.auth!.role]: rolePerms };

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
        collegeName: 'Exam Hall Management System',
        collegeSubtitle: 'Controller of Examinations • Hall Allotment Portal',
        accentColor: 'rose',
        compactSidebar: false,
      },
    });
  })
);
