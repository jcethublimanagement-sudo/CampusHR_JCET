import { HttpError } from '../../common/http-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { hasHodReviewer } from '../departments/acting-hod.js';
import type { Access } from '../auth/auth.service.js';
import type { Notifier } from '../notifications/notifications.service.js';
import {
  createOnDutySchema,
  queryOnDutySchema,
  reviewOnDutySchema,
  uploadCertificateSchema,
  resolveOnDutyLeaveType,
  DEFAULT_ON_DUTY_LEAVE_MAPPING,
  type CreateOnDutyInput,
  type QueryOnDutyInput,
  type ReviewOnDutyInput,
  type UploadCertificateInput,
} from './on-duty.schema.js';
export { resolveOnDutyLeaveType, DEFAULT_ON_DUTY_LEAVE_MAPPING };
import type {
  OnDutyMetrics,
  OnDutyRecord,
  OnDutyRepository,
} from './on-duty.repository.js';
import { coverDuring, type LostClass } from '../substitution/lost-cover.js';
import { lostCoverAlert } from '../substitution/substitution.service.js';
import { isWriteConflict } from '../../common/write-conflict.js';
import {
  assertNoOtherRecord,
  assertSemesterLimit,
} from '../leave/semester-limit.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ON_DUTY_SPAN_DAYS = 366;

export function calculateWorkingDays(
  startDateStr: string,
  endDateStr: string,
): {
  totalDays: number;
  dates: Date[];
} {
  const start = new Date(`${startDateStr}T00:00:00Z`);
  const end = new Date(`${endDateStr}T00:00:00Z`);

  if (start > end) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Start date cannot be after end date.',
    );
  }

  const dates: Date[] = [];
  const current = new Date(start);

  while (current <= end) {
    // 0 = Sunday (colleges are off on Sundays)
    if (current.getUTCDay() !== 0) {
      dates.push(new Date(current));
    }
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return { totalDays: dates.length, dates };
}

/** How the reader may decide a request now; null when it is not their turn. */
export type ReviewAs = 'RECOMMEND' | 'APPROVE' | null;
type ReviewableRecord = OnDutyRecord & { reviewAs: ReviewAs };

export interface OnDutyService {
  list(
    access: Access,
    rawQuery: QueryOnDutyInput,
  ): Promise<{
    data: ReviewableRecord[];
    metrics: OnDutyMetrics;
    meta: {
      page: number;
      pageSize: number;
      total: number;
    };
  }>;
  getById(access: Access, id: string): Promise<ReviewableRecord>;
  apply(access: Access, rawInput: CreateOnDutyInput): Promise<OnDutyRecord>;
  review(
    access: Access,
    id: string,
    rawInput: ReviewOnDutyInput,
    ip?: string,
  ): Promise<OnDutyRecord>;
  uploadCertificate(
    access: Access,
    id: string,
    rawInput: UploadCertificateInput,
  ): Promise<OnDutyRecord>;
  cancel(access: Access, id: string, ip?: string): Promise<OnDutyRecord>;
}

export interface OnDutyCalendarChecker {
  getWorkingDatesBetween(
    startDate: string,
    endDate: string,
    context?: { departmentId?: number | null; employeeType?: string | null },
  ): Promise<Date[]>;
}

