import { campusDay } from '../../common/campus-time.js';
import { escapeCsvCell } from '../../common/csv.js';
import { HttpError } from '../../common/http-error.js';
import type { Access } from '../auth/auth.service.js';
import type {
  GroupNotifier,
  Notifier,
} from '../notifications/notifications.service.js';
import {
  autoAllotSchema,
  createDutySchema,
  createSessionSchema,
  REPORTING_TIME,
  queryDutiesSchema,
  swapDecideSchema,
  swapRequestSchema,
  type AutoAllotInput,
  type CreateDutyInput,
  type CreateSessionInput,
  type QueryDutiesInput,
  type SwapDecideInput,
  type SwapRequestInput,
} from './exam-duty.schema.js';
import type {
  ExamDutyRecord,
  ExamDutyRepository,
  ExamSessionRecord,
  NewExamDuty,
} from './exam-duty.repository.js';

const isoDay = (date: Date) => new Date(date).toISOString().slice(0, 10);
const nameOf = (person?: { firstName: string; lastName: string } | null) =>
  person ? `${person.firstName} ${person.lastName}` : 'a colleague';

export interface SwapColleague {
  id: string;
  employeeCode: string;
  name: string;
  department: { code: string };
}

export interface ExamDutyService {
  listSessions(access: Access): Promise<ExamSessionRecord[]>;
  createSession(
    access: Access,
    input: CreateSessionInput,
  ): Promise<ExamSessionRecord>;
  listDuties(
    access: Access,
    query: QueryDutiesInput,
  ): Promise<ExamDutyRecord[]>;
  /** People to swap a duty with. Any member of staff may read these names. */
  listSwapColleagues(access: Access): Promise<SwapColleague[]>;
  createDuty(access: Access, input: CreateDutyInput): Promise<ExamDutyRecord>;
  autoAllot(
    access: Access,
    input: AutoAllotInput,
  ): Promise<{
    allottedCount: number;
    duties: ExamDutyRecord[];
    unallocatedRoomIds: number[];
  }>;
  requestSwap(
    access: Access,
    dutyId: string,
    input: SwapRequestInput,
    ip?: string,
  ): Promise<ExamDutyRecord>;
  decideSwap(
    access: Access,
    dutyId: string,
    input: SwapDecideInput,
    ip?: string,
  ): Promise<ExamDutyRecord>;
  exportCsv(access: Access, query: QueryDutiesInput): Promise<string>;
}

