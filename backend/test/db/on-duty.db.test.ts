import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { Access } from '../../src/modules/auth/auth.service.js';
import {
  createOnDutyRepository,
  type OnDutyRepository,
} from '../../src/modules/on-duty/on-duty.repository.js';
import { createAcademicCalendarRepository } from '../../src/modules/academic-calendar/academic-calendar.repository.js';
import { createAcademicCalendarService } from '../../src/modules/academic-calendar/academic-calendar.service.js';
import { createOnDutyService } from '../../src/modules/on-duty/on-duty.service.js';
import { startTestApp } from './helpers.js';

let app: Awaited<ReturnType<typeof startTestApp>>;
let faculty: Access;
let hod: Access;
let principal: Access;
let repository: OnDutyRepository;

let yearId: string;
before(async () => {
  app = await startTestApp();
  const suffix = randomUUID().slice(0, 8).toUpperCase();
  const cseId = await app.department('CSE');
  const teacher = await app.person({
    key: `duty-teacher-${suffix}`,
    code: `OD-T-${suffix}`,
    department: 'CSE',
    role: 'Faculty',
  });
  const deptHead = await app.person({
    key: `duty-hod-${suffix}`,
    code: `OD-H-${suffix}`,
    department: 'CSE',
    role: 'HOD',
  });
  const reviewer = await app.person({
    key: `duty-reviewer-${suffix}`,
    code: `OD-P-${suffix}`,
    department: 'CSE',
    role: 'Principal',
  });
  faculty = {
    scope: 'own',
    userId: (
      await app.prisma.user.findUniqueOrThrow({
        where: { employeeId: teacher.id },
      })
    ).id,
    employeeId: teacher.id,
    departmentId: cseId,
  };
  hod = {
    scope: 'department',
    userId: (
      await app.prisma.user.findUniqueOrThrow({
        where: { employeeId: deptHead.id },
      })
    ).id,
    employeeId: deptHead.id,
    departmentId: cseId,
  };
  principal = {
    scope: 'all',
    userId: (
      await app.prisma.user.findUniqueOrThrow({
        where: { employeeId: reviewer.id },
      })
    ).id,
    employeeId: reviewer.id,
    departmentId: null,
  };
  repository = createOnDutyRepository(app.prisma);
  // On Duty is counted per semester.
  ({ id: yearId } = await app.prisma.academicYear.create({
    data: {
      name: `on-duty ${suffix}`,
      startDate: new Date('2026-07-01'),
      endDate: new Date('2027-06-30'),
      semesters: {
        create: {
          name: 'Odd 2026',
          startDate: new Date('2026-07-01'),
          endDate: new Date('2026-12-31'),
        },
      },
    },
  }));
});

after(async () => {
  await app?.prisma.academicYear.delete({ where: { id: yearId } });
  await app?.stop();
});

const application = {
  category: 'EXTERNAL_EXAMINER' as const,
  title: 'Disposable On-Duty assessment',
  description: 'Conducting practical assessments at the test campus',
  venue: 'Test campus',
  startDate: '2026-11-16',
  endDate: '2026-11-18',
};

test('a failed attendance upsert rolls back approval and preceding credits', async () => {
  const service = createOnDutyService(repository);
  const created = await service.apply(faculty, application);
  const request = await service.review(hod, created.id, {
    decision: 'RECOMMEND',
  });
  const simulatedFailure = createOnDutyService({
    ...repository,
    transition(id, status, update, attendance) {
      assert.ok(attendance);
      return repository.transition(id, status, update, {
        ...attendance,
        // The second upsert encounters an invalid test date after the first one ran.
        dates: [attendance.dates[0]!, new Date(NaN)],
      });
    },
  });
  const attendance = () =>
    app.prisma.attendance.findMany({
      where: { employeeId: request.employeeId },
      orderBy: { date: 'asc' },
    });

  await assert.rejects(
    simulatedFailure.review(principal, request.id, { decision: 'APPROVE' }),
    /Invalid Date/,
  );
  assert.equal((await repository.findById(request.id))?.status, 'RECOMMENDED');
  assert.deepEqual(await attendance(), []);

  const approved = await service.review(principal, request.id, {
    decision: 'APPROVE',
  });
  assert.equal(approved.status, 'APPROVED');
  assert.deepEqual(
    (await attendance()).map(({ date, status }) => [
      date.toISOString().slice(0, 10),
      status,
    ]),
    ['2026-11-16', '2026-11-17', '2026-11-18'].map((date) => [date, 'ON_DUTY']),
  );
});

test('a holiday for other staff counts the same at application and approval', async () => {
  const year = await app.prisma.academicYear.create({
    data: {
      name: `OD-${randomUUID().slice(0, 8)}`,
      startDate: new Date('2026-08-01'),
      endDate: new Date('2027-07-31'),
    },
  });
  await app.prisma.calendarDay.create({
    data: {
      date: new Date('2026-12-01'),
      academicYearId: year.id,
      dayType: 'PUBLIC_HOLIDAY',
      isWorkingDay: false,
      appliesToEmployeeType: 'NON_TEACHING',
    },
  });
  const service = createOnDutyService(
    repository,
    undefined,
    createAcademicCalendarService(createAcademicCalendarRepository(app.prisma)),
  );
  const request = await service.apply(faculty, {
    ...application,
    startDate: '2026-12-01',
    endDate: '2026-12-02',
  });
  assert.equal(request.totalDays, 2);
  await service.review(hod, request.id, { decision: 'RECOMMEND' });
  await service.review(principal, request.id, { decision: 'APPROVE' });
  assert.equal(
    await app.prisma.attendance.count({
      where: {
        employeeId: request.employeeId,
        date: { gte: request.startDate, lte: request.endDate },
        status: 'ON_DUTY',
      },
    }),
    2,
  );
});

test('review and cancellation compete for one persisted decision', async () => {
  const service = createOnDutyService(repository);
  const request = await service.apply(faculty, {
    ...application,
    startDate: '2026-11-23',
    endDate: '2026-11-23',
  });
  const decisions = await Promise.allSettled([
    service.review(principal, request.id, { decision: 'APPROVE' }),
    service.cancel(faculty, request.id),
  ]);
  assert.equal(
    decisions.filter((decision) => decision.status === 'fulfilled').length,
    1,
  );
  const failure = decisions.find((decision) => decision.status === 'rejected');
  assert.equal(failure?.reason.code, 'CONFLICT', String(failure?.reason));
  const persisted = await repository.findById(request.id);
  assert.ok(
    persisted?.status === 'APPROVED' || persisted?.status === 'CANCELLED',
  );
  const credited = await app.prisma.attendance.count({
    where: { employeeId: request.employeeId, date: request.startDate },
  });
  assert.equal(credited, persisted.status === 'APPROVED' ? 1 : 0);
});
