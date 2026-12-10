import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { asyncHandler } from '../lib/asyncHandler.js';
import { appendAuditLog } from '../lib/auditLog.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requirePerm, type AuthedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export const allotmentRouter = Router();
allotmentRouter.use(requireAuth);

const seatCoordSchema = z.object({
  row: z.number().int(),
  col: z.number().int(),
  benchSlot: z.number().int(),
});

const seatPayloadSchema = z.object({
  seatLabel: z.string().trim().min(1),
  row: z.number().int(),
  col: z.number().int(),
  benchSlot: z.number().int(),
  studentId: z.string().trim().min(1, 'studentId is required'),
  examId: z.string().optional(),
  classId: z.string().trim().min(1, 'classId is required'),
  subjectId: z.string().optional(),
});

const roomAllotmentSchema = z.object({
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid exam date (YYYY-MM-DD) is required'),
  session: z.enum(['FN', 'AN'], { message: 'Session must be FN or AN' }),
  roomId: z.string().trim().min(1, 'roomId is required'),
  invigilatorId: z.string().optional(),
  seats: z.array(seatPayloadSchema).default([]),
});

const sessionAllotmentSchema = z.object({
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid exam date (YYYY-MM-DD) is required'),
  session: z.enum(['FN', 'AN'], { message: 'Session must be FN or AN' }),
  allotments: z.array(
    z.object({
      roomId: z.string().trim().min(1, 'roomId is required'),
      invigilatorId: z.string().optional(),
      seats: z.array(seatPayloadSchema).default([]),
    })
  ),
});

const invigilatorPatchSchema = z.object({
  invigilatorId: z.string().optional(),
});

const swapSeatSchema = z.object({
  from: seatCoordSchema,
  to: seatCoordSchema,
});

