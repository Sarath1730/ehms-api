import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

// Ensure JWT_SECRET is set before importing app/auth middleware
process.env.JWT_SECRET = 'test-secret-key-minimum-16-chars';

const mockPrisma = {
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  user: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  rolePermission: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    upsert: vi.fn(),
  },
  appSettings: {
    findUnique: vi.fn(),
  },
  student: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
  },
  teacher: { findMany: vi.fn() },
  classGroup: { findMany: vi.fn() },
  subject: { findMany: vi.fn() },
  roomType: { findMany: vi.fn() },
  room: { findMany: vi.fn() },
  exam: { findMany: vi.fn() },
  roomAllotment: { findMany: vi.fn() },
  seatAllocation: { findMany: vi.fn() },
  auditLog: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
};

vi.mock('../lib/prisma.js', () => ({ prisma: mockPrisma }));

let app: typeof import('../app.js').app;
let signToken: typeof import('../middleware/auth.js').signToken;

beforeAll(async () => {
  ({ app } = await import('../app.js'));
  ({ signToken } = await import('../middleware/auth.js'));
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe('EHMS API Security, Auth & RBAC', () => {
  it('GET /api/health returns 200 when database responds', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }]);
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.database).toBe('connected');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('POST /api/auth/register blocks Admin self-registration with 403 and short passwords with 400', async () => {
    const shortRes = await request(app).post('/api/auth/register').send({
      name: 'Test',
      email: 't@college.edu',
      password: '123',
      role: 'Staff',
    });
    expect(shortRes.status).toBe(400);

    mockPrisma.user.findUnique.mockResolvedValueOnce(null);
    const adminRes = await request(app).post('/api/auth/register').send({
      name: 'Hacker',
      email: 'hack@college.edu',
      password: 'password123',
      role: 'Admin',
    });
    expect(adminRes.status).toBe(403);
  });

  it('rejects revoked JWT when tokenVersion mismatches', async () => {
    const staleToken = signToken({ userId: 'u1', role: 'Staff', tokenVersion: 0 });
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: 'u1',
      role: 'Staff',
      status: 'Active',
      tokenVersion: 1,
    });

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${staleToken}`);
    expect(res.status).toBe(401);
  });

  it('blocks non-Admin with users.edit from escalating a user to Admin', async () => {
    const staffToken = signToken({ userId: 'staff1', role: 'Exam Cell', tokenVersion: 0 });
    mockPrisma.user.findUnique.mockImplementation(async ({ where }: { where: { id?: string } }) => {
      if (where.id === 'staff1') {
        return { id: 'staff1', role: 'Exam Cell', status: 'Active', tokenVersion: 0 };
      }
      if (where.id === 'u2') {
        return { id: 'u2', role: 'Staff', status: 'Active' };
      }
      return null;
    });
    mockPrisma.rolePermission.findUnique.mockResolvedValueOnce({ canEdit: true });

    const res = await request(app)
      .put('/api/users/u2')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ name: 'Target', email: 'u2@college.edu', role: 'Admin', status: 'Active' });

    expect(res.status).toBe(403);
    expect(res.body.error).toContain('Admin');
  });

  it('filters /api/bootstrap by RolePermission for Invigilator', async () => {
    const invigToken = signToken({ userId: 'inv1', role: 'Invigilator', tokenVersion: 0 });
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: 'inv1',
      role: 'Invigilator',
      status: 'Active',
      tokenVersion: 0,
    });
    mockPrisma.rolePermission.findMany.mockResolvedValueOnce([
      { role: 'Invigilator', module: 'dashboard', canView: true, canCreate: false, canEdit: false, canDelete: false },
      { role: 'Invigilator', module: 'allotment', canView: true, canCreate: false, canEdit: false, canDelete: false },
      { role: 'Invigilator', module: 'teachers', canView: false, canCreate: false, canEdit: false, canDelete: false },
      { role: 'Invigilator', module: 'students', canView: false, canCreate: false, canEdit: false, canDelete: false },
    ]);
    mockPrisma.appSettings.findUnique.mockResolvedValueOnce(null);
    mockPrisma.roomAllotment.findMany.mockResolvedValueOnce([]);
    mockPrisma.user.findMany.mockResolvedValueOnce([
      { id: 'inv1', name: 'Invig User', email: 'i@college.edu', role: 'Invigilator', status: 'Active' },
    ]);

    const res = await request(app)
      .get('/api/bootstrap')
      .set('Authorization', `Bearer ${invigToken}`);

    expect(res.status).toBe(200);
    expect(res.body.teachers).toEqual([]);
    expect(res.body.students).toEqual([]);
    expect(mockPrisma.teacher.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.student.findMany).not.toHaveBeenCalled();
  });

  it('GET /api/public/find-hall omits student.id and invigilatorName', async () => {
    mockPrisma.appSettings.findUnique.mockResolvedValueOnce({ collegeName: 'SRM Test' });
    mockPrisma.student.findFirst.mockResolvedValueOnce({
      id: 'stu-secret-id',
      registerNo: '23CS101',
      name: 'Aravind',
      classGroup: { name: 'III CS A', department: 'CS' },
    });
    mockPrisma.seatAllocation.findMany.mockResolvedValueOnce([
      {
        seatLabel: 'R1-C1-A',
        allotment: { date: '2026-12-10', session: 'FN', room: { roomNo: 'A-101', building: 'Main' } },
        exam: { startTime: '09:30', endTime: '12:30' },
        subject: { code: 'CS301', name: 'OS' },
      },
    ]);

    const res = await request(app).get('/api/public/find-hall?reg=23CS101');
    expect(res.status).toBe(200);
    expect(res.body.student.id).toBeUndefined();
    expect(res.body.allotments[0].invigilatorName).toBeUndefined();
    expect(res.body.allotments[0].roomNo).toBe('A-101');
  });

  it('validates payloads with zod (returns structured 400 details)', async () => {
    const admToken = signToken({ userId: 'adm1', role: 'Admin', tokenVersion: 0 });
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: 'adm1',
      role: 'Admin',
      status: 'Active',
      tokenVersion: 0,
    });
    mockPrisma.rolePermission.findUnique.mockResolvedValueOnce({ canCreate: true });

    const res = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${admToken}`)
      .send({ roomNo: '', building: 'Main', roomTypeId: 'rt1', rows: 0, cols: 4, seatsPerBench: 3 });

    expect(res.status).toBe(400);
    expect(Array.isArray(res.body.details)).toBe(true);
  });

  it('enforces append-only AuditLog (Admin-only GET, no DELETE/PATCH routes)', async () => {
    const staffToken = signToken({ userId: 'st1', role: 'Staff', tokenVersion: 0 });
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: 'st1',
      role: 'Staff',
      status: 'Active',
      tokenVersion: 0,
    });
    mockPrisma.rolePermission.findUnique.mockResolvedValueOnce({ canView: true });

    const denied = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${staffToken}`);
    expect(denied.status).toBe(403);

    const delAttempt = await request(app)
      .delete('/api/audit-logs/log-1')
      .set('Authorization', `Bearer ${staffToken}`);
    expect(delAttempt.status).toBe(404);
  });
});