export function createOnDutyService(
  repo: OnDutyRepository,
  notifier?: Notifier,
  calendarService?: OnDutyCalendarChecker,
): OnDutyService {
  async function resolveWorkingDays(
    startDateStr: string,
    endDateStr: string,
    context?: { departmentId?: number | null; employeeType?: string | null },
  ): Promise<{ totalDays: number; dates: Date[] }> {
    const spanDays =
      (Date.parse(endDateStr) - Date.parse(startDateStr)) / DAY_MS + 1;
    if (spanDays > MAX_ON_DUTY_SPAN_DAYS) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        `On-duty requests cannot exceed ${MAX_ON_DUTY_SPAN_DAYS} days.`,
      );
    }
    if (!calendarService) {
      return calculateWorkingDays(startDateStr, endDateStr);
    }
    const dates = await calendarService.getWorkingDatesBetween(
      startDateStr,
      endDateStr,
      context,
    );
    return { totalDays: dates.length, dates };
  }
  /** Who takes the HOD step, and the HODs whose own requests skip it. */
  const loadHods = async (departmentId?: number) => {
    const [reviewers, heads] = await Promise.all([
      repo.hodReviewers(departmentId),
      repo.headIds(departmentId),
    ]);
    return { reviewers, heads };
  };
  type Hods = Awaited<ReturnType<typeof loadHods>>;

  /** An Acting HOD must not decide for the HOD who appointed them. */
  const hasHodStep = (
    { reviewers, heads }: Hods,
    departmentId: number,
    employeeId: string,
  ) =>
    !heads.includes(employeeId) &&
    hasHodReviewer(reviewers, departmentId, employeeId);

  /**
   * After the HOD step, which only the Principal may skip, unless the
   * department has nobody to take it.
   */
  const awaitsHod = (access: Access, request: OnDutyRecord, hods: Hods) =>
    request.status === 'PENDING' &&
    access.role !== 'Principal' &&
    !(
      access.actingHod && access.departmentId === request.employee.departmentId
    ) &&
    hasHodStep(hods, request.employee.departmentId, request.employeeId);

  /** Adds `reviewAs`, so the apps show only decisions the server accepts. */
  async function withReviewAs(
    access: Access,
    rows: OnDutyRecord[],
  ): Promise<ReviewableRecord[]> {
    const canDecide = access.scope === 'all' || access.scope === 'department';
    const hods =
      canDecide && rows.some(({ status }) => status === 'PENDING')
        ? await loadHods()
        : { reviewers: [], heads: [] };
    const reviewAs = (request: OnDutyRecord): ReviewAs => {
      if (
        !canDecide ||
        request.employeeId === access.employeeId ||
        !['PENDING', 'RECOMMENDED'].includes(request.status)
      )
        return null;
      if (access.scope === 'department')
        return request.status === 'PENDING' &&
          !hods.heads.includes(request.employeeId)
          ? 'RECOMMEND'
          : null;
      return awaitsHod(access, request, hods) ? null : 'APPROVE';
    };
    return rows.map((row) => ({ ...row, reviewAs: reviewAs(row) }));
  }

  /**
   * What waits for this reviewer. The Principal may also decide before the
   * HOD does, but those requests are not waiting for them.
   */
  async function queueWhere(
    access: Access,
  ): Promise<Prisma.OnDutyRequestWhereInput> {
    const notOwn = access.employeeId
      ? { NOT: { employeeId: access.employeeId } }
      : {};
    const { reviewers, heads } = await loadHods();
    if (access.scope !== 'all')
      return { ...notOwn, status: 'PENDING', employeeId: { notIn: heads } };
    const applicants: Prisma.EmployeeWhereInput[] = [
      { departmentId: { notIn: reviewers.map((r) => r.departmentId) } },
      { id: { in: heads } },
      // The only reviewer cannot decide their own request.
      {
        id: {
          in: reviewers
            .filter(
              (r) => !hasHodReviewer(reviewers, r.departmentId, r.employeeId),
            )
            .map((r) => r.employeeId),
        },
      },
    ];
    return {
      ...notOwn,
      OR: [
        { status: 'RECOMMENDED' },
        { status: 'PENDING', employee: { OR: applicants } },
      ],
    };
  }

  async function transition(
    request: OnDutyRecord,
    data: Parameters<OnDutyRepository['transition']>[2],
    audit: Parameters<OnDutyRepository['transition']>[3],
    attendance?: Parameters<OnDutyRepository['transition']>[4],
  ) {
    let lostClasses: LostClass[] = [];
    const updated = await repo.transition(
      request.id,
      request.status,
      data,
      audit,
      attendance,
      data.status === 'RECOMMENDED' || data.status === 'APPROVED'
        ? {
            employeeId: request.employeeId,
            run: async (tx) => {
              await assertNoOtherRecord(
                tx,
                request.employeeId,
                'leave',
                { start: request.startDate, end: request.endDate },
                'This person also has',
              );
              if (data.status === 'APPROVED')
                lostClasses = await coverDuring(tx, {
                  ...request,
                  halfDay: null,
                });
            },
          }
        : undefined,
    );
    if (!updated) {
      throw new HttpError(
        409,
        'CONFLICT',
        'This On-Duty request has changed. Refresh and try again.',
      );
    }
    // Classes this person was covering need someone else.
    for (const departmentId of new Set(
      lostClasses.map(({ entry }) => entry.departmentId),
    )) {
      await notifier?.notifyRole(
        'HOD',
        departmentId,
        lostCoverAlert(
          `${request.employee.firstName} ${request.employee.lastName}`,
          lostClasses.filter(
            ({ entry }) => entry.departmentId === departmentId,
          ),
          'on official duty',
        ),
      );
    }
    return updated;
  }

  function applyScope(
    access: Access,
    queryDept?: number,
    queryEmp?: string,
    view?: string,
  ): Prisma.OnDutyRequestWhereInput {
    // If user explicitly asks for "my-requests"
    if (view === 'my-requests') {
      if (!access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'No employee record linked to account.',
        );
      }
      return { employeeId: access.employeeId };
    }

    if (access.scope === 'own') {
      if (!access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'No employee record linked to account.',
        );
      }
      return { employeeId: access.employeeId };
    }

    if (access.scope === 'department') {
      if (access.departmentId === null) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'No department linked to user account.',
        );
      }
      return {
        employee: { departmentId: access.departmentId },
      };
    }

    if (access.scope === 'all') {
      const where: Prisma.OnDutyRequestWhereInput = {};
      if (queryDept) where.employee = { departmentId: queryDept };
      if (queryEmp) where.employeeId = queryEmp;
      return where;
    }

    throw new HttpError(
      403,
      'FORBIDDEN',
      'Insufficient permissions for On-Duty.',
    );
  }

  return {
    async list(access, rawQuery) {
      const query = queryOnDutySchema.parse(rawQuery);
      const scopedWhere = applyScope(
        access,
        query.departmentId,
        query.employeeId,
        query.view,
      );

      const where: Prisma.OnDutyRequestWhereInput = {
        AND: [
          scopedWhere,
          query.view === 'approvals-queue' ? await queueWhere(access) : {},
          query.status ? { status: query.status } : {},
          query.category ? { category: query.category } : {},
          query.startDate
            ? { startDate: { gte: new Date(`${query.startDate}T00:00:00Z`) } }
            : {},
          query.endDate
            ? { endDate: { lte: new Date(`${query.endDate}T00:00:00Z`) } }
            : {},
        ],
      };

      const [paged, metrics] = await Promise.all([
        repo.list(where, {
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        repo.getMetrics(scopedWhere),
      ]);

      return {
        data: await withReviewAs(access, paged.rows),
        metrics,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: paged.total,
        },
      };
    },

    async getById(access, id) {
      const request = await repo.findById(id);
      if (!request) {
        throw new HttpError(404, 'NOT_FOUND', 'On-Duty request not found.');
      }

      if (access.scope === 'own' && request.employeeId !== access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Cannot view other staff requests.',
        );
      }

      if (
        access.scope === 'department' &&
        request.employee.departmentId !== access.departmentId
      ) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Request belongs to another department.',
        );
      }

      return (await withReviewAs(access, [request]))[0]!;
    },

    async apply(access, rawInput) {
      if (!access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'No employee record linked to account.',
        );
      }

      const input = createOnDutySchema.parse(rawInput);
      const employee = await repo.findEmployee(access.employeeId);
      if (!employee) {
        throw new HttpError(404, 'NOT_FOUND', 'Employee record not found.');
      }

      if (employee.designation.category === 'NON_TEACHING') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'OOD and ODE are for teaching staff. Non-teaching staff can use compensatory off.',
        );
      }

      const { totalDays } = await resolveWorkingDays(
        input.startDate,
        input.endDate,
        {
          departmentId: employee.departmentId,
          employeeType: employee.designation.category,
        },
      );
      if (totalDays === 0) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'The selected dates fall only on non-working days.',
        );
      }

      // A request with no HOD above it (the HOD's or Acting HOD's own, or a
      // department without one) goes straight to the Principal instead of waiting forever;
      // the Principal's own goes to the Super Admin.
      const needsHod =
        access.role !== 'Principal' &&
        !access.actingHod &&
        hasHodStep(
          await loadHods(employee.departmentId),
          employee.departmentId,
          employee.id,
        );
      const startDate = new Date(`${input.startDate}T00:00:00Z`);
      const data = {
        employee: { connect: { id: access.employeeId } },
        category: input.category,
        title: input.title,
        description: input.description,
        venue: input.venue,
        startDate,
        endDate: new Date(`${input.endDate}T00:00:00Z`),
        totalDays,
        status: needsHod ? 'PENDING' : 'RECOMMENDED',
        attachmentUrl: input.attachmentUrl,
        attachmentName: input.attachmentName,
      } satisfies Parameters<typeof repo.create>[0];
      const created = await repo
        .create(data, async (tx) => {
          const dates = { start: startDate, end: data.endDate };
          for (const kind of ['onDuty', 'leave'] as const) {
            await assertNoOtherRecord(
              tx,
              employee.id,
              kind,
              dates,
              'You already have',
            );
          }
          await assertSemesterLimit(
            tx,
            employee.id,
            { category: input.category },
            { ...dates, days: totalDays },
          );
        })
        .catch((error: unknown) => {
          if (!isWriteConflict(error)) throw error;
          throw new HttpError(
            409,
            'ON_DUTY_CHANGED',
            'Another of your requests was saved at the same time. Try again.',
          );
        });

      // Notify leadership of application
      if (notifier) {
        await notifier.notifyRole(
          needsHod
            ? 'HOD'
            : access.role === 'Principal'
              ? 'Super Admin'
              : 'Principal',
          needsHod ? employee.departmentId : null,
          {
            kind: 'on_duty_applied',
            title: 'New On-Duty Application',
            body: `${employee.firstName} ${employee.lastName} applied for On-Duty: ${input.title} (${totalDays} ${totalDays === 1 ? 'day' : 'days'}).`,
            link: `/on-duty?request=${created.id}`,
          },
          access.employeeId,
        );
      }

      return created;
    },

    async review(access, id, rawInput, ip) {
      const auditAs = (action: string) => ({
        actorUserId: access.userId,
        action: `on_duty.${action}`,
        ip,
      });
      const input = reviewOnDutySchema.parse(rawInput);
      const request = await repo.findById(id);
      if (!request) {
        throw new HttpError(404, 'NOT_FOUND', 'On-Duty request not found.');
      }
      if (request.employeeId === access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Someone else has to decide your own On-Duty request.',
        );
      }

      const isHod = access.scope === 'department';
      const isExecutive = access.scope === 'all';

      if (!isHod && !isExecutive) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only HOD and Principal can review On-Duty requests.',
        );
      }

      if (isHod && request.employee.departmentId !== access.departmentId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Cannot review requests from another department.',
        );
      }
      const hods = await loadHods(request.employee.departmentId);
      if (isHod && hods.heads.includes(request.employeeId)) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'The Principal decides an HOD’s On-Duty request.',
        );
      }

      if (request.status !== 'PENDING' && request.status !== 'RECOMMENDED') {
        throw new HttpError(
          409,
          'CONFLICT',
          `Request has already been ${request.status.toLowerCase()}.`,
        );
      }

      // HOD action
      if (isHod) {
        if (input.decision === 'RECOMMEND') {
          if (request.status !== 'PENDING') {
            throw new HttpError(
              409,
              'CONFLICT',
              'The department has already recommended this On-Duty request.',
            );
          }
          const updated = await transition(
            request,
            {
              status: 'RECOMMENDED',
              hodReviewedById: access.userId,
              hodReviewedAt: new Date(),
              hodNote: input.note,
            },
            auditAs('recommend'),
          );

          if (notifier) {
            await notifier.notifyRole('Principal', null, {
              kind: 'on_duty_recommended',
              title: 'On-Duty Recommended by HOD',
              body: `HOD recommended On-Duty for ${request.employee.firstName} ${request.employee.lastName} (${request.title}) for approval.`,
              link: `/on-duty?request=${id}`,
            });
          }

          return updated;
        }

        if (input.decision === 'REJECT') {
          // An HOD may take back their own recommendation, not stop a request
          // that went straight to the Principal or a Super Admin.
          if (request.status === 'RECOMMENDED' && !request.hodReviewedById) {
            throw new HttpError(
              403,
              'FORBIDDEN',
              'This On-Duty request is not waiting for the HOD.',
            );
          }
          const updated = await transition(
            request,
            {
              status: 'REJECTED',
              hodReviewedById: access.userId,
              hodReviewedAt: new Date(),
              hodNote: input.note,
            },
            auditAs('reject'),
          );

          if (notifier) {
            await notifier.notifyEmployee(request.employeeId, {
              kind: 'on_duty_rejected',
              title: 'On-Duty Request Rejected',
              body: `Your On-Duty request for "${request.title}" was not recommended by HOD. Reason: ${input.note || 'None specified'}.`,
              link: `/on-duty?request=${id}`,
            });
          }

          return updated;
        }

        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'HOD can only recommend or reject.',
        );
      }

      // College-wide action.
      if (awaitsHod(access, request, hods)) {
        throw new HttpError(
          409,
          'CONFLICT',
          'This On-Duty request is waiting for the HOD recommendation.',
        );
      }
      if (input.decision === 'APPROVE') {
        const startDateStr = request.startDate.toISOString().slice(0, 10);
        const endDateStr = request.endDate.toISOString().slice(0, 10);
        const { dates } = await resolveWorkingDays(startDateStr, endDateStr, {
          departmentId: request.employee.departmentId,
          employeeType: request.employee.designation?.category,
        });

        const updated = await transition(
          request,
          {
            status: 'APPROVED',
            finalApprovedById: access.userId,
            finalApprovedAt: new Date(),
            finalNote: input.note,
          },
          auditAs('approve'),
          { employeeId: request.employeeId, dates, dutyTitle: request.title },
        );

        if (notifier) {
          await notifier.notifyEmployee(request.employeeId, {
            kind: 'on_duty_approved',
            title: 'On-Duty Approved & Attendance Credited!',
            body: `Your On-Duty request for "${request.title}" (${request.totalDays} ${request.totalDays === 1 ? 'day' : 'days'}) has been approved. Attendance has been credited.`,
            link: `/on-duty?request=${id}`,
          });
        }

        return updated;
      }

      if (input.decision === 'REJECT') {
        const updated = await transition(
          request,
          {
            status: 'REJECTED',
            finalApprovedById: access.userId,
            finalApprovedAt: new Date(),
            finalNote: input.note,
          },
          auditAs('reject'),
        );

        if (notifier) {
          await notifier.notifyEmployee(request.employeeId, {
            kind: 'on_duty_rejected',
            title: 'On-Duty Request Rejected',
            body: `Your On-Duty request for "${request.title}" was rejected by Principal. Reason: ${input.note || 'None specified'}.`,
            link: `/on-duty?request=${id}`,
          });
        }

        return updated;
      }

      throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid decision.');
    },

    async uploadCertificate(access, id, rawInput) {
      const input = uploadCertificateSchema.parse(rawInput);
      const request = await repo.findById(id);
      if (!request) {
        throw new HttpError(404, 'NOT_FOUND', 'On-Duty request not found.');
      }

      if (access.scope === 'own' && request.employeeId !== access.employeeId) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Cannot update another staff request.',
        );
      }

      const updated = await repo.update(id, {
        attendanceCertificateUrl: input.attendanceCertificateUrl,
      });

      return updated;
    },

    async cancel(access, id, ip) {
      const request = await repo.findById(id);
      if (!request) {
        throw new HttpError(404, 'NOT_FOUND', 'On-Duty request not found.');
      }

      if (request.employeeId !== access.employeeId && access.scope !== 'all') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Cannot cancel another staff request.',
        );
      }

      if (request.status === 'CANCELLED') return request;

      if (request.status !== 'PENDING' && request.status !== 'RECOMMENDED') {
        throw new HttpError(
          409,
          'CONFLICT',
          `${request.status === 'APPROVED' ? 'Approved' : 'Rejected'} On-Duty requests cannot be cancelled.`,
        );
      }

      return transition(
        request,
        { status: 'CANCELLED' },
        { actorUserId: access.userId, action: 'on_duty.cancel', ip },
      );
    },
  };
}
