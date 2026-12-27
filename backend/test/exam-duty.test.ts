import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createSessionSchema } from '../src/modules/exam-duty/exam-duty.schema.js';
import { campusDay } from '../src/common/campus-time.js';
import { createExamDutyService } from '../src/modules/exam-duty/exam-duty.service.js';
import { createExamDutyRepository } from '../src/modules/exam-duty/exam-duty.repository.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import type {
  ExamDutyRecord,
  ExamDutyRepository,
  ExamSessionRecord,
} from '../src/modules/exam-duty/exam-duty.repository.js';
import { saveWithNextNumber } from '../src/modules/number-taken.js';
import type { Access } from '../src/modules/auth/auth.service.js';

const FAC_1 = randomUUID();
const FAC_2 = randomUUID();
const FAC_3 = randomUUID();
const UNKNOWN_ROOM = 900;

function createMemoryExamDutyRepository(): {
  repo: ExamDutyRepository;
  sessions: ExamSessionRecord[];
  duties: ExamDutyRecord[];
  facultyOnLeave: Set<string>;
  /** How many duties each save held. */
  saves: number[];
} {
  const sessions: ExamSessionRecord[] = [];
  const duties: ExamDutyRecord[] = [];
  const saves: number[] = [];
  const facultyOnLeave = new Set<string>();

  const facultyList = [
    {
      id: FAC_1,
      employeeCode: 'JCET-CSE-001',
      firstName: 'Rohan',
      lastName: 'Sharma',
      departmentId: 1,
      department: { id: 1, code: 'CSE', name: 'Computer Science' },
      designation: { id: 1, name: 'Assistant Professor' },
    },
    {
      id: FAC_2,
      employeeCode: 'JCET-CSE-002',
      firstName: 'Pooja',
      lastName: 'Hegde',
      departmentId: 1,
      department: { id: 1, code: 'CSE', name: 'Computer Science' },
      designation: { id: 2, name: 'Associate Professor' },
    },
    {
      id: FAC_3,
      employeeCode: 'JCET-ECE-001',
      firstName: 'Vikram',
      lastName: 'Kulkarni',
      departmentId: 2,
      department: { id: 2, code: 'ECE', name: 'Electronics & Communication' },
      designation: { id: 1, name: 'Assistant Professor' },
    },
  ];

  const repo: ExamDutyRepository = {
    async findSessionById(id) {
      return sessions.find((s) => s.id === id) ?? null;
    },
    async listSessions() {
      return [...sessions];
    },
    async createSession(data) {
      const record: ExamSessionRecord = {
        id: randomUUID(),
        ...data,
        notes: data.notes ?? null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      sessions.push(record);
      return record;
    },
    async findDutyById(id) {
      const duty = duties.find((d) => d.id === id);
      return duty ? { ...duty } : null;
    },
    async listDuties(filters) {
      return duties.filter((d) => {
        if (filters.sessionId && d.sessionId !== filters.sessionId)
          return false;
        if (filters.facultyId && d.facultyId !== filters.facultyId)
          return false;
        if (filters.status && d.status !== filters.status) return false;
        if (
          filters.departmentId &&
          d.faculty?.departmentId !== filters.departmentId
        )
          return false;
        return true;
      });
    },
    async findDutyClash(facultyId, date, sessionTime, excludeId) {
      const dStr = date.toISOString().slice(0, 10);
      return (
        duties.find(
          (d) =>
            d.id !== excludeId &&
            d.facultyId === facultyId &&
            d.date.toISOString().slice(0, 10) === dStr &&
            d.sessionTime === sessionTime,
        ) ?? null
      );
    },
    async findRoomClash(roomId, date, sessionTime, excludeId) {
      const dStr = date.toISOString().slice(0, 10);
      return (
        duties.find(
          (d) =>
            d.id !== excludeId &&
            d.roomId === roomId &&
            d.date.toISOString().slice(0, 10) === dStr &&
            d.sessionTime === sessionTime,
        ) ?? null
      );
    },
    async roomsExist(roomIds) {
      return roomIds.every((id) => id < UNKNOWN_ROOM);
    },
    async createDuties(rows) {
      saves.push(rows.length);
      return rows.map((data) => {
        const faculty = facultyList.find((f) => f.id === data.facultyId);
        const record: ExamDutyRecord = {
          id: randomUUID(),
          sessionId: data.sessionId,
          date: data.date,
          sessionTime: data.sessionTime,
          reportingTime: data.reportingTime,
          roomId: data.roomId ?? null,
          room: data.roomId
            ? { id: data.roomId, name: `Hall ${data.roomId}` }
            : null,
          facultyId: data.facultyId,
          faculty: faculty
            ? {
                ...faculty,
                phone: '9876543210',
                email: `${faculty.employeeCode.toLowerCase()}@jcethbl.edu.in`,
              }
            : undefined,
          role: data.role,
          status: 'ASSIGNED',
          swapWithFacultyId: null,
          swapWithFaculty: null,
          swapReason: null,
          swapStatus: null,
          remarks: data.remarks ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        duties.push(record);
        return record;
      });
    },
    async updateSwap(before, data) {
      const duty = duties.find((d) => d.id === before.id);
      if (
        !duty ||
        duty.facultyId !== before.facultyId ||
        duty.status !== before.status ||
        duty.swapWithFacultyId !== before.swapWithFacultyId
      )
        return null;
      Object.assign(duty, data, { updatedAt: new Date() });
      const faculty = facultyList.find((f) => f.id === duty.facultyId)!;
      duty.faculty = {
        ...faculty,
        phone: '9876543210',
        email: `${faculty.employeeCode.toLowerCase()}@jcethbl.edu.in`,
      };
      return { ...duty };
    },
    async hasOtherHod(departmentId, employeeIds) {
      // FAC_2 is the only HOD, of department 1.
      return departmentId === 1 && !employeeIds.includes(FAC_2);
    },
    async countDutiesByFacultyInSession(sessionId) {
      const map = new Map<string, number>();
      for (const d of duties) {
        if (d.sessionId === sessionId) {
          map.set(d.facultyId, (map.get(d.facultyId) ?? 0) + 1);
        }
      }
      return map;
    },
    async findEligibleFaculty() {
      return [...facultyList];
    },
    async findFacultyById(id) {
      const faculty = facultyList.find((f) => f.id === id);
      return faculty
        ? { departmentId: faculty.departmentId, status: 'ACTIVE' }
        : null;
    },
    async findFacultyOnLeave() {
      return new Set(facultyOnLeave);
    },
  };

  return { repo, sessions, duties, facultyOnLeave, saves };
}

const adminAccess: Access = {
  scope: 'all',
  userId: randomUUID(),
  employeeId: null,
  departmentId: null,
};

const facultyAccess: Access = {
  scope: 'own',
  userId: randomUUID(),
  employeeId: FAC_1,
  departmentId: 1,
};

test('createSession allows Admin and stores exam session', async () => {
  const { repo } = createMemoryExamDutyRepository();
  const service = createExamDutyService(repo);

  const session = await service.createSession(adminAccess, {
    name: 'VTU Dec 2026 Examinations',
    academicYear: '2026-27',
    examType: 'VTU_SEMESTER',
    startDate: '2026-12-01',
    endDate: '2026-12-20',
  });

  assert.equal(session.name, 'VTU Dec 2026 Examinations');
  assert.equal(session.academicYear, '2026-27');
  const sessions = await service.listSessions(adminAccess);
  assert.equal(sessions.length, 1);
});

test('createDuty enforces leave checks and clash detection', async () => {
  const { repo, facultyOnLeave } = createMemoryExamDutyRepository();
  const service = createExamDutyService(repo);

  const session = await service.createSession(adminAccess, {
    name: 'IA-1 ODD Sem',
    academicYear: '2026-27',
    startDate: '2026-11-10',
    endDate: '2026-11-15',
  });

  // Assign duty to FAC_1
  const duty = await service.createDuty(adminAccess, {
    sessionId: session.id,
    date: '2026-11-10',
    sessionTime: 'MORNING',
    roomId: 101,
    facultyId: FAC_1,
  });
  assert.equal(duty.facultyId, FAC_1);

  // Attempt to assign same faculty to same session time -> should throw FACULTY_CLASH
  await assert.rejects(
    () =>
      service.createDuty(adminAccess, {
        sessionId: session.id,
        date: '2026-11-10',
        sessionTime: 'MORNING',
        roomId: 102,
        facultyId: FAC_1,
      }),
    { code: 'FACULTY_CLASH' },
  );

  // Attempt to book same room at same time -> should throw ROOM_CLASH
  await assert.rejects(
    () =>
      service.createDuty(adminAccess, {
        sessionId: session.id,
        date: '2026-11-10',
        sessionTime: 'MORNING',
        roomId: 101,
        facultyId: FAC_2,
      }),
    { code: 'ROOM_CLASH' },
  );

  // Faculty on leave -> should throw LEAVE_CLASH
  facultyOnLeave.add(FAC_3);
  await assert.rejects(
    () =>
      service.createDuty(adminAccess, {
        sessionId: session.id,
        date: '2026-11-10',
        sessionTime: 'MORNING',
        roomId: 103,
        facultyId: FAC_3,
      }),
    { code: 'LEAVE_CLASH' },
  );
});

test('exams end after they start, and duties stay inside them', async () => {
  const { repo } = createMemoryExamDutyRepository();
  const service = createExamDutyService(repo);
  const exam = {
    name: 'IA-2 ODD Sem',
    academicYear: '2026-27',
    startDate: '2027-01-04',
    endDate: '2027-01-16',
  };
  assert.equal(
    createSessionSchema.safeParse({ ...exam, endDate: '2027-01-03' }).success,
    false,
  );
  const { id: sessionId } = await service.createSession(adminAccess, exam);
  for (const date of ['2026-12-27', '2027-01-17']) {
    await assert.rejects(
      service.createDuty(adminAccess, { sessionId, date, facultyId: FAC_1 }),
      { status: 400 },
    );
    await assert.rejects(
      service.autoAllot(adminAccess, { sessionId, date, roomIds: [1] }),
      { status: 400 },
    );
  }

  // The reporting time follows the session unless one is given.
  const afternoon = {
    sessionId,
    date: '2027-01-16',
    sessionTime: 'AFTERNOON' as const,
  };
  const {
    duties: [duty],
  } = await service.autoAllot(adminAccess, { ...afternoon, roomIds: [1] });
  assert.equal(duty!.reportingTime, '01:30 PM');
  const typed = await service.createDuty(adminAccess, {
    ...afternoon,
    facultyId: FAC_3,
    reportingTime: '01:00 PM',
  });
  assert.equal(typed.reportingTime, '01:00 PM');
});

test('autoAllot equitably allocates duties to available faculty and skips faculty on leave', async () => {
  const { repo, facultyOnLeave } = createMemoryExamDutyRepository();
  const service = createExamDutyService(repo);

  const session = await service.createSession(adminAccess, {
    name: 'VTU Theory Exam',
    academicYear: '2026-27',
    startDate: '2026-12-05',
    endDate: '2026-12-15',
  });

  // Pre-assign FAC_1 so FAC_1 has 1 duty already
  await service.createDuty(adminAccess, {
    sessionId: session.id,
    date: '2026-12-05',
    sessionTime: 'MORNING',
    roomId: 201,
    facultyId: FAC_1,
  });

  // Set FAC_3 on leave for 2026-12-06
  facultyOnLeave.add(FAC_3);

  // Auto allot for 2026-12-06 MORNING for 1 room (202)
  // Eligible candidates: FAC_1 (count 1), FAC_2 (count 0), FAC_3 (on leave).
  // Fairness algorithm MUST pick FAC_2 first because FAC_2 has 0 duties!
  const result = await service.autoAllot(adminAccess, {
    sessionId: session.id,
    date: '2026-12-06',
    sessionTime: 'MORNING',
    roomIds: [202],
  });

  assert.equal(result.allottedCount, 1);
  assert.equal(result.duties[0]?.facultyId, FAC_2);
  assert.equal(result.duties[0]?.roomId, 202);
});

test('autoAllot refuses unknown rooms and saves every duty together', async () => {
  const { repo, duties, saves } = createMemoryExamDutyRepository();
  const service = createExamDutyService(repo);
  const session = await service.createSession(adminAccess, {
    name: 'Room check exam',
    academicYear: '2026-27',
    startDate: '2026-12-05',
    endDate: '2026-12-15',
  });
  const allot = (roomIds: number[]) =>
    service.autoAllot(adminAccess, {
      sessionId: session.id,
      date: '2026-12-07',
      roomIds,
    });

  await assert.rejects(allot([401, UNKNOWN_ROOM]), {
    status: 404,
    code: 'NOT_FOUND',
  });
  assert.equal(duties.length, 0);
  await assert.rejects(
    service.createDuty(adminAccess, {
      sessionId: session.id,
      date: '2026-12-07',
      facultyId: FAC_1,
      roomId: UNKNOWN_ROOM,
    }),
    { status: 404 },
  );

  // A room sent twice is staffed once.
  const result = await allot([401, 401, 402]);
  assert.deepEqual(
    result.duties.map(({ roomId }) => roomId),
    [401, 402],
  );
  assert.deepEqual(result.unallocatedRoomIds, []);
  assert.deepEqual(saves, [2]);
});

test('swap colleagues hold only names, codes and departments', async () => {
  const { repo } = createMemoryExamDutyRepository();
  const asked: unknown[] = [];
  const service = createExamDutyService({
    ...repo,
    async findEligibleFaculty(options) {
      asked.push(options);
      return repo.findEligibleFaculty(options);
    },
  });
  const [first] = await service.listSwapColleagues(facultyAccess);
  assert.deepEqual(asked, [{ excludeFacultyIds: [FAC_1] }]);
  assert.deepEqual(Object.keys(first!).sort(), [
    'department',
    'employeeCode',
    'id',
    'name',
  ]);
  assert.deepEqual(Object.keys(first!.department), ['code']);
});

/** Swaps are only for duties still to come. */
const dayFromNow = (days: number) =>
  new Date(campusDay().getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

test('swap workflow allows faculty to request swap and admin to approve', async () => {
  const { repo } = createMemoryExamDutyRepository();
  const service = createExamDutyService(repo);

  const session = await service.createSession(adminAccess, {
    name: 'VTU Exam',
    academicYear: '2026-27',
    startDate: dayFromNow(1),
    endDate: dayFromNow(10),
  });

  const duty = await service.createDuty(adminAccess, {
    sessionId: session.id,
    date: dayFromNow(1),
    sessionTime: 'MORNING',
    roomId: 301,
    facultyId: FAC_1,
  });

  // FAC_1 requests swap with FAC_2
  const swapRequested = await service.requestSwap(facultyAccess, duty.id, {
    swapWithFacultyId: FAC_2,
    reason: 'Family medical emergency',
  });

  assert.equal(swapRequested.status, 'SWAP_REQUESTED');
  assert.equal(swapRequested.swapWithFacultyId, FAC_2);

  // Admin approves swap
  const decided = await service.decideSwap(adminAccess, duty.id, {
    decision: 'APPROVED',
    remarks: 'Approved by Chief Superintendent',
  });

  assert.equal(decided.status, 'SWAPPED');
  assert.equal(decided.facultyId, FAC_2);

  // CSV export verifies roster
  const csv = await service.exportCsv(adminAccess, { sessionId: session.id });
  assert.ok(csv.includes('Date,Session Time,Reporting Time,Hall / Room'));
  assert.ok(csv.includes('JCET-CSE-002'));
});

test('an HOD cannot create, swap or decide exam duty of another department', async () => {
  const { repo } = createMemoryExamDutyRepository();
  const service = createExamDutyService(repo);
  const session = await service.createSession(adminAccess, {
    name: 'VTU Exam',
    academicYear: '2026-27',
    startDate: dayFromNow(1),
    endDate: dayFromNow(10),
  });
  const hod = (departmentId: number | null): Access => ({
    scope: 'department',
    userId: randomUUID(),
    employeeId: randomUUID(),
    departmentId,
  });
  const cseHod = hod(1);
  const eceHod = hod(2);
  const input = {
    sessionId: session.id,
    date: dayFromNow(1),
    sessionTime: 'MORNING' as const,
    facultyId: FAC_1,
  };
  for (const other of [eceHod, hod(null)])
    await assert.rejects(service.createDuty(other, input), { status: 403 });
  await assert.rejects(
    service.createDuty(cseHod, { ...input, facultyId: randomUUID() }),
    { status: 404 },
  );
  const duty = await service.createDuty(cseHod, input);

  const swap = { swapWithFacultyId: FAC_2, reason: 'Attending a wedding' };
  await assert.rejects(service.requestSwap(eceHod, duty.id, swap), {
    status: 403,
  });
  await service.requestSwap(facultyAccess, duty.id, swap);
  for (const decision of ['APPROVED', 'REJECTED'] as const)
    await assert.rejects(service.decideSwap(eceHod, duty.id, { decision }), {
      status: 403,
    });

  // Approving this would give the duty to another department's teacher.
  await service.requestSwap(facultyAccess, duty.id, {
    ...swap,
    swapWithFacultyId: FAC_3,
  });
  await assert.rejects(
    service.decideSwap(cseHod, duty.id, { decision: 'APPROVED' }),
    { status: 403 },
  );
  const rejected = await service.decideSwap(cseHod, duty.id, {
    decision: 'REJECTED',
  });
  assert.equal(rejected.status, 'ASSIGNED');
});

test('neither person in an exam duty swap may decide it', async () => {
  const { repo, duties } = createMemoryExamDutyRepository();
  const service = createExamDutyService(repo);
  const session = await service.createSession(adminAccess, {
    name: 'VTU Exam',
    academicYear: '2026-27',
    startDate: dayFromNow(1),
    endDate: dayFromNow(10),
  });
  const duty = await service.createDuty(adminAccess, {
    sessionId: session.id,
    date: dayFromNow(1),
    sessionTime: 'MORNING',
    facultyId: FAC_1,
  });
  await service.requestSwap(facultyAccess, duty.id, {
    swapWithFacultyId: FAC_2,
    reason: 'University meeting that morning',
  });
  for (const employeeId of [FAC_1, FAC_2])
    for (const scope of ['department', 'all'] as const)
      for (const decision of ['APPROVED', 'REJECTED'] as const)
        await assert.rejects(
          service.decideSwap(
            { scope, userId: randomUUID(), employeeId, departmentId: 1 },
            duty.id,
            { decision },
          ),
          { status: 403 },
        );
  assert.equal(duties[0]!.facultyId, FAC_1);

  // The Principal or HR Admin still can.
  const decided = await service.decideSwap(adminAccess, duty.id, {
    decision: 'APPROVED',
  });
  assert.equal(decided.facultyId, FAC_2);
});

test('a swap request reaches someone who can decide it', async () => {
  const { repo } = createMemoryExamDutyRepository();
  const approvers: [string, number | null][] = [];
  const service = createExamDutyService(repo, {
    async notifyEmployee() {},
    async notifyEmployees() {},
    async notifyUsers() {},
    async notifyRole(role, departmentId) {
      approvers.push([role, departmentId]);
    },
  });
  const session = await service.createSession(adminAccess, {
    name: 'VTU Exam',
    academicYear: '2026-27',
    startDate: dayFromNow(1),
    endDate: dayFromNow(10),
  });
  const swap = async (from: string, to: string, date: string) => {
    const duty = await service.createDuty(adminAccess, {
      sessionId: session.id,
      date,
      sessionTime: 'MORNING',
      facultyId: from,
    });
    await service.requestSwap({ ...facultyAccess, employeeId: from }, duty.id, {
      swapWithFacultyId: to,
      reason: 'University meeting that morning',
    });
  };
  // FAC_2 is the only HOD, so they cannot decide a swap they are part of.
  await swap(FAC_2, FAC_1, dayFromNow(1));
  // A colleague in another department is beyond the HOD.
  await swap(FAC_1, FAC_3, dayFromNow(2));
  assert.deepEqual(approvers, [
    ['Principal', null],
    ['Principal', null],
  ]);

  repo.hasOtherHod = async () => true;
  await swap(FAC_1, FAC_2, dayFromNow(3));
  assert.deepEqual(approvers.at(-1), ['HOD', 1]);
});

test('a swap decided from an out-of-date view is refused', async () => {
  const { repo, duties } = createMemoryExamDutyRepository();
  const service = createExamDutyService(repo);
  const session = await service.createSession(adminAccess, {
    name: 'VTU Exam',
    academicYear: '2026-27',
    startDate: dayFromNow(1),
    endDate: dayFromNow(10),
  });
  const duty = await service.createDuty(adminAccess, {
    sessionId: session.id,
    date: dayFromNow(1),
    sessionTime: 'MORNING',
    facultyId: FAC_1,
  });
  await service.requestSwap(facultyAccess, duty.id, {
    swapWithFacultyId: FAC_2,
    reason: 'University meeting that morning',
  });
  const seen = (await repo.findDutyById(duty.id))!;
  repo.findDutyById = async () => seen;
  await service.decideSwap(adminAccess, duty.id, { decision: 'REJECTED' });
  await assert.rejects(
    service.decideSwap(adminAccess, duty.id, { decision: 'APPROVED' }),
    { status: 409 },
  );
  assert.equal(duties[0]!.facultyId, FAC_1);
});

test('a colleague given another duty meanwhile is a clash, not a crash', async () => {
  const repo = createExamDutyRepository({
    async $transaction() {
      throw Object.assign(new Error('unique'), { code: 'P2002' });
    },
  } as unknown as PrismaClient);
  await assert.rejects(
    repo.updateSwap(
      {
        id: randomUUID(),
        facultyId: FAC_1,
        status: 'SWAP_REQUESTED',
        swapWithFacultyId: FAC_2,
      },
      { facultyId: FAC_2, status: 'SWAPPED' },
      { actorUserId: null, action: 'exam_duty.swap_approve' },
    ),
    { status: 409, code: 'TARGET_DUTY_CLASH' },
  );
});

test('a number taken by someone else is replaced by the next one', async () => {
  const taken = Object.assign(new Error('unique'), { code: 'P2002' });
  let tries = 0;
  const save = (failures: number) => {
    tries = 0;
    return saveWithNextNumber(async () => {
      tries += 1;
      if (tries <= failures) throw taken;
      return tries;
    });
  };
  assert.equal(await save(2), 3);
  await assert.rejects(save(3), { status: 409 });
  await assert.rejects(
    saveWithNextNumber(async () => {
      throw new Error('offline');
    }),
    /offline/,
  );
});
