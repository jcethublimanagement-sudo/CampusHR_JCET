import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import type {
  EmployeeStatus,
  ExamDutyRole,
  ExamDutySession,
  ExamDutyStatus,
  ExamDutySwapStatus,
  ExamSessionStatus,
  ExamType,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { isUniqueViolation } from '../number-taken.js';

export interface ExamSessionRecord {
  id: string;
  name: string;
  academicYear: string;
  examType: ExamType;
  startDate: Date;
  endDate: Date;
  status: ExamSessionStatus;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  _count?: { duties: number };
}

export interface ExamDutyRecord {
  id: string;
  sessionId: string;
  session?: { id: string; name: string; examType: ExamType };
  date: Date;
  sessionTime: ExamDutySession;
  reportingTime: string;
  roomId: number | null;
  room?: { id: number; name: string } | null;
  facultyId: string;
  faculty?: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    departmentId: number;
    department?: { id: number; code: string; name: string };
    designation?: { id: number; name: string };
    phone: string | null;
    email: string;
  };
  role: ExamDutyRole;
  status: ExamDutyStatus;
  swapWithFacultyId: string | null;
  swapWithFaculty?: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    departmentId: number;
  } | null;
  swapReason: string | null;
  swapStatus: ExamDutySwapStatus | null;
  remarks: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewExamDuty {
  sessionId: string;
  date: Date;
  sessionTime: ExamDutySession;
  reportingTime: string;
  roomId: number | null;
  facultyId: string;
  role: ExamDutyRole;
  remarks: string | null;
}

export interface ExamDutyRepository {
  findSessionById(id: string): Promise<ExamSessionRecord | null>;
  listSessions(): Promise<ExamSessionRecord[]>;
  createSession(data: {
    name: string;
    academicYear: string;
    examType: ExamType;
    startDate: Date;
    endDate: Date;
    status: ExamSessionStatus;
    notes?: string | null;
  }): Promise<ExamSessionRecord>;

  findDutyById(id: string): Promise<ExamDutyRecord | null>;
  listDuties(filters: {
    sessionId?: string;
    date?: Date;
    facultyId?: string;
    departmentId?: number;
    status?: ExamDutyStatus;
  }): Promise<ExamDutyRecord[]>;

  findDutyClash(
    facultyId: string,
    date: Date,
    sessionTime: ExamDutySession,
    excludeId?: string,
  ): Promise<ExamDutyRecord | null>;

  findRoomClash(
    roomId: number,
    date: Date,
    sessionTime: ExamDutySession,
    excludeId?: string,
  ): Promise<ExamDutyRecord | null>;

  /** Whether every one of these different room ids is a real room. */
  roomsExist(roomIds: number[]): Promise<boolean>;

  /** Saves all of the duties or none, and returns them in the same order. */
  createDuties(duties: NewExamDuty[]): Promise<ExamDutyRecord[]>;

  /**
   * Requests or decides a swap, with its audit entry. Null when the duty or
   * its swap is no longer as `before` says.
   */
  updateSwap(
    before: Pick<
      ExamDutyRecord,
      'id' | 'facultyId' | 'status' | 'swapWithFacultyId'
    >,
    data: Partial<{
      facultyId: string;
      status: ExamDutyStatus;
      remarks: string;
      swapWithFacultyId: string;
      swapReason: string;
      swapStatus: ExamDutySwapStatus;
    }>,
    audit: Pick<AuditEntry, 'actorUserId' | 'action' | 'ip'>,
  ): Promise<ExamDutyRecord | null>;

  /** Whether an HOD outside these people can decide for the department. */
  hasOtherHod(departmentId: number, employeeIds: string[]): Promise<boolean>;

  countDutiesByFacultyInSession(
    sessionId: string,
  ): Promise<Map<string, number>>;

  findEligibleFaculty(options?: {
    departmentIds?: number[];
    excludeFacultyIds?: string[];
  }): Promise<
    Array<{
      id: string;
      employeeCode: string;
      firstName: string;
      lastName: string;
      departmentId: number;
      department: { id: number; code: string; name: string };
      designation: { id: number; name: string };
    }>
  >;

  findFacultyById(
    id: string,
  ): Promise<{ departmentId: number; status: EmployeeStatus } | null>;

  /** Anyone on leave or On Duty that day, approved or waiting. */
  findFacultyOnLeave(date: Date): Promise<Set<string>>;
}

