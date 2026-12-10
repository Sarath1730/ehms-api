import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { asyncHandler } from '../lib/asyncHandler.js';
import { appendAuditLog } from '../lib/auditLog.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requirePerm, type AuthedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export const masterRouter = Router();

const teacherSchema = z.object({
  employeeId: z.string().trim().min(1, 'Employee ID is required'),
  name: z.string().trim().min(1, 'Teacher name is required'),
  department: z.string().trim().min(1, 'Department is required'),
  designation: z.string().trim().default(''),
  email: z.string().trim().default(''),
  phone: z.string().trim().default(''),
});

const bulkImportTeachersSchema = z.object({
  rows: z
    .array(
      z.object({
        employeeId: z.string().trim().min(1, 'Employee ID is required'),
        name: z.string().trim().min(1, 'Teacher name is required'),
        department: z.string().trim().default('General'),
        designation: z.string().trim().default('Assistant Professor'),
        email: z.string().trim().default(''),
        phone: z.string().trim().default(''),
      })
    )
    .min(1, 'At least one teacher row is required')
    .max(2000, 'Maximum 2000 teachers can be imported at once'),
});

const classSchema = z.object({
  name: z.string().trim().min(1, 'Class name is required'),
  department: z.string().trim().min(1, 'Department is required'),
  year: z.string().trim().min(1, 'Year is required'),
  section: z.string().trim().min(1, 'Section is required'),
});

const subjectSchema = z.object({
  code: z.string().trim().min(1, 'Subject code is required'),
  name: z.string().trim().min(1, 'Subject name is required'),
  department: z.string().trim().min(1, 'Department is required'),
  classId: z.string().trim().min(1, 'Class is required'),
});

const bulkImportSubjectsSchema = z.object({
  fallbackClassId: z.string().trim().optional(),
  rows: z
    .array(
      z.object({
        code: z.string().trim().min(1, 'Subject code is required'),
        name: z.string().trim().min(1, 'Subject name is required'),
        department: z.string().trim().default(''),
        year: z.string().trim().default(''),
        section: z.string().trim().default('A'),
      })
    )
    .min(1, 'At least one subject row is required')
    .max(2000, 'Maximum 2000 subjects can be imported at once'),
});

const studentSchema = z.object({
  registerNo: z.string().trim().min(1, 'Register No is required'),
  name: z.string().trim().min(1, 'Student name is required'),
  classId: z.string().trim().min(1, 'Class is required'),
  email: z.string().trim().default(''),
});

const bulkImportStudentsSchema = z.object({
  fallbackClassId: z.string().trim().optional(),
  rows: z
    .array(
      z.object({
        registerNo: z.string().trim().min(1, 'Register No is required'),
        name: z.string().trim().min(1, 'Student name is required'),
        email: z.string().trim().default(''),
        department: z.string().trim().default(''),
        year: z.string().trim().default(''),
        section: z.string().trim().default('A'),
      })
    )
    .min(1, 'At least one student row is required')
    .max(2000, 'Maximum 2000 students can be imported at once'),
});

const roomTypeSchema = z.object({
  name: z.string().trim().min(1, 'Room type name is required'),
  description: z.string().trim().default(''),
});

const roomSchema = z.object({
  roomNo: z.string().trim().min(1, 'Room number is required'),
  building: z.string().trim().min(1, 'Building is required'),
  roomTypeId: z.string().trim().min(1, 'Room type is required'),
  rows: z.coerce.number().int().min(1, 'Rows must be between 1 and 50').max(50, 'Rows must be between 1 and 50'),
  cols: z.coerce.number().int().min(1, 'Columns must be between 1 and 50').max(50, 'Columns must be between 1 and 50'),
  seatsPerBench: z.coerce
    .number()
    .int()
    .refine((v) => v === 1 || v === 2, 'Seats per bench must be 1 or 2'),
});

const examSchema = z.object({
  title: z.string().trim().min(1, 'Exam title is required'),
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid exam date (YYYY-MM-DD) is required'),
  session: z.enum(['FN', 'AN'], { message: 'Exam session must be FN or AN' }),
  startTime: z.string().trim().min(1, 'Start time is required'),
  endTime: z.string().trim().min(1, 'End time is required'),
  subjectId: z.string().trim().min(1, 'Subject is required'),
  classId: z.string().trim().min(1, 'Class is required'),
});

