// Changes to academic years and semesters.
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import type { Access } from '../auth/auth.service.js';
import {
  createAcademicYearSchema,
  createSemesterSchema,
  updateAcademicYearSchema,
  updateSemesterSchema,
  type CreateAcademicYearInput,
  type CreateSemesterInput,
  type UpdateAcademicYearInput,
  type UpdateSemesterInput,
} from './academic-calendar.schema.js';
import type {
  AcademicCalendarRepository,
  AcademicYearRecord,
  SemesterRecord,
} from './academic-calendar.repository.js';
import { addDays, isoDay, toDay } from './calendar-rules.js';
import { actor, change, conflict, invalid, missing } from './change.js';

const inUse = (message: string) => new HttpError(409, 'IN_USE', message);
const optionalDay = (iso: string | null | undefined) =>
  iso ? toDay(iso) : null;
const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

function checkSemesterDates(
  semester: {
    startDate: Date;
    endDate: Date;
    teachingStartDate: Date | null;
    teachingEndDate: Date | null;
    examStartDate: Date | null;
    examEndDate: Date | null;
  },
  year: AcademicYearRecord,
  others: SemesterRecord[],
) {
  const { startDate, endDate } = semester;
  if (startDate > endDate)
    throw invalid('Start date cannot be after end date.');
  if (startDate < year.startDate || endDate > year.endDate) {
    throw invalid(
      `Semester dates (${isoDay(startDate)} to ${isoDay(endDate)}) must fall within academic year range (${isoDay(year.startDate)} to ${isoDay(year.endDate)}).`,
    );
  }
  for (const [label, start, end] of [
    ['Teaching', semester.teachingStartDate, semester.teachingEndDate],
    ['Exam', semester.examStartDate, semester.examEndDate],
  ] as const) {
    if (start && end && start > end) {
      throw invalid(
        `${label} start date cannot be after ${label.toLowerCase()} end date.`,
      );
    }
    if (start && (start < startDate || start > endDate)) {
      throw invalid(`${label} start date must fall within semester dates.`);
    }
    if (end && (end < startDate || end > endDate)) {
      throw invalid(`${label} end date must fall within semester dates.`);
    }
  }
  const overlap = others.find(
    (other) => startDate <= other.endDate && endDate >= other.startDate,
  );
  if (overlap) {
    throw invalid(
      `Semester date range (${isoDay(startDate)} to ${isoDay(endDate)}) overlaps with existing semester "${overlap.name}".`,
    );
  }
}

async function checkYear(
  repository: AcademicCalendarRepository,
  {
    name,
    startDate,
    endDate,
  }: { name: string; startDate: Date; endDate: Date },
  exceptId?: string,
) {
  if (startDate > endDate)
    throw invalid('Start date cannot be after end date.');
  const others = (await repository.findAcademicYears()).filter(
    ({ id }) => id !== exceptId,
  );
  if (others.some((year) => year.name === name)) {
    throw conflict(`Academic year "${name}" already exists.`);
  }
  const overlap = others.find(
    (year) => startDate <= year.endDate && endDate >= year.startDate,
  );
  if (overlap) {
    throw invalid(
      `Academic year date range (${isoDay(startDate)} to ${isoDay(endDate)}) overlaps with existing academic year "${overlap.name}" (${isoDay(overlap.startDate)} to ${isoDay(overlap.endDate)}).`,
    );
  }
}

