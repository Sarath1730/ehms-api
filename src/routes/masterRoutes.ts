import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requirePerm } from '../middleware/auth.js';

export const masterRouter = Router();
masterRouter.use(requireAuth);

// ── Teachers ──
masterRouter.post('/teachers', requirePerm('teachers', 'create'), async (req, res) => {
  const { employeeId, name, department, designation, email, phone } = req.body;
  const dup = await prisma.teacher.findFirst({
    where: { employeeId: { equals: String(employeeId).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Employee ID "${employeeId}" already exists` });
    return;
  }
  const created = await prisma.teacher.create({
    data: { employeeId: employeeId.trim(), name: name.trim(), department, designation, email, phone },
  });
  res.status(201).json(created);
});

masterRouter.put('/teachers/:id', requirePerm('teachers', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const { employeeId, name, department, designation, email, phone } = req.body;
  const dup = await prisma.teacher.findFirst({
    where: { id: { not: id }, employeeId: { equals: String(employeeId).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Employee ID "${employeeId}" already exists` });
    return;
  }
  const updated = await prisma.teacher.update({
    where: { id },
    data: { employeeId: employeeId.trim(), name: name.trim(), department, designation, email, phone },
  });
  res.json(updated);
});

masterRouter.delete('/teachers/:id', requirePerm('teachers', 'delete'), async (req, res) => {
  const id = String(req.params.id);
  const used = await prisma.roomAllotment.count({ where: { invigilatorId: id } });
  if (used > 0) {
    res.status(409).json({ error: `Cannot delete: assigned as invigilator in ${used} hall allotment(s)` });
    return;
  }
  await prisma.teacher.delete({ where: { id } });
  res.json({ deleted: true });
});

// ── Classes ──
masterRouter.post('/classes', requirePerm('classes', 'create'), async (req, res) => {
  const { name, department, year, section } = req.body;
  const dup = await prisma.classGroup.findFirst({
    where: { name: { equals: String(name).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Class "${name}" already exists` });
    return;
  }
  const created = await prisma.classGroup.create({
    data: { name: name.trim(), department, year, section },
  });
  res.status(201).json(created);
});

masterRouter.put('/classes/:id', requirePerm('classes', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const { name, department, year, section } = req.body;
  const dup = await prisma.classGroup.findFirst({
    where: { id: { not: id }, name: { equals: String(name).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Class "${name}" already exists` });
    return;
  }
  const updated = await prisma.classGroup.update({
    where: { id },
    data: { name: name.trim(), department, year, section },
  });
  res.json(updated);
});

masterRouter.delete('/classes/:id', requirePerm('classes', 'delete'), async (req, res) => {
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
});

// ── Subjects ──
masterRouter.post('/subjects', requirePerm('subjects', 'create'), async (req, res) => {
  const { code, name, department, classId } = req.body;
  const dup = await prisma.subject.findFirst({
    where: { code: { equals: String(code).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Subject code "${code}" already exists` });
    return;
  }
  const created = await prisma.subject.create({
    data: { code: code.trim(), name: name.trim(), department, classId },
  });
  res.status(201).json(created);
});

masterRouter.put('/subjects/:id', requirePerm('subjects', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const { code, name, department, classId } = req.body;
  const dup = await prisma.subject.findFirst({
    where: { id: { not: id }, code: { equals: String(code).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Subject code "${code}" already exists` });
    return;
  }
  const updated = await prisma.subject.update({
    where: { id },
    data: { code: code.trim(), name: name.trim(), department, classId },
  });
  res.json(updated);
});

masterRouter.delete('/subjects/:id', requirePerm('subjects', 'delete'), async (req, res) => {
  const id = String(req.params.id);
  const used = await prisma.exam.count({ where: { subjectId: id } });
  if (used > 0) {
    res.status(409).json({ error: `Cannot delete: linked to ${used} scheduled exam(s)` });
    return;
  }
  await prisma.subject.delete({ where: { id } });
  res.json({ deleted: true });
});

// ── Students ──
masterRouter.post('/students', requirePerm('students', 'create'), async (req, res) => {
  const { registerNo, name, classId, email } = req.body;
  const dup = await prisma.student.findFirst({
    where: { registerNo: { equals: String(registerNo).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Register No "${registerNo}" already exists` });
    return;
  }
  const created = await prisma.student.create({
    data: { registerNo: registerNo.trim(), name: name.trim(), classId, email },
  });
  res.status(201).json(created);
});

masterRouter.put('/students/:id', requirePerm('students', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const { registerNo, name, classId, email } = req.body;
  const dup = await prisma.student.findFirst({
    where: { id: { not: id }, registerNo: { equals: String(registerNo).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Register No "${registerNo}" already exists` });
    return;
  }
  const updated = await prisma.student.update({
    where: { id },
    data: { registerNo: registerNo.trim(), name: name.trim(), classId, email },
  });
  res.json(updated);
});

masterRouter.delete('/students/:id', requirePerm('students', 'delete'), async (req, res) => {
  const id = String(req.params.id);
  const seated = await prisma.seatAllocation.count({ where: { studentId: id } });
  if (seated > 0) {
    res.status(409).json({ error: 'Cannot delete: student is currently seated in a hall allotment' });
    return;
  }
  await prisma.student.delete({ where: { id } });
  res.json({ deleted: true });
});

// ── Room Types ──
masterRouter.post('/room-types', requirePerm('exams', 'create'), async (req, res) => {
  const { name, description } = req.body;
  const dup = await prisma.roomType.findFirst({
    where: { name: { equals: String(name).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Room Type "${name}" already exists` });
    return;
  }
  const created = await prisma.roomType.create({ data: { name: name.trim(), description: description || '' } });
  res.status(201).json(created);
});

// ── Rooms ──
masterRouter.post('/rooms', requirePerm('exams', 'create'), async (req, res) => {
  const { roomNo, building, roomTypeId, rows, cols, seatsPerBench } = req.body;
  const dup = await prisma.room.findFirst({
    where: { roomNo: { equals: String(roomNo).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Room "${roomNo}" already exists` });
    return;
  }
  const created = await prisma.room.create({
    data: {
      roomNo: roomNo.trim(),
      building,
      roomTypeId,
      rows: Number(rows),
      cols: Number(cols),
      seatsPerBench: Number(seatsPerBench),
    },
  });
  res.status(201).json(created);
});

masterRouter.put('/rooms/:id', requirePerm('exams', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const { roomNo, building, roomTypeId, rows, cols, seatsPerBench } = req.body;
  const dup = await prisma.room.findFirst({
    where: { id: { not: id }, roomNo: { equals: String(roomNo).trim(), mode: 'insensitive' } },
  });
  if (dup) {
    res.status(409).json({ error: `Room "${roomNo}" already exists` });
    return;
  }
  const updated = await prisma.room.update({
    where: { id },
    data: {
      roomNo: roomNo.trim(),
      building,
      roomTypeId,
      rows: Number(rows),
      cols: Number(cols),
      seatsPerBench: Number(seatsPerBench),
    },
  });
  res.json(updated);
});

masterRouter.delete('/rooms/:id', requirePerm('exams', 'delete'), async (req, res) => {
  const id = String(req.params.id);
  const used = await prisma.roomAllotment.count({ where: { roomId: id } });
  if (used > 0) {
    res.status(409).json({ error: `Cannot delete: room has ${used} active hall allotment(s)` });
    return;
  }
  await prisma.room.delete({ where: { id } });
  res.json({ deleted: true });
});

// ── Exams ──
masterRouter.post('/exams', requirePerm('exams', 'create'), async (req, res) => {
  const { title, date, session, startTime, endTime, subjectId, classId } = req.body;
  const clash = await prisma.exam.findFirst({ where: { date, session, classId } });
  if (clash) {
    res.status(409).json({ error: `Clash: This class already has an exam on ${date} (${session})` });
    return;
  }
  const created = await prisma.exam.create({
    data: { title, date, session, startTime, endTime, subjectId, classId },
  });
  res.status(201).json(created);
});

masterRouter.put('/exams/:id', requirePerm('exams', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const { title, date, session, startTime, endTime, subjectId, classId } = req.body;
  const clash = await prisma.exam.findFirst({ where: { id: { not: id }, date, session, classId } });
  if (clash) {
    res.status(409).json({ error: `Clash: This class already has an exam on ${date} (${session})` });
    return;
  }
  const updated = await prisma.exam.update({
    where: { id },
    data: { title, date, session, startTime, endTime, subjectId, classId },
  });
  res.json(updated);
});

masterRouter.delete('/exams/:id', requirePerm('exams', 'delete'), async (req, res) => {
  const id = String(req.params.id);
  const used = await prisma.seatAllocation.count({ where: { examId: id } });
  if (used > 0) {
    res.status(409).json({ error: 'Cannot delete: exam already has hall allotments' });
    return;
  }
  await prisma.exam.delete({ where: { id } });
  res.json({ deleted: true });
});