// ── Teachers ──
masterRouter.post(
  '/teachers',
  requireAuth,
  requirePerm('teachers', 'create'),
  validateBody(teacherSchema),
  asyncHandler(async (req, res) => {
    const { employeeId, name, department, designation, email, phone } = req.body as z.infer<typeof teacherSchema>;
    const dup = await prisma.teacher.findFirst({
      where: { employeeId: { equals: employeeId, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Employee ID "${employeeId}" already exists` });
      return;
    }
    const created = await prisma.teacher.create({
      data: { employeeId, name, department, designation, email, phone },
    });
    res.status(201).json(created);
  })
);

masterRouter.put(
  '/teachers/:id',
  requireAuth,
  requirePerm('teachers', 'edit'),
  validateBody(teacherSchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const { employeeId, name, department, designation, email, phone } = req.body as z.infer<typeof teacherSchema>;
    const dup = await prisma.teacher.findFirst({
      where: { id: { not: id }, employeeId: { equals: employeeId, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Employee ID "${employeeId}" already exists` });
      return;
    }
    const updated = await prisma.teacher.update({
      where: { id },
      data: { employeeId, name, department, designation, email, phone },
    });
    res.json(updated);
  })
);

masterRouter.delete(
  '/teachers/:id',
  requireAuth,
  requirePerm('teachers', 'delete'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const used = await prisma.roomAllotment.count({ where: { invigilatorId: id } });
    if (used > 0) {
      res.status(409).json({ error: `Cannot delete: assigned as invigilator in ${used} hall allotment(s)` });
      return;
    }
    await prisma.teacher.delete({ where: { id } });
    res.json({ deleted: true });
  })
);

masterRouter.post(
  '/teachers/import',
  requireAuth,
  requirePerm('teachers', 'create'),
  validateBody(bulkImportTeachersSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = req.body as z.infer<typeof bulkImportTeachersSchema>;

    const result = await prisma.$transaction(async (tx) => {
      const existingTeachers = await tx.teacher.findMany({ select: { employeeId: true } });
      const seenIds = new Set(existingTeachers.map((t) => t.employeeId.trim().toUpperCase()));

      const createdTeachers: Array<{
        id: string;
        employeeId: string;
        name: string;
        department: string;
        designation: string;
        email: string;
        phone: string;
      }> = [];
      const skipped: Array<{ employeeId: string; reason: string }> = [];

      for (const row of rows) {
        const key = row.employeeId.trim().toUpperCase();
        if (seenIds.has(key)) {
          skipped.push({ employeeId: row.employeeId, reason: 'Duplicate Employee ID' });
          continue;
        }
        const created = await tx.teacher.create({
          data: {
            employeeId: row.employeeId.trim(),
            name: row.name.trim(),
            department: row.department.trim() || 'General',
            designation: row.designation.trim() || 'Assistant Professor',
            email: row.email.trim(),
            phone: row.phone.trim(),
          },
        });
        seenIds.add(key);
        createdTeachers.push(created);
      }

      await appendAuditLog(
        {
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          action: 'TEACHERS_EXCEL_IMPORTED',
          entityType: 'Teacher',
          details: { addedCount: createdTeachers.length, skippedCount: skipped.length },
          ipAddress: req.ip,
        },
        tx
      );

      return {
        addedCount: createdTeachers.length,
        skippedCount: skipped.length,
        teachers: createdTeachers,
        skipped,
      };
    });

    res.status(201).json(result);
  })
);

