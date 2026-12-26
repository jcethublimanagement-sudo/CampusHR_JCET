import { HttpError } from '../../common/http-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { DEFAULT_ON_DUTY_LEAVE_MAPPING } from '../on-duty/on-duty.schema.js';

/** JCET gives 6 OOD and 6 ODE a semester (12 a year). */
export const SEMESTER_LIMIT: Record<string, number> = { OOD: 6, ODE: 6 };

/**
 * Refuses days that would pass the semester limit. Leave requests and On Duty
 * requests record the same duty, so both count, and a date can only be used
 * once. A date belongs to the latest semester starting on or before it. Run
 * inside the transaction that saves the request, so two at once cannot both
 * pass.
 */
export async function assertSemesterLimit(
  tx: Prisma.TransactionClient,
  employeeId: string,
  duty: { code: string } | { category: string },
  { start, end, days }: { start: Date; end: Date; days: number },
) {
  // Other leave types have no semester limit: nothing to read.
  if ('code' in duty && !(duty.code in SEMESTER_LIMIT)) return;
  // HR's active category mappings win over the defaults.
  const mapping: Record<string, string> = {
    ...DEFAULT_ON_DUTY_LEAVE_MAPPING,
    ...Object.fromEntries(
      (await tx.onDutyDutyMapping.findMany({ where: { active: true } })).map(
        (row) => [row.dutyCategory, row.targetLeaveCode],
      ),
    ),
  };
  const code = 'code' in duty ? duty.code : (mapping[duty.category] ?? 'OOD');
  const limit = SEMESTER_LIMIT[code];
  if (limit === undefined) return;
  const semester = await tx.semester.findFirst({
    where: { startDate: { lte: start } },
    orderBy: { startDate: 'desc' },
  });
  const next =
    semester &&
    (await tx.semester.findFirst({
      where: { startDate: { gt: semester.startDate } },
      orderBy: { startDate: 'asc' },
    }));
  // A gap before the next semester still counts; an open end does not.
  if (!semester || (!next && start > semester.endDate)) {
    throw new HttpError(
      409,
      'SEMESTER_NOT_SET',
      `No semester covers this date, so the ${code} limit cannot be checked. Ask HR to add the semester in the academic calendar.`,
    );
  }
  if (next && end >= next.startDate) {
    throw new HttpError(
      400,
      'SEMESTER_SPLIT',
      `${next.name} starts on ${next.startDate.toISOString().slice(0, 10)}. Send one request for each semester.`,
    );
  }
  const sameDates = {
    employeeId,
    startDate: { lte: end },
    endDate: { gte: start },
  };
  // One query at a time: a transaction has a single connection.
  const recorded =
    (await tx.onDutyRequest.findFirst({
      where: {
        ...sameDates,
        status: { in: ['PENDING', 'RECOMMENDED', 'APPROVED'] },
      },
      select: { id: true },
    })) ??
    (await tx.leaveRequest.findFirst({
      where: {
        ...sameDates,
        status: { in: ['PENDING', 'APPROVED'] },
        leaveType: { code: { in: Object.keys(SEMESTER_LIMIT) } },
      },
      select: { id: true },
    }));
  if (recorded) {
    throw new HttpError(
      409,
      'OVERLAP',
      'You already have a leave or On Duty request for official duty on these dates.',
    );
  }
  const startDate = {
    gte: semester.startDate,
    ...(next ? { lt: next.startDate } : {}),
  };
  const categories = Object.keys(DEFAULT_ON_DUTY_LEAVE_MAPPING).filter(
    (category) => mapping[category] === code,
  ) as (keyof typeof DEFAULT_ON_DUTY_LEAVE_MAPPING)[];
  const leave = await tx.leaveRequest.aggregate({
    where: {
      employeeId,
      startDate,
      status: { in: ['PENDING', 'APPROVED'] },
      leaveType: { code },
    },
    _sum: { days: true },
  });
  const onDuty = await tx.onDutyRequest.aggregate({
    where: {
      employeeId,
      startDate,
      status: { in: ['PENDING', 'RECOMMENDED', 'APPROVED'] },
      category: { in: categories },
    },
    _sum: { totalDays: true },
  });
  const taken = (leave._sum.days ?? 0) + (onDuty._sum.totalDays ?? 0);
  if (taken + days > limit) {
    throw new HttpError(
      400,
      'SEMESTER_LIMIT',
      `${code} is limited to ${limit} days a semester. ${taken} already used or waiting in ${semester.name}.`,
    );
  }
}
