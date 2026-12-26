import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { campusDay } from '../../src/common/campus-time.js';
import { startTestApp } from './helpers.js';
import { createReportsRepository } from '../../src/modules/reports/reports.repository.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
before(async () => {
  t = await startTestApp();
});
after(async () => {
  await t.stop();
});

test('reports use recorded values, period spans and uncovered dated classes within their scope', async () => {
  const p = t.prisma;
  const dept = await p.department.create({
    data: { code: 'RPT', name: 'Report test department' },
  });
  const designation = await p.designation.create({
    data: { name: 'Report test teacher', category: 'TEACHING', level: 99 },
  });
  const repo = createReportsRepository(p);
  try {
    const empty = await repo.getExecutiveSummary(dept.id);
    assert.equal(empty.headcount.total, 0);
    assert.equal(empty.attendance.todayRate, 0);
    assert.deepEqual(empty.attendance.departmentAverages, []);
    assert.equal(empty.leave.monthlyLeaveDays, 0);
    assert.equal(empty.continuity.affectedClasses, 0);
    assert.equal(empty.continuity.classesCovered, 0);
    assert.equal(empty.workload.totalAudited, 0);
    assert.ok(
      empty.leave.monthlyTrends.every(
        (month) => Object.keys(month.days).length === 0,
      ),
    );
    const employee = await p.employee.create({
      data: {
        employeeCode: 'RPT-001',
        firstName: 'Report',
        lastName: 'Teacher',
        email: 'report-teacher@jcet.test',
        departmentId: dept.id,
        designationId: designation.id,
        employmentType: 'PERMANENT',
        joiningDate: new Date('2020-01-01Z'),
      },
    });
    const room = await p.room.create({
      data: { name: 'Report test lab', kind: 'LAB' },
    });
    const subject = await p.subject.create({
      data: {
        code: 'RPTLAB',
        name: 'Report lab',
        kind: 'LAB',
        departmentId: dept.id,
        semester: 8,
      },
    });
    const entry = await p.timetableEntry.create({
      data: {
        facultyId: employee.id,
        departmentId: dept.id,
        subjectId: subject.id,
        roomId: room.id,
        semester: 8,
        section: 'A',
        day: 'MON',
        startPeriod: 1,
        endPeriod: 3,
      },
    });
    const unconfigured = await repo.getWorkloadReport({
      departmentId: dept.id,
    });
    assert.equal(unconfigured.records[0]!.totalHours, 3);
    assert.equal(unconfigured.records[0]!.status, 'UNCONFIGURED');
    await p.workloadThreshold.create({
      data: { designationId: designation.id, minHours: 4, maxHours: 6 },
    });
    const workload = await repo.getWorkloadReport({ departmentId: dept.id });
    assert.equal(workload.summary.underload, 1);
    assert.equal(workload.records[0]!.labHours, 3);
    const type = await p.leaveType.create({
      data: { code: 'RPTLEAVE', name: 'Report leave', yearlyQuota: null },
    });
    const leave = await p.leaveRequest.create({
      data: {
        employeeId: employee.id,
        departmentId: dept.id,
        leaveTypeId: type.id,
        startDate: new Date('2026-10-19Z'),
        endDate: new Date('2026-10-26Z'),
        days: 7,
        reason: 'Report tests',
        status: 'APPROVED',
        approverRoles: [],
      },
    });
    const continuity = await repo.getContinuityReport({
      departmentId: dept.id,
      from: '2026-10-19',
      to: '2026-10-26',
    });
    assert.deepEqual(continuity.summary, {
      totalImpacted: 2,
      covered: 0,
      uncovered: 2,
      coverageRate: 0,
    });
    // A holiday on one Monday, by the academic calendar, has no class to cover.
    const year = await p.academicYear.create({
      data: {
        name: 'Report test year',
        startDate: new Date('2026-08-01Z'),
        endDate: new Date('2027-07-31Z'),
        calendarDays: {
          create: {
            date: new Date('2026-10-26Z'),
            dayType: 'PUBLIC_HOLIDAY',
            isWorkingDay: false,
            departmentId: dept.id,
          },
        },
      },
    });
    const withHoliday = await repo.getContinuityReport({
      departmentId: dept.id,
      from: '2026-10-19',
      to: '2026-10-26',
    });
    const aroundHoliday = await repo.getLeaveReport({
      departmentId: dept.id,
      from: '2026-10-23',
      to: '2026-10-26',
    });
    // Friday and Saturday; Sunday and the holiday do not count.
    assert.equal(aroundHoliday.summary.totalDays, 2);
    await p.academicYear.delete({ where: { id: year.id } });
    assert.deepEqual(
      withHoliday.records.map((row) => row.date),
      ['2026-10-19'],
    );
    // Vacation Leave over a month end, with a holiday inside the vacation.
    const vacationType = await p.leaveType.findUniqueOrThrow({
      where: { code: 'VL' },
    });
    const vacationDay = (value: string, isHoliday = false) => ({
      date: new Date(`${value}Z`),
      dayType: isHoliday ? ('PUBLIC_HOLIDAY' as const) : ('VACATION' as const),
      isWorkingDay: false,
      departmentId: dept.id,
    });
    const vacation = await p.academicYear.create({
      data: {
        name: 'Report test vacation',
        startDate: new Date('2025-06-01Z'),
        endDate: new Date('2026-05-31Z'),
        calendarDays: {
          create: [
            // Wednesday 30 July to Tuesday 5 August 2025.
            vacationDay('2025-07-30'),
            vacationDay('2025-07-31'),
            vacationDay('2025-07-31', true),
            vacationDay('2025-08-01'),
            vacationDay('2025-08-02'),
            vacationDay('2025-08-03'),
            vacationDay('2025-08-04'),
            vacationDay('2025-08-05'),
          ],
        },
      },
    });
    const vacationLeave = await p.leaveRequest.create({
      data: {
        employeeId: employee.id,
        departmentId: dept.id,
        leaveTypeId: vacationType.id,
        startDate: new Date('2025-07-30Z'),
        endDate: new Date('2025-08-05Z'),
        // Without the holiday and Sunday, as the request counts it.
        days: 5,
        reason: 'Report tests',
        status: 'APPROVED',
        approverRoles: [],
      },
    });
    const vacationDaysIn = async (from: string, to: string) =>
      (await repo.getLeaveReport({ departmentId: dept.id, from, to })).summary
        .totalDays;
    assert.deepEqual(
      [
        await vacationDaysIn('2025-07-01', '2025-07-31'),
        await vacationDaysIn('2025-08-01', '2025-08-31'),
        await vacationDaysIn('2025-07-01', '2025-08-31'),
      ],
      [1, 4, 5],
    );
    await p.academicYear.delete({ where: { id: vacation.id } });
    // Taken when no vacation was declared: weekdays and Saturdays count.
    assert.equal(await vacationDaysIn('2025-07-01', '2025-07-31'), 2);
    await p.leaveRequest.delete({ where: { id: vacationLeave.id } });
    const role = await p.role.findUniqueOrThrow({
      where: { name: 'Super Admin' },
    });
    const assigner = await p.user.create({
      data: {
        email: 'report-assigner@jcet.test',
        passwordHash: 'unused-test-hash',
        roleId: role.id,
      },
    });
    await p.substitution.create({
      data: {
        leaveRequestId: leave.id,
        timetableEntryId: entry.id,
        date: new Date('2026-10-19Z'),
        kind: 'NOT_NEEDED',
        assignedByUserId: assigner.id,
        note: 'No substitute needed for test',
      },
    });
    const covered = await repo.getContinuityReport({
      departmentId: dept.id,
      from: '2026-10-19',
      to: '2026-10-26',
    });
    assert.deepEqual(covered.summary, {
      totalImpacted: 2,
      covered: 1,
      uncovered: 1,
      coverageRate: 50,
    });
    assert.ok(covered.records.every((row) => row.department === 'RPT'));
    const clipped = await repo.getLeaveReport({
      departmentId: dept.id,
      from: '2026-10-20',
      to: '2026-10-21',
    });
    assert.equal(clipped.summary.totalDays, 2);
    assert.deepEqual(clipped.records[0]!.days, { RPTLEAVE: 2 });
    assert.equal(
      clipped.byType.find((row) => row.code === 'RPTLEAVE')?.name,
      'Report leave',
    );
    assert.ok(clipped.byType.some((row) => row.code === 'SPL_ML'));
    const today = campusDay();
    await p.attendance.create({
      data: {
        employeeId: employee.id,
        date: today,
        status: 'HALF_DAY',
        source: 'MOBILE',
      },
    });
    const live = await repo.getExecutiveSummary(dept.id);
    assert.equal(live.headcount.total, 1);
    assert.equal(live.attendance.todayRate, 50);
    assert.equal(live.attendance.present, 0);
    assert.equal(live.attendance.absent, 0);
    assert.equal(live.workload.normalLoadPercentage, 0);
    await p.employee.create({
      data: {
        employeeCode: 'RPT-002',
        firstName: 'Unrecorded',
        lastName: 'Teacher',
        email: 'report-unrecorded@jcet.test',
        departmentId: dept.id,
        designationId: designation.id,
        employmentType: 'PERMANENT',
        joiningDate: new Date('2020-01-01Z'),
      },
    });
    const report = await repo.getAttendanceReport({
      departmentId: dept.id,
      from: today.toISOString().slice(0, 10),
    });
    assert.equal(report.summary.totalEmployees, 2);
    assert.equal(report.summary.averageRate, 50);
    assert.equal(report.records[1]!.totalRecorded, 0);

    // Someone who has left stays in the reports of the days they worked.
    await p.employee.update({
      where: { id: employee.id },
      data: { status: 'ARCHIVED' },
    });
    const past = await repo.getAttendanceReport({
      departmentId: dept.id,
      from: today.toISOString().slice(0, 10),
    });
    assert.deepEqual(
      past.records.map((row) => [row.employeeCode, row.status]),
      [
        ['RPT-001', 'ARCHIVED'],
        ['RPT-002', 'ACTIVE'],
      ],
    );
    assert.equal(past.records[0]!.absent, 0);
    const codesIn = async (range: { from?: string; to?: string }) =>
      (
        await repo.getLeaveReport({ departmentId: dept.id, ...range })
      ).records.map((row) => row.employeeCode);
    assert.deepEqual(
      (await codesIn({ from: '2026-10-01', to: '2026-10-31' })).sort(),
      ['RPT-001', 'RPT-002'],
    );
    assert.deepEqual(await codesIn({ from: '2026-09-01', to: '2026-09-30' }), [
      'RPT-002',
    ]);
    assert.deepEqual(await codesIn({}), ['RPT-002']);

    // A PhD still being done is not a doctorate; one on My Record is.
    const doctorates = async () =>
      (await repo.getExecutiveSummary(dept.id)).headcount.doctorates;
    const other = await p.employee.update({
      where: { employeeCode: 'RPT-002' },
      data: { qualification: 'M.Tech, PhD (pursuing)' },
    });
    assert.equal(await doctorates(), 0);
    await p.employeeQualification.create({
      data: {
        employeeId: other.id,
        degree: 'Ph.D',
        institution: 'Test University',
        year: 2020,
      },
    });
    assert.equal(await doctorates(), 1);
  } finally {
    await p.academicYear.deleteMany({
      where: { name: { in: ['Report test year', 'Report test vacation'] } },
    });
    await p.substitution.deleteMany({
      where: { timetableEntry: { departmentId: dept.id } },
    });
    await p.user.deleteMany({ where: { email: 'report-assigner@jcet.test' } });
    await p.leaveRequest.deleteMany({ where: { departmentId: dept.id } });
    await p.attendance.deleteMany({
      where: { employee: { departmentId: dept.id } },
    });
    await p.timetableEntry.deleteMany({ where: { departmentId: dept.id } });
    await p.employee.deleteMany({ where: { departmentId: dept.id } });
    await p.subject.deleteMany({ where: { departmentId: dept.id } });
    await p.room.deleteMany({ where: { name: 'Report test lab' } });
    await p.leaveType.deleteMany({ where: { code: 'RPTLEAVE' } });
    await p.designation.delete({ where: { id: designation.id } });
    await p.department.delete({ where: { id: dept.id } });
  }
});