// ── Classes ──
masterRouter.post(
  '/classes',
  requireAuth,
  requirePerm('classes', 'create'),
  validateBody(classSchema),
  asyncHandler(async (req, res) => {
    const { name, department, year, section } = req.body as z.infer<typeof classSchema>;
    const dup = await prisma.classGroup.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Class "${name}" already exists` });
      return;
    }
    const created = await prisma.classGroup.create({
      data: { name, department, year, section },
    });
    res.status(201).json(created);
  })
);

masterRouter.put(
  '/classes/:id',
  requireAuth,
  requirePerm('classes', 'edit'),
  validateBody(classSchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const { name, department, year, section } = req.body as z.infer<typeof classSchema>;
    const dup = await prisma.classGroup.findFirst({
      where: { id: { not: id }, name: { equals: name, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Class "${name}" already exists` });
      return;
    }
    const updated = await prisma.classGroup.update({
      where: { id },
      data: { name, department, year, section },
    });
    res.json(updated);
  })
);

masterRouter.delete(
  '/classes/:id',
  requireAuth,
  requirePerm('classes', 'delete'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const [stuCount, subCount, exmCount] = await Promise.all([
      prisma.student.count({ where: { classId: id } }),
      prisma.subject.count({ where: { classId: id } }),
      prisma.exam.count({ where: { classId: id } }),
    ]);
    if (stuCount > 0 || subCount > 0 || exmCount > 0) {
      res.status(409).json({
        error: `Cannot delete class: linked to ${stuCount} student(s), ${subCount} subject(s), ${exmCount} exam(s)`,
      });
      return;
    }
    await prisma.classGroup.delete({ where: { id } });
    res.json({ deleted: true });
  })
);

// ── Subjects ──
masterRouter.post(
  '/subjects',
  requireAuth,
  requirePerm('subjects', 'create'),
  validateBody(subjectSchema),
  asyncHandler(async (req, res) => {
    const { code, name, department, classId } = req.body as z.infer<typeof subjectSchema>;
    const dup = await prisma.subject.findFirst({
      where: { code: { equals: code, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Subject code "${code}" already exists` });
      return;
    }
    const created = await prisma.subject.create({
      data: { code, name, department, classId },
    });
    res.status(201).json(created);
  })
);

masterRouter.put(
  '/subjects/:id',
  requireAuth,
  requirePerm('subjects', 'edit'),
  validateBody(subjectSchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const { code, name, department, classId } = req.body as z.infer<typeof subjectSchema>;
    const dup = await prisma.subject.findFirst({
      where: { id: { not: id }, code: { equals: code, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Subject code "${code}" already exists` });
      return;
    }
    const updated = await prisma.subject.update({
      where: { id },
      data: { code, name, department, classId },
    });
    res.json(updated);
  })
);

masterRouter.delete(
  '/subjects/:id',
  requireAuth,
  requirePerm('subjects', 'delete'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const used = await prisma.exam.count({ where: { subjectId: id } });
    if (used > 0) {
      res.status(409).json({ error: `Cannot delete: linked to ${used} scheduled exam(s)` });
      return;
    }
    await prisma.subject.delete({ where: { id } });
    res.json({ deleted: true });
  })
);

async function resolveOrCreateClassId(
  tx: Prisma.TransactionClient,
  department: string,
  year: string,
  section: string,
  fallbackClassId: string | undefined,
  classByKey: Map<string, string>,
  classByName: Map<string, string>,
  createdClasses: Array<{ id: string; name: string; department: string; year: string; section: string }>
): Promise<string> {
  if (department && year) {
    const sec = section || 'A';
    const key = `${department.toLowerCase()}::${year.toLowerCase()}::${sec.toLowerCase()}`;
    const existing = classByKey.get(key);
    if (existing) return existing;

    const generatedName = `${year} ${department} - ${sec}`;
    const byName = classByName.get(generatedName.toLowerCase());
    if (byName) return byName;

    const newCls = await tx.classGroup.create({
      data: { name: generatedName, department, year, section: sec },
    });
    createdClasses.push(newCls);
    classByKey.set(key, newCls.id);
    classByName.set(generatedName.toLowerCase(), newCls.id);
    return newCls.id;
  }
  return fallbackClassId ?? '';
}

