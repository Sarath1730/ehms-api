import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import request from 'supertest';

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
  appSettings: { findUnique: vi.fn(), upsert: vi.fn() },
  teacher: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  classGroup: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  subject: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  student: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  roomType: { findFirst: vi.fn(), create: vi.fn() },
  room: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  exam: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  roomAllotment: { count: vi.fn(), findMany: vi.fn() },
  seatAllocation: { count: vi.fn(), findMany: vi.fn() },
  auditLog: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
};

vi.mock('../lib/prisma.js', () => ({ prisma: mockPrisma }));

let app: typeof import('../app.js').app;
let signToken: typeof import('../middleware/auth.js').signToken;
let adminToken = '';

beforeAll(async () => {
  ({ app } = await import('../app.js'));
  ({ signToken } = await import('../middleware/auth.js'));
  adminToken = signToken({ userId: 'adm1', role: 'Admin', tokenVersion: 0 });
});

beforeEach(() => {
  vi.resetAllMocks();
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

describe('EHMS Core Module Regression Tests', () => {
  it('Teachers: creates teacher (201) and blocks delete when assigned to allotment (409)', async () => {
    mockPrisma.teacher.findFirst.mockResolvedValueOnce(null);
    mockPrisma.teacher.create.mockResolvedValueOnce({
      id: 't1',
      employeeId: 'FAC-101',
      name: 'Prof. Kumar',
      department: 'CSE',
      designation: 'AP',
      email: 'k@c.edu',
      phone: '999',
    });

    const created = await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ employeeId: 'FAC-101', name: 'Prof. Kumar', department: 'CSE' });
    expect(created.status).toBe(201);

    mockPrisma.roomAllotment.count.mockResolvedValueOnce(2);
    const del = await request(app)
      .delete('/api/teachers/t1')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(409);
  });

  it('Classes & Subjects: blocks duplicate class (409) and subject delete when exam exists (409)', async () => {
    mockPrisma.classGroup.findFirst.mockResolvedValueOnce({ id: 'c1', name: 'III CS A' });
    const dupClass = await request(app)
      .post('/api/classes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'III CS A', department: 'CS', year: 'III Year', section: 'A' });
    expect(dupClass.status).toBe(409);

    mockPrisma.exam.count.mockResolvedValueOnce(1);
    const delSub = await request(app)
      .delete('/api/subjects/sub1')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delSub.status).toBe(409);
  });

  it('Students: supports backward-compatible GET /api/students and paginated ?page=1', async () => {
    mockPrisma.student.findMany.mockResolvedValueOnce([{ id: 's1', registerNo: '23CS01', name: 'Asha' }]);
    const plainRes = await request(app)
      .get('/api/students')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(plainRes.status).toBe(200);
    expect(Array.isArray(plainRes.body)).toBe(true);

    mockPrisma.student.findMany.mockResolvedValueOnce([{ id: 's1', registerNo: '23CS01', name: 'Asha' }]);
    mockPrisma.student.count.mockResolvedValueOnce(12);
    const pagedRes = await request(app)
      .get('/api/students?page=1&limit=5')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pagedRes.status).toBe(200);
    expect(pagedRes.body.total).toBe(12);
    expect(pagedRes.body.totalPages).toBe(3);
  });

  it('Exams: detects same-class/date/session clash (409)', async () => {
    mockPrisma.exam.findFirst.mockResolvedValueOnce({ id: 'e1' });
    const clashRes = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'OS Exam',
        date: '2026-12-10',
        session: 'FN',
        startTime: '09:30',
        endTime: '12:30',
        subjectId: 'sub1',
        classId: 'c1',
      });
    expect(clashRes.status).toBe(409);
  });

  it('Users & Auth: generates one-time temporaryPassword with mustChangePassword and clears it on change-password', async () => {
    mockPrisma.user.findUnique
      .mockResolvedValueOnce({ id: 'adm1', role: 'Admin', status: 'Active', tokenVersion: 0 }) // requireAuth
      .mockResolvedValueOnce(null); // duplicate email check
    mockPrisma.user.create.mockResolvedValueOnce({
      id: 'u-new',
      name: 'New Staff',
      email: 'newstaff@college.edu',
      role: 'Staff',
      status: 'Active',
      mustChangePassword: true,
    });

    const createRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'New Staff', email: 'newstaff@college.edu', role: 'Staff' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.mustChangePassword).toBe(true);
    expect(typeof createRes.body.temporaryPassword).toBe('string');
    expect(createRes.body.temporaryPassword.length).toBeGreaterThanOrEqual(8);

    const oldHash = await bcrypt.hash(createRes.body.temporaryPassword, 10);
    const staffToken = signToken({ userId: 'u-new', role: 'Staff', tokenVersion: 0 });
    mockPrisma.user.findUnique.mockImplementation(async () => ({
      id: 'u-new',
      role: 'Staff',
      status: 'Active',
      tokenVersion: 0,
      passwordHash: oldHash,
    }));
    mockPrisma.user.update.mockResolvedValueOnce({
      id: 'u-new',
      role: 'Staff',
      tokenVersion: 1,
      mustChangePassword: false,
    });

    const chgRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        currentPassword: createRes.body.temporaryPassword,
        newPassword: 'NewSecurePassword123',
      });
    expect(chgRes.status).toBe(200);
    expect(chgRes.body.mustChangePassword).toBe(false);
    expect(typeof chgRes.body.token).toBe('string');
  });

  it('Students Excel Import: creates missing class from Dept+Year, skips duplicates, returns summary', async () => {
    const mockTx = {
      classGroup: {
        findMany: vi.fn().mockResolvedValueOnce([]),
        create: vi.fn().mockResolvedValueOnce({
          id: 'cls-new',
          name: 'III Year Computer Science - A',
          department: 'Computer Science',
          year: 'III Year',
          section: 'A',
        }),
      },
      student: {
        findMany: vi.fn().mockResolvedValueOnce([{ registerNo: '23CS100' }]),
        create: vi.fn().mockResolvedValueOnce({
          id: 'stu-1',
          registerNo: '23CS101',
          name: 'Aravind',
          classId: 'cls-new',
          email: 'a@college.edu',
        }),
      },
      auditLog: { create: vi.fn() },
    };
    mockPrisma.$transaction.mockImplementationOnce(async (cb: (tx: typeof mockTx) => unknown) => cb(mockTx));

    const res = await request(app)
      .post('/api/students/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rows: [
          {
            registerNo: '23CS100', // already exists in DB -> skipped
            name: 'Existing Student',
            email: '',
            department: 'Computer Science',
            year: 'III Year',
            section: 'A',
          },
          {
            registerNo: '23CS101',
            name: 'Aravind',
            email: 'a@college.edu',
            department: 'Computer Science',
            year: 'III Year',
            section: 'A',
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.addedCount).toBe(1);
    expect(res.body.skippedCount).toBe(1);
    expect(res.body.createdClassesCount).toBe(1);
    expect(res.body.students[0].registerNo).toBe('23CS101');
  });

  it('Teachers & Subjects Excel Import: skips duplicates and imports valid rows', async () => {
    const mockTxTeachers = {
      teacher: {
        findMany: vi.fn().mockResolvedValueOnce([{ employeeId: 'FAC-100' }]),
        create: vi.fn().mockResolvedValueOnce({
          id: 't-new',
          employeeId: 'FAC-101',
          name: 'Prof. Arun',
          department: 'CSE',
          designation: 'Assistant Professor',
          email: 'a@c.edu',
          phone: '999',
        }),
      },
      auditLog: { create: vi.fn() },
    };
    mockPrisma.$transaction.mockImplementationOnce(async (cb: (tx: typeof mockTxTeachers) => unknown) => cb(mockTxTeachers));

    const tRes = await request(app)
      .post('/api/teachers/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rows: [
          { employeeId: 'FAC-100', name: 'Existing', department: 'CSE' },
          { employeeId: 'FAC-101', name: 'Prof. Arun', department: 'CSE', email: 'a@c.edu', phone: '999' },
        ],
      });
    expect(tRes.status).toBe(201);
    expect(tRes.body.addedCount).toBe(1);
    expect(tRes.body.skippedCount).toBe(1);

    const mockTxSubjects = {
      classGroup: {
        findMany: vi.fn().mockResolvedValueOnce([]),
        create: vi.fn().mockResolvedValueOnce({
          id: 'cls-sub',
          name: 'III Year CSE - A',
          department: 'CSE',
          year: 'III Year',
          section: 'A',
        }),
      },
      subject: {
        findMany: vi.fn().mockResolvedValueOnce([{ code: 'CS300' }]),
        create: vi.fn().mockResolvedValueOnce({
          id: 'sub-new',
          code: 'CS301',
          name: 'Operating Systems',
          department: 'CSE',
          classId: 'cls-sub',
        }),
      },
      auditLog: { create: vi.fn() },
    };
    mockPrisma.$transaction.mockImplementationOnce(async (cb: (tx: typeof mockTxSubjects) => unknown) => cb(mockTxSubjects));

    const sRes = await request(app)
      .post('/api/subjects/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rows: [
          { code: 'CS300', name: 'Dup Sub', department: 'CSE', year: 'III Year' },
          { code: 'CS301', name: 'Operating Systems', department: 'CSE', year: 'III Year' },
        ],
      });
    expect(sRes.status).toBe(201);
    expect(sRes.body.addedCount).toBe(1);
    expect(sRes.body.skippedCount).toBe(1);
    expect(sRes.body.createdClassesCount).toBe(1);
  });
});
