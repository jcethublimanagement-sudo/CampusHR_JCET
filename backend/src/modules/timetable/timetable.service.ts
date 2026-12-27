import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import { isWriteConflict } from '../../common/write-conflict.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Access } from '../auth/auth.service.js';
import type { AcademicCalendarService } from '../academic-calendar/academic-calendar.service.js';
import { findClashes, type ClashKind } from './timetable.clash.js';
import {
  timetableChanged,
  type EntryRecord,
  type TimetableRepository,
} from './timetable.repository.js';
import type {
  EntryInput,
  EntryListQuery,
  RoomInput,
  SubjectInput,
} from './timetable.schema.js';

const DAY_NAMES: Record<string, string> = {
  MON: 'Monday',
  TUE: 'Tuesday',
  WED: 'Wednesday',
  THU: 'Thursday',
  FRI: 'Friday',
  SAT: 'Saturday',
};

const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
const notFound = () =>
  new HttpError(404, 'NOT_FOUND', 'Timetable entry not found.');
const outsideDepartment = () =>
  new HttpError(
    403,
    'FORBIDDEN',
    'You can only change the timetable of your own department.',
  );

const notOwnClass = () =>
  new HttpError(
    403,
    'FORBIDDEN',
    'You can only add or change your own classes.',
  );

const facultyName = (entry: EntryRecord) =>
  `${entry.faculty.firstName} ${entry.faculty.lastName}`;
const classLabel = (entry: EntryRecord) =>
  `${entry.department.code} ${entry.semester}${entry.section}${entry.batch ? ` (${entry.batch})` : ''}`;
const periodsLabel = (entry: EntryRecord) =>
  entry.startPeriod === entry.endPeriod
    ? `period ${entry.startPeriod}`
    : `periods ${entry.startPeriod}–${entry.endPeriod}`;

/** One sentence per clash, e.g. "Asha Patil already teaches BCS501 …". */
export function describeClash(kind: ClashKind, entry: EntryRecord) {
  const when = `on ${DAY_NAMES[entry.day]}, ${periodsLabel(entry)}`;
  switch (kind) {
    case 'faculty':
      return `${facultyName(entry)} already teaches ${entry.subject.code} to ${classLabel(entry)} ${when}.`;
    case 'room':
      return `${entry.room.name} is already booked for ${classLabel(entry)} ${when}.`;
    case 'class':
      return `${classLabel(entry)} already has ${entry.subject.code} ${when}.`;
  }
}

export function toEntryDto(entry: EntryRecord) {
  return {
    id: entry.id,
    department: entry.department,
    semester: entry.semester,
    section: entry.section,
    batch: entry.batch,
    subject: entry.subject,
    faculty: {
      id: entry.faculty.id,
      employeeCode: entry.faculty.employeeCode,
      name: facultyName(entry),
    },
    room: entry.room,
    day: entry.day,
    startPeriod: entry.startPeriod,
    endPeriod: entry.endPeriod,
  };
}

/** Entries the user may read: all, their department's or their own classes. */
function readScope(access: Access): Prisma.TimetableEntryWhereInput | null {
  const own = access.employeeId ? [{ facultyId: access.employeeId }] : [];
  switch (access.scope) {
    case 'all':
      return {};
    case 'department':
      return access.departmentId === null && own.length === 0
        ? null
        : {
            OR: [
              ...(access.departmentId === null
                ? []
                : [{ departmentId: access.departmentId }]),
              ...own,
            ],
          };
    case 'own':
      return own.length ? own[0]! : null;
  }
}

const WEEKDAY_TO_DAY_OF_WEEK: Record<string, number> = {
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};