export function createExamDutyService(
  repo: ExamDutyRepository,
  notifier?: Notifier & GroupNotifier,
): ExamDutyService {
  function assertOwnDepartment(
    access: Access,
    departmentId: number | undefined,
    message: string,
  ) {
    if (access.scope !== 'department') return;
    if (access.departmentId === null || departmentId !== access.departmentId)
      throw new HttpError(403, 'FORBIDDEN', message);
  }

  async function findActiveFaculty(id: string) {
    const faculty = await repo.findFacultyById(id);
    if (!faculty || faculty.status !== 'ACTIVE') {
      throw new HttpError(
        404,
        'NOT_FOUND',
        'This person is not on the current staff list.',
      );
    }
    return faculty;
  }

  function assertExamDate(
    { startDate, endDate }: Pick<ExamSessionRecord, 'startDate' | 'endDate'>,
    date: string,
  ) {
    const [first, last] = [startDate, endDate].map((day) =>
      day.toISOString().slice(0, 10),
    ) as [string, string];
    if (date >= first && date <= last) return;
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      `Choose a date within this exam: ${first} to ${last}.`,
    );
  }

  async function assertRoomsExist(roomIds: number[]) {
    if (await repo.roomsExist(roomIds)) return;
    throw new HttpError(
      404,
      'NOT_FOUND',
      'A chosen room no longer exists. Refresh and choose the rooms again.',
    );
  }

  /** A duty that is over keeps the person who did it. */
  function assertNotPast(date: Date, consequence: string) {
    if (date >= campusDay()) return;
    throw new HttpError(
      409,
      'DUTY_PAST',
      `This exam duty was on ${isoDay(date)}, so ${consequence}`,
    );
  }

  /** Saves the swap step unless someone else changed the duty first. */
  async function changeSwap(...change: Parameters<typeof repo.updateSwap>) {
    const updated = await repo.updateSwap(...change);
    if (!updated) {
      throw new HttpError(
        409,
        'CONFLICT',
        'This exam duty has changed. Refresh and try again.',
      );
    }
    return updated;
  }

  return {
    async listSessions() {
      return repo.listSessions();
    },

    async createSession(access, rawInput) {
      const input = createSessionSchema.parse(rawInput);
      if (access.scope !== 'all') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only Admin and Principal can create exam sessions.',
        );
      }
      return repo.createSession({
        name: input.name,
        academicYear: input.academicYear,
        examType: input.examType,
        startDate: new Date(input.startDate),
        endDate: new Date(input.endDate),
        status: input.status,
        notes: input.notes ?? null,
      });
    },

    async listDuties(access, rawQuery) {
      const query = queryDutiesSchema.parse(rawQuery);
      const filters: Parameters<typeof repo.listDuties>[0] = {};
      if (query.sessionId) filters.sessionId = query.sessionId;
      if (query.date) filters.date = new Date(query.date);
      if (query.status) filters.status = query.status;

      if (access.scope === 'own') {
        if (!access.employeeId) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'Account not linked to an employee record.',
          );
        }
        filters.facultyId = access.employeeId;
      } else if (access.scope === 'department') {
        if (!access.departmentId) {
          throw new HttpError(
            403,
            'FORBIDDEN',
            'No department assigned to this account.',
          );
        }
        filters.departmentId = access.departmentId;
      } else if (query.facultyId) {
        filters.facultyId = query.facultyId;
      } else if (query.departmentId) {
        filters.departmentId = query.departmentId;
      }

      return repo.listDuties(filters);
    },

    async listSwapColleagues(access) {
      const faculty = await repo.findEligibleFaculty({
        excludeFacultyIds: access.employeeId ? [access.employeeId] : [],
      });
      return faculty.map((person) => ({
        id: person.id,
        employeeCode: person.employeeCode,
        name: `${person.firstName} ${person.lastName}`,
        department: { code: person.department.code },
      }));
    },

    async createDuty(access, rawInput) {
      const input = createDutySchema.parse(rawInput);
      if (access.scope === 'own') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Faculty cannot self-assign exam duties.',
        );
      }
      const faculty = await findActiveFaculty(input.facultyId);
      assertOwnDepartment(
        access,
        faculty.departmentId,
        'You can only assign exam duty in your own department.',
      );

      const session = await repo.findSessionById(input.sessionId);
      if (!session) {
        throw new HttpError(404, 'NOT_FOUND', 'Exam session not found.');
      }
      assertExamDate(session, input.date);

      const dutyDate = new Date(input.date);
      const sessionTime = input.sessionTime;
      const reportingTime = input.reportingTime || REPORTING_TIME[sessionTime];
      const role = input.role;

      // Check if faculty is on leave on dutyDate
      const facultyOnLeave = await repo.findFacultyOnLeave(dutyDate);
      if (facultyOnLeave.has(input.facultyId)) {
        throw new HttpError(
          409,
          'LEAVE_CLASH',
          'Selected faculty is on leave or official duty on this date.',
        );
      }

      // Check if faculty already has duty at that time
      const dutyClash = await repo.findDutyClash(
        input.facultyId,
        dutyDate,
        sessionTime,
      );
      if (dutyClash) {
        throw new HttpError(
          409,
          'FACULTY_CLASH',
          `Faculty is already assigned an exam duty on this date (${sessionTime} session).`,
        );
      }

      // Check room clash if room specified
      if (input.roomId) {
        await assertRoomsExist([input.roomId]);
        const roomClash = await repo.findRoomClash(
          input.roomId,
          dutyDate,
          sessionTime,
        );
        if (roomClash) {
          throw new HttpError(
            409,
            'ROOM_CLASH',
            `Room is already booked for another exam duty on this date (${sessionTime} session).`,
          );
        }
      }

      const [duty] = await repo.createDuties([
        {
          sessionId: input.sessionId,
          date: dutyDate,
          sessionTime,
          reportingTime,
          roomId: input.roomId ?? null,
          facultyId: input.facultyId,
          role,
          remarks: input.remarks ?? null,
        },
      ]);

      if (notifier) {
        await notifier.notifyEmployee(input.facultyId, {
          kind: 'exam.duty.assigned',
          title: 'Exam Invigilation Duty Assigned',
          body: `You have been assigned ${role} duty on ${input.date} (${sessionTime}). Reporting time: ${reportingTime}.`,
          link: '/exam-duty',
        });
      }

      return duty!;
    },

    async autoAllot(access, rawInput) {
      const input = autoAllotSchema.parse(rawInput);
      if (access.scope === 'own') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only exam administrators and HODs can run auto-allotment.',
        );
      }
      if (access.scope === 'department' && access.departmentId === null) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'No department assigned to this account.',
        );
      }

      const session = await repo.findSessionById(input.sessionId);
      if (!session) {
        throw new HttpError(404, 'NOT_FOUND', 'Exam session not found.');
      }
      assertExamDate(session, input.date);
      await assertRoomsExist(input.roomIds);

      const dutyDate = new Date(input.date);
      const sessionTime = input.sessionTime;
      const reportingTime = input.reportingTime || REPORTING_TIME[sessionTime];
      const [eligibleFaculty, onLeaveSet, dutyCounts] = await Promise.all([
        repo.findEligibleFaculty({
          departmentIds:
            access.scope === 'department'
              ? [access.departmentId!]
              : input.departmentIds,
          excludeFacultyIds: input.excludeFacultyIds,
        }),
        repo.findFacultyOnLeave(dutyDate),
        repo.countDutiesByFacultyInSession(input.sessionId),
      ]);

      // Filter candidates who are NOT on leave
      const availableCandidates: typeof eligibleFaculty = [];
      for (const faculty of eligibleFaculty) {
        if (onLeaveSet.has(faculty.id)) continue;
        const clash = await repo.findDutyClash(
          faculty.id,
          dutyDate,
          sessionTime,
        );
        if (clash) continue;
        availableCandidates.push(faculty);
      }

      // Sort candidates by lowest duties served so far (equitable distribution)
      availableCandidates.sort((a, b) => {
        const countA = dutyCounts.get(a.id) ?? 0;
        const countB = dutyCounts.get(b.id) ?? 0;
        if (countA !== countB) return countA - countB;
        return a.employeeCode.localeCompare(b.employeeCode);
      });

      const planned: NewExamDuty[] = [];
      const unallocatedRoomIds: number[] = [];

      for (let i = 0; i < input.roomIds.length; i++) {
        const roomId = input.roomIds[i]!;
        // Verify room isn't already occupied
        const roomClash = await repo.findRoomClash(
          roomId,
          dutyDate,
          sessionTime,
        );
        if (roomClash) {
          unallocatedRoomIds.push(roomId);
          continue;
        }

        const candidate = availableCandidates.shift();
        if (!candidate) {
          unallocatedRoomIds.push(roomId);
          continue;
        }

        planned.push({
          sessionId: input.sessionId,
          date: dutyDate,
          sessionTime,
          reportingTime,
          roomId,
          facultyId: candidate.id,
          role: 'INVIGILATOR',
          remarks: 'Auto-allotted via Fair Allocation Engine',
        });
      }
      const allotted =
        planned.length > 0 ? await repo.createDuties(planned) : [];

      await notifier?.notifyEmployees(
        allotted.map(({ facultyId }) => ({
          employeeId: facultyId,
          kind: 'exam.duty.assigned',
          title: 'Exam Invigilation Duty Assigned',
          body: `You are allotted exam duty on ${input.date} (${sessionTime}). Reporting: ${reportingTime}.`,
          link: '/exam-duty',
        })),
      );

      return {
        allottedCount: allotted.length,
        duties: allotted,
        unallocatedRoomIds,
      };
    },

    async requestSwap(access, dutyId, rawInput, ip) {
      const input = swapRequestSchema.parse(rawInput);
      const duty = await repo.findDutyById(dutyId);
      if (!duty) {
        throw new HttpError(404, 'NOT_FOUND', 'Exam duty not found.');
      }

      if (access.scope === 'own' && duty.facultyId !== access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You can only request a swap for your own exam duty.',
        );
      }
      assertOwnDepartment(
        access,
        duty.faculty?.departmentId,
        'You can only request swaps for exam duty in your own department.',
      );
      assertNotPast(duty.date, 'it can no longer be swapped.');

      if (duty.facultyId === input.swapWithFacultyId) {
        throw new HttpError(
          400,
          'INVALID_SWAP',
          'Cannot swap duty with yourself.',
        );
      }
      const colleague = await findActiveFaculty(input.swapWithFacultyId);

      const dutyDate = new Date(duty.date);

      // Check if target faculty is on leave
      const onLeave = await repo.findFacultyOnLeave(dutyDate);
      if (onLeave.has(input.swapWithFacultyId)) {
        throw new HttpError(
          409,
          'TARGET_ON_LEAVE',
          'Substitute faculty is on leave or official duty on this date.',
        );
      }

      // Check if target faculty has a clash
      const clash = await repo.findDutyClash(
        input.swapWithFacultyId,
        dutyDate,
        duty.sessionTime,
      );
      if (clash) {
        throw new HttpError(
          409,
          'TARGET_DUTY_CLASH',
          'Substitute faculty already has an exam duty on this date and session.',
        );
      }

      const updated = await changeSwap(
        duty,
        {
          status: 'SWAP_REQUESTED',
          swapWithFacultyId: input.swapWithFacultyId,
          swapReason: input.reason,
          swapStatus: 'PENDING',
        },
        { actorUserId: access.userId, action: 'exam_duty.swap_request', ip },
      );

      if (notifier) {
        const day = isoDay(duty.date);
        const holder = nameOf(duty.faculty);
        const taker = nameOf(updated.swapWithFaculty);
        // An HOD or the college office can ask for someone else's duty.
        if (access.employeeId !== duty.facultyId) {
          await notifier.notifyEmployee(duty.facultyId, {
            kind: 'exam.duty.swap_request',
            title: 'Swap Proposed for Your Exam Duty',
            body: `Your exam duty on ${day} is proposed to move to ${taker}. It stays yours until the swap is approved.`,
            link: '/exam-duty',
          });
        }
        await notifier.notifyEmployee(input.swapWithFacultyId, {
          kind: 'exam.duty.swap_request',
          title: 'Exam Duty Swap Request',
          body: `The exam duty of ${holder} on ${day} is proposed to move to you.`,
          link: '/exam-duty',
        });

        // An HOD can decide only a swap inside the department that they are
        // not part of; otherwise the Principal is told.
        const departmentId = duty.faculty?.departmentId ?? null;
        const isHodCase =
          departmentId !== null &&
          colleague.departmentId === departmentId &&
          (await repo.hasOtherHod(departmentId, [
            duty.facultyId,
            input.swapWithFacultyId,
          ]));
        await notifier.notifyRole(
          isHodCase ? 'HOD' : 'Principal',
          isHodCase ? departmentId : null,
          {
            kind: 'exam.duty.swap_pending',
            title: 'Exam Duty Swap Waiting for Approval',
            body: `The exam duty of ${holder} on ${day} is proposed to move to ${taker}.`,
            link: '/exam-duty',
          },
          access.employeeId ?? undefined,
        );
      }

      return updated;
    },

    async decideSwap(access, dutyId, rawInput, ip) {
      const input = swapDecideSchema.parse(rawInput);
      if (access.scope === 'own') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only HODs and Exam Cell can approve or reject duty swaps.',
        );
      }

      const duty = await repo.findDutyById(dutyId);
      if (!duty) {
        throw new HttpError(404, 'NOT_FOUND', 'Exam duty not found.');
      }
      assertOwnDepartment(
        access,
        duty.faculty?.departmentId,
        'You can only decide swaps in your own department.',
      );
      if (duty.status !== 'SWAP_REQUESTED' || !duty.swapWithFacultyId) {
        throw new HttpError(
          400,
          'INVALID_STATUS',
          'No pending swap request on this duty.',
        );
      }
      if (
        access.employeeId === duty.facultyId ||
        access.employeeId === duty.swapWithFacultyId
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'You are part of this swap. Ask the Principal or HR Admin to decide it.',
        );
      }

      if (input.decision === 'APPROVED') {
        assertOwnDepartment(
          access,
          duty.swapWithFaculty?.departmentId,
          'This swap moves the duty to another department. Ask the Principal or HR Admin to approve it.',
        );
        assertNotPast(
          duty.date,
          'the swap can no longer be approved. Reject it instead.',
        );
        // Both may have changed since the swap was asked for.
        await findActiveFaculty(duty.swapWithFacultyId);
        const away = await repo.findFacultyOnLeave(new Date(duty.date));
        if (away.has(duty.swapWithFacultyId)) {
          throw new HttpError(
            409,
            'TARGET_ON_LEAVE',
            'This colleague now has leave or official duty that day, approved or waiting. Decide that first, or reject the swap.',
          );
        }
        const updated = await changeSwap(
          duty,
          {
            facultyId: duty.swapWithFacultyId,
            status: 'SWAPPED',
            swapStatus: 'APPROVED',
            remarks: input.remarks ?? 'Swap approved and faculty reassigned',
          },
          { actorUserId: access.userId, action: 'exam_duty.swap_approve', ip },
        );

        if (notifier) {
          await notifier.notifyEmployee(duty.facultyId, {
            kind: 'exam.duty.swap_approved',
            title: 'Exam Duty Swap Approved',
            body: `Your exam duty on ${isoDay(duty.date)} has been moved to ${nameOf(duty.swapWithFaculty)}.`,
            link: '/exam-duty',
          });

          await notifier.notifyEmployee(duty.swapWithFacultyId, {
            kind: 'exam.duty.assigned',
            title: 'Exam Duty Reassigned (Swap Approved)',
            body: `You are now assigned exam duty on ${isoDay(duty.date)}.`,
            link: '/exam-duty',
          });
        }

        return updated;
      }

      const updated = await changeSwap(
        duty,
        {
          status: 'ASSIGNED',
          swapStatus: 'REJECTED',
          remarks: input.remarks ?? 'Swap request was rejected.',
        },
        { actorUserId: access.userId, action: 'exam_duty.swap_reject', ip },
      );

      if (notifier) {
        await notifier.notifyEmployee(duty.facultyId, {
          kind: 'exam.duty.swap_rejected',
          title: 'Exam Duty Swap Rejected',
          body: `The swap of your exam duty on ${isoDay(duty.date)} was rejected.`,
          link: '/exam-duty',
        });
      }

      return updated;
    },

    async exportCsv(access, rawQuery) {
      const duties = await this.listDuties(access, rawQuery);
      const rows = [
        [
          'Date',
          'Session Time',
          'Reporting Time',
          'Hall / Room',
          'Faculty Code',
          'Faculty Name',
          'Department',
          'Designation',
          'Role',
          'Status',
          'Contact Phone',
        ],
      ];

      for (const d of duties) {
        rows.push([
          new Date(d.date).toISOString().slice(0, 10),
          d.sessionTime,
          d.reportingTime,
          d.room?.name ?? 'Unassigned',
          d.faculty?.employeeCode ?? '',
          `${d.faculty?.firstName ?? ''} ${d.faculty?.lastName ?? ''}`.trim(),
          d.faculty?.department?.name ?? '',
          d.faculty?.designation?.name ?? '',
          d.role,
          d.status,
          d.faculty?.phone ?? '',
        ]);
      }

      return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    },
  };
}