masterRouter.post(
  '/subjects/import',
  requireAuth,
  requirePerm('subjects', 'create'),
  validateBody(bulkImportSubjectsSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows, fallbackClassId } = req.body as z.infer<typeof bulkImportSubjectsSchema>;

    const result = await prisma.$transaction(async (tx) => {
      const existingClasses = await tx.classGroup.findMany();
      const existingSubjects = await tx.subject.findMany({ select: { code: true } });

      const seenCodes = new Set(existingSubjects.map((s) => s.code.trim().toUpperCase()));
      const classByKey = new Map<string, string>();
      const classByName = new Map<string, string>();
      for (const c of existingClasses) {
        classByKey.set(
          `${c.department.trim().toLowerCase()}::${c.year.trim().toLowerCase()}::${c.section.trim().toLowerCase()}`,
          c.id
        );
        classByName.set(c.name.trim().toLowerCase(), c.id);
      }

      const createdClasses: Array<{ id: string; name: string; department: string; year: string; section: string }> = [];
      const createdSubjects: Array<{ id: string; code: string; name: string; department: string; classId: string }> = [];
      const skipped: Array<{ code: string; reason: string }> = [];

      for (const row of rows) {
        const codeKey = row.code.trim().toUpperCase();
        if (seenCodes.has(codeKey)) {
          skipped.push({ code: row.code, reason: 'Duplicate Subject Code' });
          continue;
        }

        const targetClassId = await resolveOrCreateClassId(
          tx,
          row.department,
          row.year,
          row.section,
          fallbackClassId,
          classByKey,
          classByName,
          createdClasses
        );

        if (!targetClassId) {
          skipped.push({ code: row.code, reason: 'Missing Department/Year or Target Class' });
          continue;
        }

        const sub = await tx.subject.create({
          data: {
            code: row.code.trim(),
            name: row.name.trim(),
            department: row.department.trim() || 'General',
            classId: targetClassId,
          },
        });
        seenCodes.add(codeKey);
        createdSubjects.push(sub);
      }

      await appendAuditLog(
        {
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          action: 'SUBJECTS_EXCEL_IMPORTED',
          entityType: 'Subject',
          details: {
            addedCount: createdSubjects.length,
            skippedCount: skipped.length,
            createdClassesCount: createdClasses.length,
          },
          ipAddress: req.ip,
        },
        tx
      );

      return {
        addedCount: createdSubjects.length,
        skippedCount: skipped.length,
        createdClassesCount: createdClasses.length,
        subjects: createdSubjects,
        classes: createdClasses,
        skipped,
      };
    });

    res.status(201).json(result);
  })
);

