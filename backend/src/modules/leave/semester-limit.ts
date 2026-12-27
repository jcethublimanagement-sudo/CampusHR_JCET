import { HttpError } from '../../common/http-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { DEFAULT_ON_DUTY_LEAVE_MAPPING } from '../on-duty/on-duty.schema.js';

/** JCET gives 6 OOD and 6 ODE a semester (12 a year). */
export const SEMESTER_LIMIT: Record<string, number> = { OOD: 6, ODE: 6 };

const live = {
  leave: ['PENDING', 'APPROVED'],
  onDuty: ['PENDING', 'RECOMMENDED', 'APPROVED'],
} as const;

/**
 * Refuses dates one person already has on record as leave or as On Duty: a
 * day cannot be both. On Duty takes the whole day, so a half day of leave
 * counts too. Run inside the transaction that saves the request or approves
 * it; `whose` starts the message, for the applicant or for the approver.
 */
export async function assertNoOtherRecord(
  tx: Prisma.TransactionClient,
  employeeId: string,
  against: 'leave' | 'onDuty',
  { start, end }: { start: Date; end: Date },
  whose: 'You already have' | 'This person also has',
) {
  const query = {
    where: {
      employeeId,
      startDate: { lte: end },
      endDate: { gte: start },
    },
    select: { startDate: true, endDate: true },
  };
  const found =
    against === 'leave'
      ? await tx.leaveRequest.findFirst({
          ...query,
          where: { ...query.where, status: { in: [...live.leave] } },
        })
      : await tx.onDutyRequest.findFirst({
          ...query,
          where: { ...query.where, status: { in: [...live.onDuty] } },
        });
  if (!found) return;
  const [from, to] = [found.startDate, found.endDate].map((date) =>
    date.toISOString().slice(0, 10),
  );
  throw new HttpError(
    409,
    'OVERLAP',
    `${whose} ${against === 'leave' ? 'leave' : 'an On-Duty request'} from ${from} to ${to}.${
      whose === 'This person also has'
        ? ' One of the two must be rejected or cancelled first.'
        : ''
    }`,
  );
}

/**
 * Refuses days that would pass the semester limit. Leave requests and On Duty
 * requests record the same duty, so both count. A date belongs to the latest
 * semester starting on or before it. Run inside the transaction that saves the
 * request, so two at once cannot both pass.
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
      status: { in: [...live.leave] },
      leaveType: { code },
    },
    _sum: { days: true },
  });
  const onDuty = await tx.onDutyRequest.aggregate({
    where: {
      employeeId,
      startDate,
      status: { in: [...live.onDuty] },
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
