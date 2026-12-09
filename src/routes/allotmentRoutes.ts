import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requirePerm } from '../middleware/auth.js';

export const allotmentRouter = Router();
allotmentRouter.use(requireAuth);

interface SeatPayload {
  seatLabel: string;
  row: number;
  col: number;
  benchSlot: number;
  studentId: string;
  examId?: string;
  classId: string;
  subjectId?: string;
}

// Save manual allotment for a single room in a date/session
allotmentRouter.post('/room', requirePerm('allotment', 'create'), async (req, res) => {
  const { date, session, roomId, invigilatorId, seats } = req.body as {
    date: string;
    session: string;
    roomId: string;
    invigilatorId?: string;
    seats: SeatPayload[];
  };

  const saved = await prisma.$transaction(async (tx) => {
    await tx.roomAllotment.deleteMany({ where: { date, session, roomId } });
    return tx.roomAllotment.create({
      data: {
        date,
        session,
        roomId,
        invigilatorId: invigilatorId || null,
        seats: {
          create: seats.map((s) => ({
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
  });

  res.status(201).json(saved);
});

// Save auto-generated session allotments (replaces all allotments for date + session)
allotmentRouter.post('/session', requirePerm('allotment', 'create'), async (req, res) => {
  const { date, session, allotments } = req.body as {
    date: string;
    session: string;
    allotments: Array<{
      roomId: string;
      invigilatorId?: string;
      seats: SeatPayload[];
    }>;
  };

  const createdList = await prisma.$transaction(async (tx) => {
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
    return results;
  });

  res.status(201).json(createdList);
});

allotmentRouter.patch('/:id/invigilator', requirePerm('allotment', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const { invigilatorId } = req.body as { invigilatorId?: string };
  const updated = await prisma.roomAllotment.update({
    where: { id },
    data: { invigilatorId: invigilatorId || null },
    include: { seats: true },
  });
  res.json(updated);
});

allotmentRouter.patch('/:id/swap-seat', requirePerm('allotment', 'edit'), async (req, res) => {
  const id = String(req.params.id);
  const { from, to } = req.body as {
    from: { row: number; col: number; benchSlot: number };
    to: { row: number; col: number; benchSlot: number };
  };

  const allotment = await prisma.roomAllotment.findUnique({
    where: { id },
    include: { room: true, seats: true },
  });
  if (!allotment) {
    res.status(404).json({ error: 'Allotment not found' });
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
  });

  const updated = await prisma.roomAllotment.findUnique({
    where: { id },
    include: { seats: true },
  });
  res.json(updated);
});

allotmentRouter.delete('/:id', requirePerm('allotment', 'delete'), async (req, res) => {
  const id = String(req.params.id);
  await prisma.roomAllotment.delete({ where: { id } });
  res.json({ deleted: true });
});
