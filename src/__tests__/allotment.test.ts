import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

process.env.JWT_SECRET = 'test-secret-key-minimum-16-chars';

const mockTx = {
  $executeRaw: vi.fn(),
  room: { findUnique: vi.fn() },
  exam: { findMany: vi.fn() },
  teacher: { findUnique: vi.fn() },
  roomAllotment: {
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
    create: vi.fn(),
  },
  seatAllocation: {
    findFirst: vi.fn(),
  },
  auditLog: { create: vi.fn() },
};

const mockPrisma = {
  $queryRaw: vi.fn(),
  $transaction: vi.fn(async (cb: (tx: typeof mockTx) => unknown) => cb(mockTx)),
  user: { findUnique: vi.fn() },
  rolePermission: { findUnique: vi.fn() },
};

vi.mock('../lib/prisma.js', () => ({ prisma: mockPrisma }));

let app: typeof import('../app.js').app;
let signToken: typeof import('../middleware/auth.js').signToken;

beforeAll(async () => {
  ({ app } = await import('../app.js'));
  ({ signToken } = await import('../middleware/auth.js'));
});

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue({
    id: 'adm1',
    role: 'Admin',
    status: 'Active',
    tokenVersion: 0,
  });
  mockPrisma.rolePermission.findUnique.mockResolvedValue({
    canView: true,
    canCreate: true,
    canEdit: true,
    canDelete: true,
  });
});

describe('EHMS Allotment Integrity API', () => {
  it('rejects out-of-bounds seat coordinates with 400', async () => {
    const token = signToken({ userId: 'adm1', role: 'Admin', tokenVersion: 0 });
    mockTx.room.findUnique.mockResolvedValueOnce({
      id: 'r1',
      roomNo: 'A-101',
      rows: 2,
      cols: 2,
      seatsPerBench: 2,
    });

    const res = await request(app)
      .post('/api/allotments/room')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-12-10',
        session: 'FN',
        roomId: 'r1',
        seats: [
          { seatLabel: 'R5-C1-A', row: 4, col: 0, benchSlot: 0, studentId: 's1', classId: 'c1' },
        ],
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('out of bounds');
  });

  it('rejects cross-hall duplicate student in the same session with 409', async () => {
    const token = signToken({ userId: 'adm1', role: 'Admin', tokenVersion: 0 });
    mockTx.room.findUnique.mockResolvedValueOnce({
      id: 'r2',
      roomNo: 'A-102',
      rows: 2,
      cols: 2,
      seatsPerBench: 2,
    });
    mockTx.seatAllocation.findFirst.mockResolvedValueOnce({
      student: { registerNo: '23CS101' },
      allotment: { room: { roomNo: 'A-101' } },
    });

    const res = await request(app)
      .post('/api/allotments/room')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-12-10',
        session: 'FN',
        roomId: 'r2',
        seats: [
          { seatLabel: 'R1-C1-A', row: 0, col: 0, benchSlot: 0, studentId: 's1', classId: 'c1' },
        ],
      });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('already seated in Room A-101');
  });

  it('rejects invigilator double-booking in the same session with 409', async () => {
    const token = signToken({ userId: 'adm1', role: 'Admin', tokenVersion: 0 });
    mockTx.room.findUnique.mockResolvedValueOnce({
      id: 'r2',
      roomNo: 'A-102',
      rows: 2,
      cols: 2,
      seatsPerBench: 2,
    });
    mockTx.teacher.findUnique.mockResolvedValueOnce({ id: 't1', name: 'Prof. Kumar' });
    mockTx.roomAllotment.findFirst.mockResolvedValueOnce({
      room: { roomNo: 'A-101' },
    });

    const res = await request(app)
      .post('/api/allotments/room')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-12-10',
        session: 'FN',
        roomId: 'r2',
        invigilatorId: 't1',
        seats: [],
      });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('already assigned to Room A-101');
  });

  it('POST /api/allotments/session blocks duplicate student across rooms in same session (409)', async () => {
    const token = signToken({ userId: 'adm1', role: 'Admin', tokenVersion: 0 });
    mockTx.room.findUnique
      .mockResolvedValueOnce({ id: 'r1', roomNo: 'A-101', rows: 2, cols: 2, seatsPerBench: 2 })
      .mockResolvedValueOnce({ id: 'r2', roomNo: 'A-102', rows: 2, cols: 2, seatsPerBench: 2 });

    const res = await request(app)
      .post('/api/allotments/session')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-12-10',
        session: 'FN',
        allotments: [
          {
            roomId: 'r1',
            seats: [{ seatLabel: 'R1-C1-A', row: 0, col: 0, benchSlot: 0, studentId: 's1', classId: 'c1' }],
          },
          {
            roomId: 'r2',
            seats: [{ seatLabel: 'R1-C1-A', row: 0, col: 0, benchSlot: 0, studentId: 's1', classId: 'c1' }],
          },
        ],
      });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('multiple halls');
  });
});