// ── Students (with backward-compatible optional ?page=&limit=&search=) ──
masterRouter.get(
  '/students',
  requireAuth,
  requirePerm('students', 'view'),
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const classId = typeof req.query.classId === 'string' ? req.query.classId.trim() : '';
    const where = {
      ...(classId && classId !== 'ALL' ? { classId } : {}),
      ...(search
        ? {
            OR: [
              { registerNo: { contains: search, mode: 'insensitive' as const } },
              { name: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    if (req.query.page === undefined) {
      const rows = await prisma.student.findMany({ where, orderBy: { registerNo: 'asc' } });
      res.json(rows);
      return;
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [data, total] = await Promise.all([
      prisma.student.findMany({
        where,
        orderBy: { registerNo: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.student.count({ where }),
    ]);
    res.json({ data, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

masterRouter.post(
  '/students',
  requireAuth,
  requirePerm('students', 'create'),
  validateBody(studentSchema),
  asyncHandler(async (req, res) => {
    const { registerNo, name, classId, email } = req.body as z.infer<typeof studentSchema>;
    const dup = await prisma.student.findFirst({
      where: { registerNo: { equals: registerNo, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Register No "${registerNo}" already exists` });
      return;
    }
    const created = await prisma.student.create({
      data: { registerNo, name, classId, email },
    });
    res.status(201).json(created);
  })
);

masterRouter.put(
  '/students/:id',
  requireAuth,
  requirePerm('students', 'edit'),
  validateBody(studentSchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const { registerNo, name, classId, email } = req.body as z.infer<typeof studentSchema>;
    const dup = await prisma.student.findFirst({
      where: { id: { not: id }, registerNo: { equals: registerNo, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Register No "${registerNo}" already exists` });
      return;
    }
    const updated = await prisma.student.update({
      where: { id },
      data: { registerNo, name, classId, email },
    });
    res.json(updated);
  })
);

masterRouter.delete(
  '/students/:id',
  requireAuth,
  requirePerm('students', 'delete'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const seated = await prisma.seatAllocation.count({ where: { studentId: id } });
    if (seated > 0) {
      res.status(409).json({ error: 'Cannot delete: student is currently seated in a hall allotment' });
      return;
    }
    await prisma.student.delete({ where: { id } });
    res.json({ deleted: true });
  })
);

masterRouter.post(
  '/students/import',
  requireAuth,
  requirePerm('students', 'create'),
  validateBody(bulkImportStudentsSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows, fallbackClassId } = req.body as z.infer<typeof bulkImportStudentsSchema>;

    const result = await prisma.$transaction(async (tx) => {
      const existingClasses = await tx.classGroup.findMany();
      const existingStudents = await tx.student.findMany({ select: { registerNo: true } });

      const seenRegs = new Set(existingStudents.map((s) => s.registerNo.trim().toUpperCase()));
      const classByKey = new Map<string, string>();
      const classByName = new Map<string, string>();
      for (const c of existingClasses) {
        classByKey.set(
          `${c.department.trim().toLowerCase()}::${c.year.trim().toLowerCase()}::${c.section.trim().toLowerCase()}`,
          c.id
        );
        classByName.set(c.name.trim().toLowerCase(), c.id);
      }

      const createdClasses: Array<{ id: string; name: string; department: string; year: string; section: string }> = [];
      const createdStudents: Array<{ id: string; registerNo: string; name: string; classId: string; email: string }> = [];
      const skipped: Array<{ registerNo: string; reason: string }> = [];

      for (const row of rows) {
        const regKey = row.registerNo.trim().toUpperCase();
        if (seenRegs.has(regKey)) {
          skipped.push({ registerNo: row.registerNo, reason: 'Duplicate Register No' });
          continue;
        }

        const targetClassId = await resolveOrCreateClassId(
          tx,
          row.department,
          row.year,
          row.section,
          fallbackClassId,
          classByKey,
          classByName,
          createdClasses
        );

        if (!targetClassId) {
          skipped.push({ registerNo: row.registerNo, reason: 'Missing Department/Year or Target Class' });
          continue;
        }

        const stu = await tx.student.create({
          data: {
            registerNo: row.registerNo.trim(),
            name: row.name.trim(),
            classId: targetClassId,
            email: row.email.trim(),
          },
        });
        seenRegs.add(regKey);
        createdStudents.push(stu);
      }

      await appendAuditLog(
        {
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          action: 'STUDENTS_EXCEL_IMPORTED',
          entityType: 'Student',
          details: {
            addedCount: createdStudents.length,
            skippedCount: skipped.length,
            createdClassesCount: createdClasses.length,
          },
          ipAddress: req.ip,
        },
        tx
      );

      return {
        addedCount: createdStudents.length,
        skippedCount: skipped.length,
        createdClassesCount: createdClasses.length,
        students: createdStudents,
        classes: createdClasses,
        skipped,
      };
    });

    res.status(201).json(result);
  })
);

// ── Room Types ──
masterRouter.post(
  '/room-types',
  requireAuth,
  requirePerm('exams', 'create'),
  validateBody(roomTypeSchema),
  asyncHandler(async (req, res) => {
    const { name, description } = req.body as z.infer<typeof roomTypeSchema>;
    const dup = await prisma.roomType.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Room Type "${name}" already exists` });
      return;
    }
    const created = await prisma.roomType.create({ data: { name, description } });
    res.status(201).json(created);
  })
);

// ── Rooms ──
masterRouter.post(
  '/rooms',
  requireAuth,
  requirePerm('exams', 'create'),
  validateBody(roomSchema),
  asyncHandler(async (req, res) => {
    const { roomNo, building, roomTypeId, rows, cols, seatsPerBench } = req.body as z.infer<typeof roomSchema>;
    const dup = await prisma.room.findFirst({
      where: { roomNo: { equals: roomNo, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Room "${roomNo}" already exists` });
      return;
    }
    const created = await prisma.room.create({
      data: { roomNo, building, roomTypeId, rows, cols, seatsPerBench },
    });
    res.status(201).json(created);
  })
);

masterRouter.put(
  '/rooms/:id',
  requireAuth,
  requirePerm('exams', 'edit'),
  validateBody(roomSchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const { roomNo, building, roomTypeId, rows, cols, seatsPerBench } = req.body as z.infer<typeof roomSchema>;
    const dup = await prisma.room.findFirst({
      where: { id: { not: id }, roomNo: { equals: roomNo, mode: 'insensitive' } },
    });
    if (dup) {
      res.status(409).json({ error: `Room "${roomNo}" already exists` });
      return;
    }
    const updated = await prisma.room.update({
      where: { id },
      data: { roomNo, building, roomTypeId, rows, cols, seatsPerBench },
    });
    res.json(updated);
  })
);

masterRouter.delete(
  '/rooms/:id',
  requireAuth,
  requirePerm('exams', 'delete'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const used = await prisma.roomAllotment.count({ where: { roomId: id } });
    if (used > 0) {
      res.status(409).json({ error: `Cannot delete: room has ${used} active hall allotment(s)` });
      return;
    }
    await prisma.room.delete({ where: { id } });
    res.json({ deleted: true });
  })
);

// ── Exams (with backward-compatible optional ?page=&limit=&search=) ──
masterRouter.get(
  '/exams',
  requireAuth,
  requirePerm('exams', 'view'),
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const where = {
      ...(date ? { date } : {}),
      ...(search ? { title: { contains: search, mode: 'insensitive' as const } } : {}),
    };

    if (req.query.page === undefined) {
      const rows = await prisma.exam.findMany({ where, orderBy: { date: 'desc' } });
      res.json(rows);
      return;
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [data, total] = await Promise.all([
      prisma.exam.findMany({
        where,
        orderBy: { date: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.exam.count({ where }),
    ]);
    res.json({ data, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

masterRouter.post(
  '/exams',
  requireAuth,
  requirePerm('exams', 'create'),
  validateBody(examSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { title, date, session, startTime, endTime, subjectId, classId } = req.body as z.infer<typeof examSchema>;
    const clash = await prisma.exam.findFirst({ where: { date, session, classId } });
    if (clash) {
      res.status(409).json({ error: `Clash: This class already has an exam on ${date} (${session})` });
      return;
    }
    const created = await prisma.exam.create({
      data: { title, date, session, startTime, endTime, subjectId, classId },
    });

    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'EXAM_CREATED',
      entityType: 'Exam',
      entityId: created.id,
      details: { title, date, session, classId },
      ipAddress: req.ip,
    });

    res.status(201).json(created);
  })
);

masterRouter.put(
  '/exams/:id',
  requireAuth,
  requirePerm('exams', 'edit'),
  validateBody(examSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const { title, date, session, startTime, endTime, subjectId, classId } = req.body as z.infer<typeof examSchema>;
    const clash = await prisma.exam.findFirst({ where: { id: { not: id }, date, session, classId } });
    if (clash) {
      res.status(409).json({ error: `Clash: This class already has an exam on ${date} (${session})` });
      return;
    }
    const updated = await prisma.exam.update({
      where: { id },
      data: { title, date, session, startTime, endTime, subjectId, classId },
    });

    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'EXAM_UPDATED',
      entityType: 'Exam',
      entityId: updated.id,
      details: { title, date, session, classId },
      ipAddress: req.ip,
    });

    res.json(updated);
  })
);

masterRouter.delete(
  '/exams/:id',
  requireAuth,
  requirePerm('exams', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const used = await prisma.seatAllocation.count({ where: { examId: id } });
    if (used > 0) {
      res.status(409).json({ error: 'Cannot delete: exam already has hall allotments' });
      return;
    }
    await prisma.exam.delete({ where: { id } });

    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'EXAM_DELETED',
      entityType: 'Exam',
      entityId: id,
      ipAddress: req.ip,
    });

    res.json({ deleted: true });
  })
);