type SeatPayload = z.infer<typeof seatPayloadSchema>;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function acquireSessionLock(tx: Prisma.TransactionClient, date: string, session: string) {
  const lockKey = `${date}:${session}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
}

async function validateRoomAndSeats(
  tx: Prisma.TransactionClient,
  roomId: string,
  seats: SeatPayload[],
  date: string,
  session: string
) {
  const room = await tx.room.findUnique({ where: { id: roomId } });
  if (!room) {
    throw new HttpError(404, 'Selected exam room not found');
  }

  const maxCapacity = room.rows * room.cols * room.seatsPerBench;
  if (seats.length > maxCapacity) {
    throw new HttpError(400, `Room ${room.roomNo} capacity (${maxCapacity}) exceeded by ${seats.length} seats`);
  }

  const seenCoords = new Set<string>();
  const seenStudents = new Set<string>();
  const examIds = new Set<string>();

  for (const s of seats) {
    if (
      s.row < 0 ||
      s.row >= room.rows ||
      s.col < 0 ||
      s.col >= room.cols ||
      s.benchSlot < 0 ||
      s.benchSlot >= room.seatsPerBench
    ) {
      throw new HttpError(
        400,
        `Seat coordinates (${s.row}, ${s.col}, ${s.benchSlot}) are out of bounds for room ${room.roomNo}`
      );
    }

    const coordKey = `${s.row}:${s.col}:${s.benchSlot}`;
    if (seenCoords.has(coordKey)) {
      throw new HttpError(409, `Duplicate seat coordinate in room ${room.roomNo}: ${coordKey}`);
    }
    seenCoords.add(coordKey);

    if (seenStudents.has(s.studentId)) {
      throw new HttpError(409, 'Duplicate student allocation within the same room');
    }
    seenStudents.add(s.studentId);

    if (s.examId) examIds.add(s.examId);
  }

  if (examIds.size > 0) {
    const exams = await tx.exam.findMany({
      where: { id: { in: Array.from(examIds) } },
      select: { id: true, date: true, session: true },
    });
    const examMap = new Map(exams.map((e) => [e.id, e]));
    for (const examId of examIds) {
      const ex = examMap.get(examId);
      if (!ex) {
        throw new HttpError(400, `Referenced exam (${examId}) does not exist`);
      }
      if (ex.date !== date || ex.session !== session) {
        throw new HttpError(400, `Exam ${examId} belongs to ${ex.date} ${ex.session}, not ${date} ${session}`);
      }
    }
  }

  return room;
}

// Backward-compatible list endpoint with optional ?page=&limit=&date=&session=
allotmentRouter.get(
  '/',
  requirePerm('allotment', 'view'),
  asyncHandler(async (req, res) => {
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const session = typeof req.query.session === 'string' ? req.query.session.trim() : '';
    const where = {
      ...(date ? { date } : {}),
      ...(session ? { session } : {}),
    };

    if (req.query.page === undefined) {
      const rows = await prisma.roomAllotment.findMany({
        where,
        include: { seats: true },
        orderBy: { date: 'desc' },
      });
      res.json(rows);
      return;
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [data, total] = await Promise.all([
      prisma.roomAllotment.findMany({
        where,
        include: { seats: true },
        orderBy: { date: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.roomAllotment.count({ where }),
    ]);
    res.json({ data, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  })
);

// Save manual allotment for a single room in a date/session
allotmentRouter.post(
  '/room',
  requirePerm('allotment', 'create'),
  validateBody(roomAllotmentSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    try {
      const { date, session, roomId, seats } = req.body as z.infer<typeof roomAllotmentSchema>;
      const invigilatorId = req.body.invigilatorId ? String(req.body.invigilatorId).trim() : '';

      const saved = await prisma.$transaction(async (tx) => {
        await acquireSessionLock(tx, date, session);
        await validateRoomAndSeats(tx, roomId, seats, date, session);

        if (invigilatorId) {
          const teacher = await tx.teacher.findUnique({ where: { id: invigilatorId } });
          if (!teacher) {
            throw new HttpError(404, 'Selected invigilator not found');
          }
          const conflictInvig = await tx.roomAllotment.findFirst({
            where: { date, session, invigilatorId, roomId: { not: roomId } },
            include: { room: true },
          });
          if (conflictInvig) {
            throw new HttpError(
              409,
              `Invigilator ${teacher.name} is already assigned to Room ${conflictInvig.room.roomNo} for ${date} ${session}`
            );
          }
        }

        if (seats.length > 0) {
          const studentIds = seats.map((s) => s.studentId);
          const conflictSeat = await tx.seatAllocation.findFirst({
            where: {
              date,
              session,
              studentId: { in: studentIds },
              allotment: { roomId: { not: roomId } },
            },
            include: { student: true, allotment: { include: { room: true } } },
          });
          if (conflictSeat) {
            throw new HttpError(
              409,
              `Student ${conflictSeat.student.registerNo} is already seated in Room ${conflictSeat.allotment.room.roomNo} for ${date} ${session}`
            );
          }
        }

        await tx.roomAllotment.deleteMany({ where: { date, session, roomId } });
        const created = await tx.roomAllotment.create({
          data: {
            date,
            session,
            roomId,
            invigilatorId: invigilatorId || null,
            seats: {
              create: seats.map((s) => ({
                date,
                session,
                seatLabel: s.seatLabel,
                row: s.row,
                col: s.col,
                benchSlot: s.benchSlot,
                studentId: s.studentId,
                examId: s.examId || null,
                classId: s.classId,
                subjectId: s.subjectId || null,
              })),
            },
          },
          include: { seats: true },
        });

        await appendAuditLog(
          {
            actorId: req.auth!.userId,
            actorRole: req.auth!.role,
            action: 'ALLOTMENT_ROOM_SAVED',
            entityType: 'RoomAllotment',
            entityId: created.id,
            details: { date, session, roomId, seatCount: seats.length },
            ipAddress: req.ip,
          },
          tx
        );

        return created;
      });

      res.status(201).json(saved);
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  })
);

// Save auto-generated session allotments (replaces all allotments for date + session)
allotmentRouter.post(
  '/session',
  requirePerm('allotment', 'create'),
  validateBody(sessionAllotmentSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    try {
      const { date, session, allotments } = req.body as z.infer<typeof sessionAllotmentSchema>;

      const createdList = await prisma.$transaction(async (tx) => {
        await acquireSessionLock(tx, date, session);

        const seenRooms = new Set<string>();
        const seenInvigilators = new Set<string>();
        const seenStudents = new Set<string>();

        for (const alt of allotments) {
          if (seenRooms.has(alt.roomId)) {
            throw new HttpError(409, 'Duplicate room in session allotment payload');
          }
          seenRooms.add(alt.roomId);

          await validateRoomAndSeats(tx, alt.roomId, alt.seats, date, session);

          const invId = alt.invigilatorId ? String(alt.invigilatorId).trim() : '';
          if (invId) {
            if (seenInvigilators.has(invId)) {
              throw new HttpError(409, 'An invigilator cannot be assigned to multiple halls in the same session');
            }
            seenInvigilators.add(invId);
          }

          for (const s of alt.seats) {
            if (seenStudents.has(s.studentId)) {
              throw new HttpError(409, 'A student cannot be seated in multiple halls in the same session');
            }
            seenStudents.add(s.studentId);
          }
        }

        await tx.roomAllotment.deleteMany({ where: { date, session } });
        const results = [];
        for (const alt of allotments) {
          const created = await tx.roomAllotment.create({
            data: {
              date,
              session,
              roomId: alt.roomId,
              invigilatorId: alt.invigilatorId || null,
              seats: {
                create: alt.seats.map((s) => ({
                  date,
                  session,
                  seatLabel: s.seatLabel,
                  row: s.row,
                  col: s.col,
                  benchSlot: s.benchSlot,
                  studentId: s.studentId,
                  examId: s.examId || null,
                  classId: s.classId,
                  subjectId: s.subjectId || null,
                })),
              },
            },
            include: { seats: true },
          });
          results.push(created);
        }

        await appendAuditLog(
          {
            actorId: req.auth!.userId,
            actorRole: req.auth!.role,
            action: 'ALLOTMENT_SESSION_SAVED',
            entityType: 'RoomAllotment',
            details: { date, session, roomCount: results.length, studentCount: seenStudents.size },
            ipAddress: req.ip,
          },
          tx
        );

        return results;
      });

      res.status(201).json(createdList);
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  })
);

allotmentRouter.patch(
  '/:id/invigilator',
  requirePerm('allotment', 'edit'),
  validateBody(invigilatorPatchSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    try {
      const id = String(req.params.id);
      const invigilatorId = req.body.invigilatorId ? String(req.body.invigilatorId).trim() : '';

      const updated = await prisma.$transaction(async (tx) => {
        const allotment = await tx.roomAllotment.findUnique({ where: { id } });
        if (!allotment) {
          throw new HttpError(404, 'Allotment not found');
        }
        await acquireSessionLock(tx, allotment.date, allotment.session);

        if (invigilatorId) {
          const teacher = await tx.teacher.findUnique({ where: { id: invigilatorId } });
          if (!teacher) {
            throw new HttpError(404, 'Selected invigilator not found');
          }
          const conflict = await tx.roomAllotment.findFirst({
            where: {
              date: allotment.date,
              session: allotment.session,
              invigilatorId,
              id: { not: id },
            },
            include: { room: true },
          });
          if (conflict) {
            throw new HttpError(
              409,
              `Invigilator ${teacher.name} is already assigned to Room ${conflict.room.roomNo} for ${allotment.date} ${allotment.session}`
            );
          }
        }

        const saved = await tx.roomAllotment.update({
          where: { id },
          data: { invigilatorId: invigilatorId || null },
          include: { seats: true },
        });

        await appendAuditLog(
          {
            actorId: req.auth!.userId,
            actorRole: req.auth!.role,
            action: 'ALLOTMENT_INVIGILATOR_UPDATED',
            entityType: 'RoomAllotment',
            entityId: id,
            details: { invigilatorId: invigilatorId || null },
            ipAddress: req.ip,
          },
          tx
        );

        return saved;
      });

      res.json(updated);
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  })
);

allotmentRouter.patch(
  '/:id/swap-seat',
  requirePerm('allotment', 'edit'),
  validateBody(swapSeatSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const { from, to } = req.body as z.infer<typeof swapSeatSchema>;

    const allotment = await prisma.roomAllotment.findUnique({
      where: { id },
      include: { room: true, seats: true },
    });
    if (!allotment) {
      res.status(404).json({ error: 'Allotment not found' });
      return;
    }

    const inBounds = (p: { row: number; col: number; benchSlot: number }) =>
      p.row >= 0 &&
      p.row < allotment.room.rows &&
      p.col >= 0 &&
      p.col < allotment.room.cols &&
      p.benchSlot >= 0 &&
      p.benchSlot < allotment.room.seatsPerBench;

    if (!inBounds(from) || !inBounds(to)) {
      res.status(400).json({ error: 'Seat coordinates are out of bounds for this room' });
      return;
    }

    const makeLabel = (r: number, c: number, slot: number) => {
      const base = `R${r + 1}-C${c + 1}`;
      return allotment.room.seatsPerBench === 2 ? `${base}-${slot === 0 ? 'A' : 'B'}` : base;
    };

    const seatA = allotment.seats.find(
      (s) => s.row === from.row && s.col === from.col && s.benchSlot === from.benchSlot
    );
    const seatB = allotment.seats.find(
      (s) => s.row === to.row && s.col === to.col && s.benchSlot === to.benchSlot
    );

    await prisma.$transaction(async (tx) => {
      if (seatA) {
        await tx.seatAllocation.update({
          where: { id: seatA.id },
          data: { row: -1, col: -1, benchSlot: -1 },
        });
      }
      if (seatB) {
        await tx.seatAllocation.update({
          where: { id: seatB.id },
          data: {
            row: from.row,
            col: from.col,
            benchSlot: from.benchSlot,
            seatLabel: makeLabel(from.row, from.col, from.benchSlot),
          },
        });
      }
      if (seatA) {
        await tx.seatAllocation.update({
          where: { id: seatA.id },
          data: {
            row: to.row,
            col: to.col,
            benchSlot: to.benchSlot,
            seatLabel: makeLabel(to.row, to.col, to.benchSlot),
          },
        });
      }

      await appendAuditLog(
        {
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          action: 'ALLOTMENT_SEAT_SWAPPED',
          entityType: 'RoomAllotment',
          entityId: id,
          details: { from, to },
          ipAddress: req.ip,
        },
        tx
      );
    });

    const updated = await prisma.roomAllotment.findUnique({
      where: { id },
      include: { seats: true },
    });
    res.json(updated);
  })
);

allotmentRouter.delete(
  '/:id',
  requirePerm('allotment', 'delete'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    await prisma.roomAllotment.delete({ where: { id } });

    await appendAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'ALLOTMENT_DELETED',
      entityType: 'RoomAllotment',
      entityId: id,
      ipAddress: req.ip,
    });

    res.json({ deleted: true });
  })
);