export function createYearChanges(repository: AcademicCalendarRepository) {
  return {
    createAcademicYear(
      access: Access,
      rawInput: CreateAcademicYearInput,
      ip?: string,
    ): Promise<AcademicYearRecord> {
      const { startDate, endDate, ...input } = parse(
        createAcademicYearSchema,
        rawInput,
      );
      const data = {
        ...input,
        startDate: toDay(startDate),
        endDate: toDay(endDate),
      };
      return change(repository, async (repo) => {
        await checkYear(repo, data);
        const saved = await repo.createAcademicYear(data);
        await repo.audit({
          ...actor(access, ip),
          action: 'academic_year.create',
          resource: 'academic_year',
          resourceId: saved.id,
          after: saved,
        });
        return saved;
      });
    },

    updateAcademicYear(
      access: Access,
      id: string,
      rawInput: UpdateAcademicYearInput,
      ip?: string,
    ): Promise<AcademicYearRecord> {
      const input = parse(updateAcademicYearSchema, rawInput);
      return change(repository, async (repo) => {
        const before = await repo.findAcademicYearById(id);
        if (!before) throw missing('Academic year');
        const next = {
          name: input.name ?? before.name,
          startDate: input.startDate
            ? toDay(input.startDate)
            : before.startDate,
          endDate: input.endDate ? toDay(input.endDate) : before.endDate,
        };
        await checkYear(repo, next, id);
        const left = (await repo.findSemesters(id)).find(
          (semester) =>
            semester.startDate < next.startDate ||
            semester.endDate > next.endDate,
        );
        if (left) {
          throw inUse(
            `"${left.name}" would fall outside these dates. Change the semester first.`,
          );
        }
        const earlier = await repo.findCalendarDays({
          academicYearId: id,
          endDate: addDays(next.startDate, -1),
          pageSize: 1,
        });
        const later = await repo.findCalendarDays({
          academicYearId: id,
          startDate: addDays(next.endDate, 1),
          pageSize: 1,
        });
        const outside = earlier.total + later.total;
        if (outside > 0) {
          throw inUse(
            `${plural(outside, 'calendar date')} would fall outside these dates. Remove them first.`,
          );
        }
        const saved = await repo.updateAcademicYear(id, {
          ...next,
          isCurrent: input.isCurrent,
          status: input.status,
        });
        if (next.name !== before.name) {
          await repo.renameRestrictedHolidayYear(before.name, next.name);
        }
        await repo.audit({
          ...actor(access, ip),
          action: 'academic_year.update',
          resource: 'academic_year',
          resourceId: id,
          before,
          after: saved,
        });
        return saved;
      });
    },

    setCurrentAcademicYear(
      access: Access,
      id: string,
      ip?: string,
    ): Promise<AcademicYearRecord> {
      return change(repository, async (repo) => {
        if (!(await repo.findAcademicYearById(id)))
          throw missing('Academic year');
        const saved = await repo.setCurrentAcademicYear(id);
        await repo.audit({
          ...actor(access, ip),
          action: 'academic_year.set_current',
          resource: 'academic_year',
          resourceId: id,
        });
        return saved;
      });
    },

    deleteAcademicYear(access: Access, id: string, ip?: string): Promise<void> {
      return change(repository, async (repo) => {
        const year = await repo.findAcademicYearById(id);
        if (!year) throw missing('Academic year');
        if (year.isCurrent) {
          throw inUse(
            `"${year.name}" is the current academic year. Mark another year as current first.`,
          );
        }
        const semesters = (await repo.findSemesters(id)).length;
        const { total } = await repo.findCalendarDays({
          academicYearId: id,
          pageSize: 1,
        });
        const restricted = (
          await repo.findRestrictedHolidays({ annualYear: year.name })
        ).length;
        const appraisals = await repo.countAppraisals(id);
        const uses = [
          semesters && plural(semesters, 'semester'),
          total && plural(total, 'calendar date'),
          restricted && plural(restricted, 'restricted holiday'),
          appraisals && plural(appraisals, 'appraisal'),
        ].filter(Boolean);
        if (uses.length > 0) {
          throw inUse(
            `"${year.name}" cannot be deleted because it is used by ${uses.join(', ')}.`,
          );
        }
        await repo.deleteAcademicYear(id);
        await repo.audit({
          ...actor(access, ip),
          action: 'academic_year.delete',
          resource: 'academic_year',
          resourceId: id,
          before: year,
        });
      });
    },

    createSemester(
      access: Access,
      rawInput: CreateSemesterInput,
      ip?: string,
    ): Promise<SemesterRecord> {
      const input = parse(createSemesterSchema, rawInput);
      const dates = {
        startDate: toDay(input.startDate),
        endDate: toDay(input.endDate),
        teachingStartDate: optionalDay(input.teachingStartDate),
        teachingEndDate: optionalDay(input.teachingEndDate),
        examStartDate: optionalDay(input.examStartDate),
        examEndDate: optionalDay(input.examEndDate),
      };
      return change(repository, async (repo) => {
        const year = await repo.findAcademicYearById(input.academicYearId);
        if (!year) throw missing('Academic year');
        checkSemesterDates(dates, year, await repo.findSemesters(year.id));
        const saved = await repo.createSemester({
          academicYear: { connect: { id: year.id } },
          name: input.name,
          type: input.type,
          ...dates,
          isCurrent: input.isCurrent,
          status: input.status,
        });
        await repo.audit({
          ...actor(access, ip),
          action: 'semester.create',
          resource: 'semester',
          resourceId: saved.id,
          after: saved,
        });
        return saved;
      });
    },

    updateSemester(
      access: Access,
      id: string,
      rawInput: UpdateSemesterInput,
      ip?: string,
    ): Promise<SemesterRecord> {
      const input = parse(updateSemesterSchema, rawInput);
      return change(repository, async (repo) => {
        const before = await repo.findSemesterById(id);
        if (!before) throw missing('Semester');
        const year = await repo.findAcademicYearById(before.academicYearId);
        if (!year) throw missing('Academic year');
        const next = <T>(value: string | null | undefined, current: T) =>
          value === undefined ? current : optionalDay(value);
        const dates = {
          startDate: input.startDate
            ? toDay(input.startDate)
            : before.startDate,
          endDate: input.endDate ? toDay(input.endDate) : before.endDate,
          teachingStartDate: next(
            input.teachingStartDate,
            before.teachingStartDate,
          ),
          teachingEndDate: next(input.teachingEndDate, before.teachingEndDate),
          examStartDate: next(input.examStartDate, before.examStartDate),
          examEndDate: next(input.examEndDate, before.examEndDate),
        };
        checkSemesterDates(
          dates,
          year,
          (await repo.findSemesters(year.id)).filter(
            (semester) => semester.id !== id,
          ),
        );
        const saved = await repo.updateSemester(id, {
          name: input.name,
          type: input.type,
          ...dates,
          isCurrent: input.isCurrent,
          status: input.status,
        });
        await repo.audit({
          ...actor(access, ip),
          action: 'semester.update',
          resource: 'semester',
          resourceId: id,
          before,
          after: saved,
        });
        return saved;
      });
    },

    setCurrentSemester(
      access: Access,
      id: string,
      ip?: string,
    ): Promise<SemesterRecord> {
      return change(repository, async (repo) => {
        if (!(await repo.findSemesterById(id))) throw missing('Semester');
        const saved = await repo.setCurrentSemester(id);
        await repo.audit({
          ...actor(access, ip),
          action: 'semester.set_current',
          resource: 'semester',
          resourceId: id,
        });
        return saved;
      });
    },

    deleteSemester(access: Access, id: string, ip?: string): Promise<void> {
      return change(repository, async (repo) => {
        const semester = await repo.findSemesterById(id);
        if (!semester) throw missing('Semester');
        if (semester.isCurrent) {
          throw inUse(
            `"${semester.name}" is the current semester. Mark another semester as current first.`,
          );
        }
        const { total } = await repo.findCalendarDays({
          semesterId: id,
          pageSize: 1,
        });
        const duty = await repo.countOfficialDuty(
          semester.startDate,
          semester.endDate,
        );
        const uses = [
          total && plural(total, 'calendar date'),
          // Their yearly limit is counted by semester.
          duty && plural(duty, 'official duty request'),
        ].filter(Boolean);
        if (uses.length > 0) {
          throw inUse(
            `"${semester.name}" cannot be deleted because it is used by ${uses.join(', ')}.`,
          );
        }
        await repo.deleteSemester(id);
        await repo.audit({
          ...actor(access, ip),
          action: 'semester.delete',
          resource: 'semester',
          resourceId: id,
          before: semester,
        });
      });
    },
  };
}