const dutySelect = {
  id: true,
  sessionId: true,
  session: { select: { id: true, name: true, examType: true } },
  date: true,
  sessionTime: true,
  reportingTime: true,
  roomId: true,
  room: { select: { id: true, name: true } },
  facultyId: true,
  faculty: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      departmentId: true,
      department: { select: { id: true, code: true, name: true } },
      designation: { select: { id: true, name: true } },
      phone: true,
      email: true,
    },
  },
  role: true,
  status: true,
  swapWithFacultyId: true,
  swapWithFaculty: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      departmentId: true,
    },
  },
  swapReason: true,
  swapStatus: true,
  remarks: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function createExamDutyRepository(
  prisma: PrismaClient,
): ExamDutyRepository {
  return {
    async findSessionById(id: string) {
      return prisma.examSession.findUnique({
        where: { id },
        include: { _count: { select: { duties: true } } },
      });
    },

    async listSessions() {
      return prisma.examSession.findMany({
        orderBy: { startDate: 'desc' },
        include: { _count: { select: { duties: true } } },
      });
    },

    async createSession(data) {
      return prisma.examSession.create({ data });
    },

    async findDutyById(id: string) {
      return prisma.examDuty.findUnique({
        where: { id },
        select: dutySelect,
      });
    },

    async listDuties(filters) {
      const where: Prisma.ExamDutyWhereInput = {};
      if (filters.sessionId) where.sessionId = filters.sessionId;
      if (filters.date) where.date = filters.date;
      if (filters.facultyId) where.facultyId = filters.facultyId;
      if (filters.status) where.status = filters.status;
      if (filters.departmentId) {
        where.faculty = { departmentId: filters.departmentId };
      }

      return prisma.examDuty.findMany({
        where,
        select: dutySelect,
        orderBy: [{ date: 'asc' }, { sessionTime: 'asc' }],
      });
    },

    async findDutyClash(facultyId, date, sessionTime, excludeId) {
      return prisma.examDuty.findFirst({
        where: {
          facultyId,
          date,
          sessionTime,
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: dutySelect,
      });
    },

    async findRoomClash(roomId, date, sessionTime, excludeId) {
      return prisma.examDuty.findFirst({
        where: {
          roomId,
          date,
          sessionTime,
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: dutySelect,
      });
    },

    async roomsExist(roomIds) {
      const found = await prisma.room.count({ where: { id: { in: roomIds } } });
      return found === roomIds.length;
    },

    async createDuties(duties) {
      const created = await prisma.examDuty
        .createManyAndReturn({ data: duties, select: { id: true } })
        .catch((error: unknown) => {
          // One duty per person and session: they were given another since.
          if (!isUniqueViolation(error)) throw error;
          throw new HttpError(
            409,
            'FACULTY_CLASH',
            'Someone was given another exam duty at the same moment. Try again.',
          );
        });
      const saved = await prisma.examDuty.findMany({
        where: { id: { in: created.map(({ id }) => id) } },
        select: dutySelect,
      });
      return duties.map(({ facultyId }) =>
        saved.find((duty) => duty.facultyId === facultyId)!,
      );
    },

    async updateSwap(
      { id, facultyId, status, swapWithFacultyId },
      data,
      audit,
    ) {
      const view = (duty: {
        status: ExamDutyStatus;
        facultyId: string;
        swapWithFacultyId: string | null;
      }) => ({
        status: duty.status,
        facultyId: duty.facultyId,
        swapWithFacultyId: duty.swapWithFacultyId,
      });
      try {
        return await prisma.$transaction(async (tx) => {
          const { count } = await tx.examDuty.updateMany({
            where: { id, facultyId, status, swapWithFacultyId },
            data,
          });
          if (count === 0) return null;
          const saved = await tx.examDuty.findUniqueOrThrow({
            where: { id },
            select: dutySelect,
          });
          await writeAudit(tx, {
            ...audit,
            resource: 'exam_duty',
            resourceId: id,
            before: view({ status, facultyId, swapWithFacultyId }),
            after: view(saved),
          });
          return saved;
        });
      } catch (error) {
        // One duty per person and session: they were given another since.
        if (!isUniqueViolation(error)) throw error;
        throw new HttpError(
          409,
          'TARGET_DUTY_CLASH',
          'Substitute faculty already has an exam duty on this date and session.',
        );
      }
    },

    async hasOtherHod(departmentId, employeeIds) {
      const others = await prisma.user.count({
        where: {
          status: 'ACTIVE',
          role: { name: 'HOD' },
          employee: { departmentId, id: { notIn: employeeIds } },
        },
      });
      return others > 0;
    },

    async countDutiesByFacultyInSession(sessionId) {
      const grouped = await prisma.examDuty.groupBy({
        by: ['facultyId'],
        where: { sessionId },
        _count: { _all: true },
      });
      const map = new Map<string, number>();
      for (const item of grouped) {
        map.set(item.facultyId, item._count._all);
      }
      return map;
    },

    async findEligibleFaculty(options) {
      const where: Prisma.EmployeeWhereInput = {
        status: 'ACTIVE',
        designation: { category: 'TEACHING' },
      };
      if (options?.departmentIds && options.departmentIds.length > 0) {
        where.departmentId = { in: options.departmentIds };
      }
      if (options?.excludeFacultyIds && options.excludeFacultyIds.length > 0) {
        where.id = { notIn: options.excludeFacultyIds };
      }

      return prisma.employee.findMany({
        where,
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          departmentId: true,
          department: { select: { id: true, code: true, name: true } },
          designation: { select: { id: true, name: true } },
        },
        orderBy: [{ departmentId: 'asc' }, { employeeCode: 'asc' }],
      });
    },

    findFacultyById(id) {
      return prisma.employee.findUnique({
        where: { id },
        select: { departmentId: true, status: true },
      });
    },

    async findFacultyOnLeave(date: Date) {
      const onDate = { startDate: { lte: date }, endDate: { gte: date } };
      const away = await Promise.all([
        prisma.leaveRequest.findMany({
          where: { ...onDate, status: { in: ['APPROVED', 'PENDING'] } },
          select: { employeeId: true },
        }),
        prisma.onDutyRequest.findMany({
          where: {
            ...onDate,
            status: { in: ['APPROVED', 'RECOMMENDED', 'PENDING'] },
          },
          select: { employeeId: true },
        }),
      ]);
      return new Set(away.flat().map((row) => row.employeeId));
    },
  };
}