export function createTimetableService(
  repo: TimetableRepository,
  calendarService?: AcademicCalendarService,
) {
  /** Own scope follows the teacher, who may teach other departments' classes. */
  function assertManages(
    access: Access,
    entry: { departmentId: number; facultyId: string },
  ) {
    if (access.scope === 'own') {
      if (entry.facultyId !== access.employeeId) throw notOwnClass();
    } else assertManagesDepartment(access, entry.departmentId);
  }

  function assertManagesDepartment(access: Access, departmentId: number) {
    if (access.scope !== 'all' && access.departmentId !== departmentId) {
      throw outsideDepartment();
    }
  }

  function assertManagesReferences(access: Access) {
    if (access.scope === 'own') {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'Ask your HOD or an admin to add subjects and rooms.',
      );
    }
  }

  /**
   * Cover and swaps go with a deleted class and point at its slot, group and
   * subject, so a teacher cannot remove or change one that has them.
   */
  async function assertNoCoverRecords(
    access: Access,
    before: EntryRecord,
    from?: Date,
  ) {
    if (
      access.scope === 'own' &&
      (await repo.hasCoverRecords(before.id, from))
    ) {
      throw new HttpError(
        409,
        'CLASS_HAS_COVER',
        'This class has substitution or swap records. Ask your HOD to change it.',
      );
    }
  }

  /** For an HOD or admin: refuses what would leave cover on the wrong day. */
  async function assertNoUpcomingChange(
    access: Access,
    before: EntryRecord,
    isRemoval = false,
  ) {
    if (access.scope === 'own') return;
    const change = await repo.upcomingChange(
      before.id,
      campusDay(),
      isRemoval,
      // Only teachers have classes to cover.
      async (day, departmentId) =>
        !calendarService ||
        calendarService.isWorkingDay(day, {
          departmentId,
          employeeType: 'TEACHING',
        }),
    );
    if (!change) return;
    const date = change.date.toISOString().slice(0, 10);
    throw new HttpError(
      409,
      'CLASS_HAS_COVER',
      change.kind === 'cover'
        ? `This class has cover arranged on ${date}. Undo that cover on the Substitution page first.`
        : `This class is in an approved swap until ${date}. An approved swap cannot be undone, so change the class after that date.`,
    );
  }

  async function assertValid(input: EntryInput) {
    if (calendarService) {
      const patterns = await calendarService.getWeeklyWorkingPatterns();
      const dayNum = WEEKDAY_TO_DAY_OF_WEEK[input.day];
      const pattern = patterns.find((p) => p.dayOfWeek === dayNum);
      if (pattern && !pattern.isWorkingDay) {
        throw new HttpError(
          400,
          'NON_WORKING_DAY',
          `Cannot schedule regular lectures on ${DAY_NAMES[input.day] ?? input.day} as it is configured as a non-working day in the Academic Calendar.`,
        );
      }
    }
    if (!(await repo.findDepartment(input.departmentId))) {
      throw invalid('Choose a valid department.');
    }
    const subject = await repo.findSubject(input.subjectId);
    if (
      !subject ||
      subject.departmentId !== input.departmentId ||
      subject.semester !== input.semester
    ) {
      throw invalid('Choose a subject of this department and semester.');
    }
    const faculty = await repo.findFaculty(input.facultyId);
    if (
      !faculty ||
      faculty.status !== 'ACTIVE' ||
      faculty.designation.category !== 'TEACHING'
    ) {
      throw invalid('Choose an active teaching faculty member.');
    }
    const room = await repo.findRoom(input.roomId);
    if (!room) throw invalid('Choose a valid room.');
    if (subject.kind === 'LAB' && room.kind !== 'LAB') {
      throw invalid(`${subject.code} is a lab; choose a lab room.`);
    }
    const periods = await repo.periods();
    const last = periods.at(-1)?.number ?? 0;
    if (input.endPeriod > last) {
      throw invalid(`The day has ${last} periods.`);
    }
  }

  async function save(
    access: Access,
    before: EntryRecord | null,
    input: EntryInput,
    ip?: string,
  ) {
    assertManages(access, input);
    await assertValid(input);
    try {
      const saved = await repo.save(
        before,
        input,
        (neighbours) => {
          const clashes = findClashes({ ...input, id: before?.id }, neighbours);
          if (clashes.length) {
            throw new HttpError(
              409,
              'CLASH',
              clashes
                .map(({ kind, entry }) => describeClash(kind, entry))
                .join(' '),
            );
          }
        },
        {
          actorUserId: access.userId,
          action: before ? 'timetable.update' : 'timetable.create',
          ip,
        },
      );
      return toEntryDto(saved);
    } catch (error) {
      if (isWriteConflict(error)) throw timetableChanged();
      throw error;
    }
  }

  async function findVisible(access: Access, id: string) {
    const scope = readScope(access);
    const entry = scope && (await repo.findEntry(id));
    if (!entry || !scope) throw notFound();
    const visible =
      access.scope === 'all' ||
      entry.facultyId === access.employeeId ||
      (access.scope === 'department' &&
        entry.departmentId === access.departmentId);
    if (!visible) throw notFound();
    return entry;
  }

  return {
    periods() {
      return repo.periods();
    },

    async entries(access: Access, query: EntryListQuery) {
      const scope = readScope(access);
      if (!scope) return [];
      const rows = await repo.entries({
        AND: [
          scope,
          query.departmentId ? { departmentId: query.departmentId } : {},
          query.semester ? { semester: query.semester } : {},
          query.section ? { section: query.section } : {},
          query.facultyId ? { facultyId: query.facultyId } : {},
        ],
      });
      return rows.map(toEntryDto);
    },

    /** Names and classes in the user's own department, to propose a swap. */
    async swapOptions(access: Access) {
      if (!access.employeeId || access.departmentId === null) return [];
      const rows = await repo.swapOptions(access.departmentId);
      return rows.map(({ faculty, ...row }) => ({
        ...row,
        faculty: {
          id: faculty.id,
          name: `${faculty.firstName} ${faculty.lastName}`,
        },
      }));
    },

    create(access: Access, input: EntryInput, ip?: string) {
      return save(access, null, input, ip);
    },

    async update(access: Access, id: string, input: EntryInput, ip?: string) {
      const before = await findVisible(access, id);
      assertManages(access, before);
      const isMoved =
        input.day !== before.day ||
        input.startPeriod !== before.startPeriod ||
        input.endPeriod !== before.endPeriod;
      // Anything but the room makes it a different class for whoever covers it.
      const isAnotherClass =
        isMoved ||
        input.departmentId !== before.departmentId ||
        input.semester !== before.semester ||
        input.section !== before.section ||
        input.batch !== before.batch ||
        input.subjectId !== before.subject.id;
      if (isAnotherClass)
        await assertNoCoverRecords(access, before, campusDay());
      if (isMoved || input.facultyId !== before.facultyId)
        await assertNoUpcomingChange(access, before);
      return save(access, before, input, ip);
    },

    async remove(access: Access, id: string, ip?: string) {
      const before = await findVisible(access, id);
      assertManages(access, before);
      await assertNoCoverRecords(access, before);
      await assertNoUpcomingChange(access, before, true);
      await repo.remove(before, {
        actorUserId: access.userId,
        action: 'timetable.delete',
        ip,
      });
    },

    subjects(query: { departmentId?: number; semester?: number }) {
      return repo.subjects({
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        ...(query.semester ? { semester: query.semester } : {}),
      });
    },

    async createSubject(access: Access, input: SubjectInput) {
      assertManagesReferences(access);
      assertManagesDepartment(access, input.departmentId);
      if (!(await repo.findDepartment(input.departmentId))) {
        throw invalid('Choose a valid department.');
      }
      if (await repo.findSubjectByCode(input.code)) {
        throw new HttpError(
          409,
          'ALREADY_EXISTS',
          `Subject ${input.code} already exists.`,
        );
      }
      return repo.createSubject(input);
    },

    rooms() {
      return repo.rooms();
    },

    async createRoom(access: Access, input: RoomInput) {
      assertManagesReferences(access);
      const existing = await repo.findRoomByName(input.name);
      if (existing) {
        throw new HttpError(
          409,
          'ALREADY_EXISTS',
          `Room ${existing.name} already exists.`,
        );
      }
      return repo.createRoom(input);
    },
  };
}

export type TimetableService = ReturnType<typeof createTimetableService>;
