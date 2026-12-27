import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import type { Access } from '../auth/auth.service.js';
import type { Notifier } from '../notifications/notifications.service.js';
import type { AcademicCalendarService } from '../academic-calendar/academic-calendar.service.js';
import type { EntryRecord } from '../timetable/timetable.repository.js';
import { toEntryDto } from '../timetable/timetable.service.js';
import { weeklyHours } from '../workload/workload.calc.js';
import {
  alreadyCovered,
  type CoverageRecord,
  type LeaveRecord,
  type StaffRecord,
  type SubstitutionRepository,
} from './substitution.repository.js';
import type { SwappedClass } from './class-swaps.js';
import type { LostClass } from './lost-cover.js';
import {
  inHalf,
  isoDate,
  leaveDates,
  overlaps,
  RUBRIC,
  scoreCandidate,
  toDate,
  weekOf,
  weekdayOf,
} from './substitution.rules.js';
import type { AssignInput } from './substitution.schema.js';

const notFound = (what = 'Approved leave') =>
  new HttpError(404, 'NOT_FOUND', `${what} not found.`);
const hoursOf = (entry: { startPeriod: number; endPeriod: number }) =>
  entry.endPeriod - entry.startPeriod + 1;
const nameOf = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`;
const personDto = (person: {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
}) => ({
  id: person.id,
  employeeCode: person.employeeCode,
  name: nameOf(person),
});
/** The class, date and periods, as alerts show them. */
const slotText = (
  entry: Pick<
    EntryRecord,
    'semester' | 'section' | 'batch' | 'startPeriod' | 'endPeriod'
  > & { department: { code: string } },
  date: string,
) =>
  `${entry.department.code} ${entry.semester}${entry.section}${entry.batch ? ` (${entry.batch})` : ''} · ${date} · ${entry.startPeriod === entry.endPeriod ? `period ${entry.startPeriod}` : `periods ${entry.startPeriod}–${entry.endPeriod}`}`;
// ponytail: the alert names this many classes; the page lists them all.
const ALERT_CLASSES = 5;

/** Tells an HOD that classes lost their substitute. Never the type of leave. */
export function lostCoverAlert(
  name: string,
  classes: LostClass[],
  away: 'on leave' | 'on official duty' = 'on leave',
) {
  const isOne = classes.length === 1;
  const more = classes.length - ALERT_CLASSES;
  const listed = classes
    .slice(0, ALERT_CLASSES)
    .map(({ entry, date }) => slotText(entry, isoDate(date)))
    .join('; ');
  return {
    kind: 'substitution.cover_lost',
    title: isOne
      ? '1 class needs a new substitute'
      : `${classes.length} classes need a new substitute`,
    body: `${name} is ${away} and cannot cover ${isOne ? 'this class' : 'these classes'}: ${listed}${more > 0 ? `; and ${more} more` : ''}.`,
    link: '/substitution',
  };
}

const removedAlert = (
  entry: Parameters<typeof slotText>[0] & { subject: { name: string } },
  date: string,
) => ({
  kind: 'substitution.removed',
  title: `You are no longer covering ${entry.subject.name}`,
  body: `${slotText(entry, date)}. You do not need to take this class.`,
  link: '/substitution',
});
// ponytail: top 25 candidates; enough to choose from in one department.
const CANDIDATE_LIMIT = 25;
// Later than any swap, so "from today on" has no end.
const LAST_SWAP_DATE = '9999-12-31';

// Shown for every leave: any HOD whose class is affected sees this list, and
// finding a substitute needs only the dates. Hiding just some types would give
// those away. The number is no real leave type, and positive because the
// mobile app requires that.
const PRIVATE_LEAVE_TYPE = { id: 2_147_483_647, code: 'LEAVE', name: 'Leave' };

export function toLeaveDto(leave: LeaveRecord) {
  return {
    id: leave.id,
    employee: personDto(leave.employee),
    department: leave.department,
    leaveType: PRIVATE_LEAVE_TYPE,
    startDate: isoDate(leave.startDate),
    endDate: isoDate(leave.endDate),
    halfDay: leave.halfDay,
    // Not the days charged: parental leave can count Sundays, others do not.
    days: leave.halfDay
      ? 0.5
      : leaveDates(leave.startDate, leave.endDate).length,
  };
}

const toCoverageDto = (coverage: CoverageRecord) => ({
  id: coverage.id,
  kind: coverage.kind,
  substitute: coverage.substitute && personDto(coverage.substitute),
  note: coverage.note,
  assignedAt: coverage.createdAt,
});

/** Cover given by an approved swap, in the shape of any other cover. */
const toSwapCoverageDto = (move: SwappedClass) => ({
  id: move.swapId,
  kind: 'SUBSTITUTE' as const,
  substitute: personDto(move.to),
  note: 'Approved class swap',
  assignedAt: move.approvedAt,
  // Undone by the people in the swap, not from the leave's cover list.
  swap: true,
});

/** The swap that hands this class to someone other than the person away. */
const swapFor = (
  swapped: SwappedClass[],
  leave: LeaveRecord,
  entryId: string,
  date: string,
) =>
  swapped.find(
    (move) =>
      move.entry.id === entryId &&
      isoDate(move.date) === date &&
      move.to.id !== leave.employeeId,
  );

/** Classes on the leave's dates that the caller may see at `scope`. */
function inScope(access: Access, entry: EntryRecord) {
  return (
    access.scope === 'all' ||
    (access.scope === 'department' &&
      entry.departmentId === access.departmentId)
  );
}

export function createSubstitutionService(
  repo: SubstitutionRepository,
  notifier: Notifier,
  calendarService?: AcademicCalendarService,
) {
  /** Classes that change hands from today on through an approved swap. */
  const upcomingSwaps = () => repo.swapped(campusDay(), toDate(LAST_SWAP_DATE));

  /** Each class the leave takes the faculty member away from, by date. */
  async function affected(
    leave: LeaveRecord,
    classes: EntryRecord[],
    periodStarts: Map<number, string>,
    swapped: SwappedClass[],
  ) {
    const dates = leaveDates(leave.startDate, leave.endDate);
    const working =
      calendarService &&
      new Set(
        (
          await calendarService.getWorkingDatesBetween(
            leave.startDate,
            leave.endDate,
            // Only teachers have classes to cover.
            { departmentId: leave.department.id, employeeType: 'TEACHING' },
          )
        ).map(isoDate),
      );
    const workingDates = working ? dates.filter((d) => working.has(d)) : dates;

    return workingDates.flatMap((date) =>
      [
        ...classes.filter(
          (entry) =>
            entry.facultyId === leave.employeeId &&
            entry.day === weekdayOf(toDate(date)),
        ),
        // Classes taken over in a swap need cover as well.
        ...swapped
          .filter(
            (move) =>
              move.to.id === leave.employeeId && isoDate(move.date) === date,
          )
          .map((move) => move.entry),
      ]
        .filter((entry) => inHalf(leave.halfDay, entry, periodStarts))
        .map((entry) => ({ date, entry })),
    );
  }

  /** The leave and its classes in the caller's scope; 404 when none. */
  async function leaveClasses(access: Access, leaveId: string) {
    const leave = await repo.findApprovedLeave(leaveId);
    if (!leave) throw notFound();
    const [classes, periodStarts, swapped] = await Promise.all([
      repo.classesOf([leave.employeeId]),
      repo.periodStarts(),
      repo.swapped(leave.startDate, leave.endDate),
    ]);
    const aff = await affected(leave, classes, periodStarts, swapped);
    const visible = aff.filter(({ entry }) => inScope(access, entry));
    if (visible.length === 0) throw notFound();
    return { leave, visible, swapped };
  }

  async function assertAffected(
    access: Access,
    leaveId: string,
    entryId: string,
    date: string,
  ) {
    const { leave, visible, swapped } = await leaveClasses(access, leaveId);
    const found = visible.find(
      (item) => item.entry.id === entryId && item.date === date,
    );
    if (!found) throw notFound('Class on this leave');
    return {
      leave,
      entry: found.entry,
      swap: swapFor(swapped, leave, entryId, date),
    };
  }

  /** Free faculty for one class, ranked by the rubric. */
  async function rank(leave: LeaveRecord, entry: EntryRecord, date: string) {
    const day = toDate(date);
    const { monday, sunday } = weekOf(day);
    const [staff, onLeave, assigned, swapped, examDutyFaculty, onDutyFaculty] =
      await Promise.all([
        repo.teachingStaff(),
        repo.onLeave(day),
        repo.assignmentsBetween(monday, sunday),
        repo.swapped(monday, sunday),
        repo.onExamDuty
          ? repo.onExamDuty(day)
          : Promise.resolve(new Set<string>()),
        repo.onApprovedOnDuty
          ? repo.onApprovedOnDuty(day)
          : Promise.resolve(new Set<string>()),
      ]);
    const weekday = weekdayOf(day);
    const hours = hoursOf(entry);

    const candidates = staff.flatMap((person: StaffRecord) => {
      if (person.id === leave.employeeId) return [];

      const onLeaveToday = onLeave.has(person.id);
      const onExamDutyToday = examDutyFaculty.has(person.id);
      const onDutyToday = onDutyFaculty.has(person.id);

      const swappedIn = swapped.filter((move) => move.to.id === person.id);
      const swappedOut = swapped.filter((move) => move.from.id === person.id);
      const isToday = (move: SwappedClass) => isoDate(move.date) === date;
      const givenToday = new Set(
        swappedOut.filter(isToday).map((move) => move.entry.id),
      );
      const today = [
        ...person.timetable.filter(
          (own) => own.day === weekday && !givenToday.has(own.id),
        ),
        ...swappedIn.filter(isToday).map((move) => move.entry),
      ];
      const mine = assigned.filter((item) => item.substituteId === person.id);
      const busy =
        today.some((own) => overlaps(own, entry)) ||
        mine.some(
          (item) =>
            isoDate(item.date) === date && overlaps(item.timetableEntry, entry),
        );

      const hoursAfter =
        weeklyHours(
          person.timetable.map((own) => ({
            kind: own.subject.kind,
            startPeriod: own.startPeriod,
            endPeriod: own.endPeriod,
          })),
        ).totalHours +
        mine.reduce((sum, item) => sum + hoursOf(item.timetableEntry), 0) +
        swappedIn.reduce((sum, move) => sum + hoursOf(move.entry), 0) -
        swappedOut.reduce((sum, move) => sum + hoursOf(move.entry), 0) +
        hours;
      const maxHours = person.designation.workload?.maxHours ?? null;
      const overloaded = maxHours !== null && hoursAfter > maxHours;

      let eligible = true;
      let reason: string | null = null;

      if (onLeaveToday) {
        eligible = false;
        reason = 'On approved leave on this date.';
      } else if (onExamDutyToday) {
        eligible = false;
        reason = 'Assigned to Exam Duty on this date.';
      } else if (onDutyToday) {
        eligible = false;
        reason = 'On approved Official On-Duty on this date.';
      } else if (busy) {
        eligible = false;
        reason =
          'Already has a class or substitution scheduled during this period.';
      } else if (overloaded) {
        eligible = false;
        reason = `Would teach ${hoursAfter} hours that week, over the ${maxHours}-hour maximum.`;
      }

      const { points, total } = scoreCandidate({
        teachesSubject: person.timetable.some(
          (own) => own.subjectId === entry.subject.id,
        ),
        teachesSameKindInDepartment: person.timetable.some(
          (own) =>
            own.departmentId === entry.departmentId &&
            own.subject.kind === entry.subject.kind,
        ),
        freeAround: !today.some(
          (own) =>
            own.endPeriod === entry.startPeriod - 1 ||
            own.startPeriod === entry.endPeriod + 1,
        ),
        sameDepartment: person.department.id === entry.departmentId,
        hoursAfter,
        maxHours,
        experienceYears: person.experienceYears,
      });

      return [
        {
          faculty: {
            ...personDto(person),
            department: person.department,
            designation: person.designation.name,
          },
          score: total,
          points,
          hoursAfter,
          maxHours,
          eligible,
          reason,
        },
      ];
    });
    return candidates
      .sort(
        (a, b) =>
          Number(b.eligible) - Number(a.eligible) ||
          b.score - a.score ||
          a.faculty.name.localeCompare(b.faculty.name),
      )
      .slice(0, CANDIDATE_LIMIT);
  }

  return {
    rubric: RUBRIC,

    /** Approved leave with classes in the caller's scope, and coverage. */
    async leaves(access: Access, from?: string) {
      if (access.scope === 'own') return [];
      const since = from ? toDate(from) : campusDay();
      const leaves = await repo.approvedLeave({ endDate: { gte: since } });
      if (leaves.length === 0) return [];
      const times = leaves.flatMap(({ startDate, endDate }) => [
        startDate.getTime(),
        endDate.getTime(),
      ]);
      const [classes, periodStarts, coverage, swapped] = await Promise.all([
        repo.classesOf([...new Set(leaves.map((leave) => leave.employeeId))]),
        repo.periodStarts(),
        repo.coverage(leaves.map((leave) => leave.id)),
        repo.swapped(
          new Date(Math.min(...times)),
          new Date(Math.max(...times)),
        ),
      ]);
      const results = await Promise.all(
        leaves.map(async (leave) => {
          const aff = await affected(leave, classes, periodStarts, swapped);
          const visible = aff.filter(({ entry }) => inScope(access, entry));
          if (visible.length === 0) return null;
          const covered = visible.filter(
            ({ entry, date }) =>
              coverage.some(
                (item) =>
                  item.timetableEntryId === entry.id &&
                  isoDate(item.date) === date,
              ) || swapFor(swapped, leave, entry.id, date),
          ).length;
          return { leave: toLeaveDto(leave), classes: visible.length, covered };
        }),
      );
      return results.filter((r): r is NonNullable<typeof r> => r !== null);
    },

    /** One leave's classes in scope, each with how it is covered. */
    async classes(access: Access, leaveId: string) {
      const { leave, visible, swapped } = await leaveClasses(access, leaveId);
      const coverage = await repo.coverage([leave.id]);
      return {
        leave: toLeaveDto(leave),
        classes: visible.map(({ date, entry }) => {
          const covered = coverage.find(
            (item) =>
              item.timetableEntryId === entry.id && isoDate(item.date) === date,
          );
          const swap = swapFor(swapped, leave, entry.id, date);
          return {
            date,
            hours: hoursOf(entry),
            entry: toEntryDto(entry),
            coverage: covered
              ? toCoverageDto(covered)
              : swap
                ? toSwapCoverageDto(swap)
                : null,
          };
        }),
      };
    },

    async candidates(
      access: Access,
      leaveId: string,
      entryId: string,
      date: string,
    ) {
      const { leave, entry } = await assertAffected(
        access,
        leaveId,
        entryId,
        date,
      );
      return rank(leave, entry, date);
    },

    async assign(access: Access, input: AssignInput, ip?: string) {
      const { leave, entry, swap } = await assertAffected(
        access,
        input.leaveRequestId,
        input.timetableEntryId,
        input.date,
      );
      if (swap) {
        throw new HttpError(
          409,
          'ALREADY_COVERED',
          `${nameOf(swap.to)} takes this class in an approved swap.`,
        );
      }
      if (input.substituteId) {
        const pick = (await rank(leave, entry, input.date)).find(
          (candidate) => candidate.faculty.id === input.substituteId,
        );
        if (!pick?.eligible) {
          throw new HttpError(
            400,
            'NOT_AVAILABLE',
            pick?.reason ??
              'Choose someone free in this slot and not on leave or conflicting duty that day.',
          );
        }
      }
      try {
        const { created, replaced } = await repo.create(
          {
            leaveRequestId: leave.id,
            timetableEntryId: entry.id,
            date: toDate(input.date),
            kind: input.substituteId ? 'SUBSTITUTE' : 'NOT_NEEDED',
            substituteId: input.substituteId,
            note: input.note || null,
            assignedByUserId: access.userId,
          },
          entry,
          leave.employeeId,
          { actorUserId: access.userId, action: 'substitution.assign', ip },
        );
        if (input.substituteId) {
          await notifier.notifyEmployee(input.substituteId, {
            kind: 'substitution.assigned',
            title: `You are covering ${entry.subject.name}`,
            body: `${slotText(entry, input.date)} · ${entry.room.name} · for ${nameOf(leave.employee)}`,
            link: '/substitution',
          });
        }
        if (replaced && toDate(input.date) >= campusDay()) {
          await notifier.notifyEmployee(
            replaced.id,
            removedAlert(entry, input.date),
          );
        }
        return toCoverageDto(created);
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') {
          throw alreadyCovered();
        }
        throw error;
      }
    },

    async unassign(access: Access, id: string, ip?: string) {
      const coverage = await repo.find(id);
      if (
        !coverage ||
        !(
          access.scope === 'all' ||
          coverage.timetableEntry.departmentId === access.departmentId
        )
      ) {
        throw notFound('Assignment');
      }
      await repo.remove(coverage, {
        actorUserId: access.userId,
        action: 'substitution.remove',
        ip,
      });
      if (coverage.substitute && coverage.date >= campusDay()) {
        await notifier.notifyEmployee(
          coverage.substitute.id,
          removedAlert(coverage.timetableEntry, isoDate(coverage.date)),
        );
      }
    },

    /** Classes the caller takes for others, from today: as cover or in a swap. */
    async mine(access: Access) {
      const { employeeId } = access;
      if (!employeeId) return [];
      const [rows, swapped] = await Promise.all([
        repo.mine(employeeId, campusDay()),
        upcomingSwaps(),
      ]);
      return [
        ...rows.map((row) => ({
          ...toCoverageDto(row),
          date: isoDate(row.date),
          entry: toEntryDto(row.timetableEntry),
          coveringFor: personDto(row.leaveRequest.employee),
        })),
        ...swapped
          .filter((move) => move.to.id === employeeId)
          .map((move) => ({
            ...toSwapCoverageDto(move),
            date: isoDate(move.date),
            entry: toEntryDto(move.entry),
            coveringFor: personDto(move.from),
          })),
      ].sort((a, b) => a.date.localeCompare(b.date));
    },

    /** The caller's own classes that a colleague takes in a swap, from today. */
    async givenAway(access: Access) {
      const { employeeId } = access;
      if (!employeeId) return [];
      return (await upcomingSwaps())
        .filter((move) => move.from.id === employeeId)
        .map((move) => ({
          entryId: move.entry.id,
          date: isoDate(move.date),
          takenBy: personDto(move.to),
        }));
    },
  };
}

export type SubstitutionService = ReturnType<typeof createSubstitutionService>;
