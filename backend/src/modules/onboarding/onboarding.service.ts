import bcrypt from 'bcrypt';
import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { Access } from '../auth/auth.service.js';
import { BCRYPT_COST } from '../auth/auth.service.js';
import type { Notifier } from '../notifications/notifications.service.js';
import { isUniqueViolation, saveWithNextNumber } from '../number-taken.js';
import { nextEmployeeCode } from '../employees/employee.service.js';
import { joinedEvent } from '../employees/service-history.js';
import {
  createCandidateSchema,
  decideCandidateSchema,
  updateCandidateSchema,
  updateCandidateStatusSchema,
  completeOnboardingSchema,
  queryCandidatesSchema,
  type CreateCandidateInput,
  type DecideCandidateInput,
  type UpdateCandidateInput,
  type UpdateCandidateStatusInput,
  type CompleteOnboardingInput,
  type QueryCandidatesInput,
} from './onboarding.schema.js';
import type {
  OnboardingCandidateRecord,
  OnboardingRepository,
} from './onboarding.repository.js';

/** College details printed on letters. */
export const INSTITUTION = {
  name: 'Jain College of Engineering & Technology (JCET), Hubballi',
  address:
    '404/4/5, Hebballi Road, Sai Nagar, Unkal, Hubballi – 580031, Karnataka',
  affiliation: 'Approved by AICTE, New Delhi & Affiliated to VTU, Belagavi',
  authorizedSignatory: 'Principal & Member Secretary',
};

export function formatAppointmentLetter(candidate: OnboardingCandidateRecord) {
  const issueDate = campusDay(candidate.issuedAt ?? undefined)
    .toISOString()
    .slice(0, 10);
  const joiningDate = candidate.expectedJoiningDate.toISOString().slice(0, 10);

  return {
    refNo: candidate.appointmentRefNo,
    issueDate,
    candidateName: `${candidate.firstName} ${candidate.lastName}`,
    email: candidate.email,
    phone: candidate.phone,
    department: candidate.department.name,
    departmentCode: candidate.department.code,
    designation: candidate.designation.name,
    category: candidate.designation.category,
    employmentType: candidate.employmentType,
    probationMonths: candidate.probationMonths,
    noticePeriodMonths: candidate.noticePeriodMonths,
    expectedJoiningDate: joiningDate,
    institution: INSTITUTION,
    termsAndConditions: [
      `1. You will be placed on probation for a period of ${candidate.probationMonths} months from the date of joining.`,
      `2. You will be required to give ${candidate.noticePeriodMonths} months' notice prior to resignation.`,
      '3. Your appointment is subject to submission of original educational credentials, proof of age, and satisfactory background verification.',
      '4. You will strictly abide by the rules, code of ethics, and academic regulations of JCET, VTU, and AICTE.',
    ],
  };
}

/** The same day `months` later, or that month's last day if it is shorter. */
export function addMonths(date: Date, months: number) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
}

/** Who is hired and for what: changing any of these needs a fresh approval. */
const APPROVED_DETAILS = [
  'firstName',
  'lastName',
  'departmentId',
  'designationId',
  'employmentType',
] as const;

const CLOSED_STATUSES = ['ONBOARDED', 'REJECTED', 'WITHDRAWN'];
/** Stages reached only through an issued letter. */
const LETTER_STATUSES = [
  'OFFER_ISSUED',
  'OFFER_ACCEPTED',
  'DOCUMENTS_SUBMITTED',
];

function assertOpen(candidate: OnboardingCandidateRecord) {
  if (CLOSED_STATUSES.includes(candidate.status)) {
    throw new HttpError(
      409,
      'CONFLICT',
      'This candidate is already onboarded, rejected or withdrawn.',
    );
  }
}

/** Which stage HR may pick by hand from the current one. */
function assertCanMove(candidate: OnboardingCandidateRecord, to: string) {
  if (candidate.status === to) return;
  if (CLOSED_STATUSES.includes(candidate.status) && to !== 'OFFER_PENDING') {
    throw new HttpError(
      409,
      'CONFLICT',
      'This hire is closed. Set it back to Offer Pending first.',
    );
  }
  if (!LETTER_STATUSES.includes(to)) return;
  assertApproved(candidate);
  if (!LETTER_STATUSES.includes(candidate.status)) {
    throw new HttpError(409, 'CONFLICT', 'Issue the appointment letter first.');
  }
}

function assertApproved(candidate: OnboardingCandidateRecord) {
  if (candidate.approvalStatus !== 'APPROVED') {
    throw new HttpError(
      409,
      'CONFLICT',
      'The HOD or Principal must approve this hire first.',
    );
  }
}

export interface OnboardingService {
  list(
    access: Access,
    rawQuery: QueryCandidatesInput,
  ): Promise<{
    data: OnboardingCandidateRecord[];
    meta: {
      page: number;
      pageSize: number;
      total: number;
      pending: number;
      issued: number;
      accepted: number;
      onboarded: number;
    };
  }>;
  getById(
    access: Access,
    id: string,
  ): Promise<
    OnboardingCandidateRecord & {
      letter: ReturnType<typeof formatAppointmentLetter> | null;
    }
  >;
  create(
    access: Access,
    rawInput: CreateCandidateInput,
    ip?: string,
  ): Promise<OnboardingCandidateRecord>;
  update(
    access: Access,
    id: string,
    rawInput: UpdateCandidateInput,
    ip?: string,
  ): Promise<OnboardingCandidateRecord>;
  decide(
    access: Access,
    id: string,
    rawInput: DecideCandidateInput,
    ip?: string,
  ): Promise<OnboardingCandidateRecord>;
  issueLetter(
    access: Access,
    id: string,
    ip?: string,
  ): Promise<
    OnboardingCandidateRecord & {
      letter: ReturnType<typeof formatAppointmentLetter>;
    }
  >;
  updateStatus(
    access: Access,
    id: string,
    rawInput: UpdateCandidateStatusInput,
    ip?: string,
  ): Promise<OnboardingCandidateRecord>;
  complete(
    access: Access,
    id: string,
    rawInput: CompleteOnboardingInput,
    ip?: string,
  ): Promise<{
    candidate: OnboardingCandidateRecord;
    employee: { id: string; employeeCode: string };
  }>;
}

export function createOnboardingService(
  repo: OnboardingRepository,
  notifier?: Notifier,
): OnboardingService {
  function applyScope(
    access: Access,
    queryDept?: number,
  ): Prisma.OnboardingCandidateWhereInput {
    if (access.scope === 'department') {
      if (access.departmentId === null) {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'No department linked to user account.',
        );
      }
      return { departmentId: access.departmentId };
    }
    if (access.scope === 'all') {
      return queryDept ? { departmentId: queryDept } : {};
    }
    throw new HttpError(
      403,
      'FORBIDDEN',
      'Insufficient permissions for recruitment.',
    );
  }

  function assertInScope(access: Access, candidate: OnboardingCandidateRecord) {
    if (
      access.scope !== 'all' &&
      candidate.departmentId !== access.departmentId
    ) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'Candidate belongs to another department.',
      );
    }
  }

  /** `ownId` is the candidate being edited, whose own email is fine. */
  async function assertEmailFree(email: string, ownId?: string) {
    const [candidate, employee] = await Promise.all([
      repo.findByEmail(email),
      repo.findEmployeeByEmail(email),
    ]);
    if ((candidate && candidate.id !== ownId) || employee) {
      throw new HttpError(
        409,
        'ALREADY_EXISTS',
        `${email} is already used by another candidate or staff member.`,
      );
    }
  }

  async function assertLoginFree(email: string) {
    if (!(await repo.hasLogin(email))) return;
    throw new HttpError(
      409,
      'ALREADY_EXISTS',
      `A login for ${email} already exists. Change the email, or finish without creating a login.`,
    );
  }

  async function askForApproval(candidate: OnboardingCandidateRecord) {
    const note = {
      kind: 'onboarding_approval',
      title: 'New hire waiting for approval',
      body: `${candidate.firstName} ${candidate.lastName}, ${candidate.designation.name}, ${candidate.department.name}.`,
      link: '/onboarding',
    };
    await Promise.all([
      notifier?.notifyRole('HOD', candidate.departmentId, note),
      notifier?.notifyRole('Principal', null, note),
    ]);
  }

  return {
    async list(access, rawQuery) {
      const query = queryCandidatesSchema.parse(rawQuery);
      const scopedWhere = applyScope(access, query.departmentId);

      const where: Prisma.OnboardingCandidateWhereInput = {
        AND: [
          scopedWhere,
          query.status ? { status: query.status } : {},
          query.search
            ? {
                OR: [
                  {
                    firstName: { contains: query.search, mode: 'insensitive' },
                  },
                  { lastName: { contains: query.search, mode: 'insensitive' } },
                  { email: { contains: query.search, mode: 'insensitive' } },
                  {
                    appointmentRefNo: {
                      contains: query.search,
                      mode: 'insensitive',
                    },
                  },
                ],
              }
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
        data: paged.rows,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: paged.total,
          pending: metrics.pending,
          issued: metrics.issued,
          accepted: metrics.accepted,
          onboarded: metrics.onboarded,
        },
      };
    },

    async getById(access, id) {
      const candidate = await repo.findById(id);
      if (!candidate) {
        throw new HttpError(404, 'NOT_FOUND', 'Candidate not found.');
      }
      assertInScope(access, candidate);

      return {
        ...candidate,
        letter:
          candidate.approvalStatus === 'APPROVED'
            ? formatAppointmentLetter(candidate)
            : null,
      };
    },

    async create(access, rawInput, ip) {
      if (access.scope !== 'all') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only HR Admin can add candidates.',
        );
      }

      const input = createCandidateSchema.parse(rawInput);

      // Verify department & designation exist
      const [dept, desig] = await Promise.all([
        repo.findDepartment(input.departmentId),
        repo.findDesignation(input.designationId),
      ]);
      if (!dept)
        throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid department.');
      if (!desig)
        throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid designation.');

      // Check email uniqueness across both candidates and existing employees
      await assertEmailFree(input.email);

      const data = {
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
        phone: input.phone,
        department: { connect: { id: input.departmentId } },
        designation: { connect: { id: input.designationId } },
        employmentType: input.employmentType,
        qualification: input.qualification,
        specialization: input.specialization,
        experienceYears: input.experienceYears,
        expectedJoiningDate: new Date(`${input.expectedJoiningDate}T00:00:00Z`),
        status: 'OFFER_PENDING',
        probationMonths: input.probationMonths,
        noticePeriodMonths: input.noticePeriodMonths,
        documentsChecklist: {
          degreeCertificate: false,
          pgMarksheet: false,
          experienceCertificate: false,
          relievingOrder: false,
          aadhaarPan: false,
          addressProof: false,
        },
        notes: input.notes,
      } satisfies Omit<
        Prisma.OnboardingCandidateCreateInput,
        'appointmentRefNo'
      >;
      const created = await saveWithNextNumber(
        async () =>
          repo.create(
            {
              ...data,
              appointmentRefNo: await repo.nextRefNo(
                campusDay().getUTCFullYear(),
              ),
            },
            { actorUserId: access.userId, action: 'onboarding.create', ip },
          ),
        () => assertEmailFree(input.email),
      );

      await askForApproval(created);
      return created;
    },

    async update(access, id, rawInput, ip) {
      if (access.scope !== 'all') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only HR Admin can edit candidate details.',
        );
      }

      const existing = await repo.findById(id);
      if (!existing)
        throw new HttpError(404, 'NOT_FOUND', 'Candidate not found.');
      if (existing.status === 'ONBOARDED') {
        throw new HttpError(
          409,
          'CONFLICT',
          'Cannot edit a candidate who is already onboarded.',
        );
      }

      const input = updateCandidateSchema.parse(rawInput);

      if (input.email && input.email !== existing.email) {
        await assertEmailFree(input.email, id);
      }

      const mergedChecklist = input.documentsChecklist
        ? {
            ...(existing.documentsChecklist || {}),
            ...input.documentsChecklist,
          }
        : existing.documentsChecklist;

      const hasNewDetails = APPROVED_DETAILS.some(
        (key) => input[key] !== undefined && input[key] !== existing[key],
      );
      // Any edit to a refused hire's details is HR asking again; ticking off
      // documents or adding notes is not.
      const isResubmission =
        existing.approvalStatus === 'REJECTED' &&
        APPROVED_DETAILS.some((key) => input[key] !== undefined);
      const needsApproval = hasNewDetails || isResubmission;
      const isOfferOpen = !CLOSED_STATUSES.includes(existing.status);

      const updated = await repo
        .update(
          id,
          {
            ...(needsApproval && {
              approvalStatus: 'PENDING',
              approvalNote: null,
              decidedBy: { disconnect: true },
              decidedAt: null,
              // A letter for the old details no longer stands.
              ...(isOfferOpen && {
                status: 'OFFER_PENDING',
                issuedBy: { disconnect: true },
                issuedAt: null,
              }),
            }),
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email,
            phone: input.phone,
            department: input.departmentId
              ? { connect: { id: input.departmentId } }
              : undefined,
            designation: input.designationId
              ? { connect: { id: input.designationId } }
              : undefined,
            employmentType: input.employmentType,
            qualification: input.qualification,
            specialization: input.specialization,
            experienceYears: input.experienceYears,
            expectedJoiningDate: input.expectedJoiningDate
              ? new Date(`${input.expectedJoiningDate}T00:00:00Z`)
              : undefined,
            probationMonths: input.probationMonths,
            noticePeriodMonths: input.noticePeriodMonths,
            documentsChecklist: mergedChecklist
              ? (mergedChecklist as Prisma.InputJsonValue)
              : Prisma.JsonNull,
            notes: input.notes,
          },
          existing.updatedAt,
          { actorUserId: access.userId, action: 'onboarding.update', ip },
        )
        .catch(async (error: unknown) => {
          // Someone else took the email since the check above.
          if (isUniqueViolation(error) && input.email)
            await assertEmailFree(input.email, id);
          throw error;
        });

      if (needsApproval && isOfferOpen) await askForApproval(updated);
      return updated;
    },

    async decide(access, id, rawInput, ip) {
      const input = decideCandidateSchema.parse(rawInput);
      const existing = await repo.findById(id);
      if (!existing)
        throw new HttpError(404, 'NOT_FOUND', 'Candidate not found.');
      assertInScope(access, existing);
      assertOpen(existing);

      const saved = await repo.decide(
        id,
        new Date(input.updatedAt),
        {
          approvalStatus: input.decision,
          approvalNote: input.note || null,
          decidedById: access.userId,
          decidedAt: new Date(),
        },
        {
          actorUserId: access.userId,
          action:
            input.decision === 'APPROVED'
              ? 'onboarding.approve'
              : 'onboarding.reject',
          ip,
        },
      );
      if (!saved) {
        throw new HttpError(
          409,
          'CONFLICT',
          'This hire was already decided or has changed. Close this and open it again to see the latest details.',
        );
      }

      const isApproved = input.decision === 'APPROVED';
      const reason = input.note ? ` Note: ${input.note}` : '';
      await notifier?.notifyRole('HR Admin', null, {
        kind: 'onboarding_decision',
        title: isApproved ? 'New hire approved' : 'New hire rejected',
        body: `${existing.firstName} ${existing.lastName}, ${existing.designation.name}, ${existing.department.name}.${reason}`,
        link: '/onboarding',
      });

      return (await repo.findById(id))!;
    },

    async issueLetter(access, id, ip) {
      if (access.scope !== 'all') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only HR Admin can issue appointment letters.',
        );
      }

      const existing = await repo.findById(id);
      if (!existing)
        throw new HttpError(404, 'NOT_FOUND', 'Candidate not found.');
      assertOpen(existing);
      assertApproved(existing);

      const updated = await repo.update(
        id,
        {
          status: 'OFFER_ISSUED',
          issuedBy: { connect: { id: access.userId } },
          issuedAt: new Date(),
        },
        existing.updatedAt,
        { actorUserId: access.userId, action: 'onboarding.issue_letter', ip },
      );

      return {
        ...updated,
        letter: formatAppointmentLetter(updated),
      };
    },

    async updateStatus(access, id, rawInput, ip) {
      if (access.scope !== 'all') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only HR Admin can update candidate status.',
        );
      }

      const existing = await repo.findById(id);
      if (!existing)
        throw new HttpError(404, 'NOT_FOUND', 'Candidate not found.');
      if (existing.status === 'ONBOARDED') {
        throw new HttpError(
          409,
          'CONFLICT',
          'Cannot change status of onboarded candidate.',
        );
      }

      const input = updateCandidateStatusSchema.parse(rawInput);
      assertCanMove(existing, input.status);

      const updated = await repo.update(
        id,
        {
          status: input.status,
          notes: input.notes
            ? `${existing.notes || ''}\n${input.notes}`.trim()
            : existing.notes,
        },
        existing.updatedAt,
        { actorUserId: access.userId, action: 'onboarding.status', ip },
      );

      const isReopened =
        CLOSED_STATUSES.includes(existing.status) &&
        input.status === 'OFFER_PENDING';
      if (isReopened && updated.approvalStatus === 'PENDING')
        await askForApproval(updated);
      return updated;
    },

    async complete(access, id, rawInput, ip) {
      if (access.scope !== 'all') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only HR Admin can complete onboarding.',
        );
      }

      const candidate = await repo.findById(id);
      if (!candidate)
        throw new HttpError(404, 'NOT_FOUND', 'Candidate not found.');
      assertOpen(candidate);
      assertApproved(candidate);

      const input = completeOnboardingSchema.parse(rawInput);

      // Generate next employee code in JCET-<DEPT>-<NNN>
      const prefix = `JCET-${candidate.department.code}-`;
      const existingCodes = await repo.codesWithPrefix(prefix);
      const employeeCode = nextEmployeeCode(
        candidate.department.code,
        existingCodes,
      );

      const joiningDate = input.joiningDate
        ? new Date(`${input.joiningDate}T00:00:00Z`)
        : new Date(candidate.expectedJoiningDate);

      // Prepare employee record
      const employeeInput: Prisma.EmployeeCreateInput = {
        employeeCode,
        firstName: candidate.firstName,
        lastName: candidate.lastName,
        email: candidate.email,
        phone: candidate.phone,
        department: { connect: { id: candidate.departmentId } },
        designation: { connect: { id: candidate.designationId } },
        employmentType: candidate.employmentType,
        joiningDate,
        // Others keep the letter's default months, so it means nothing for them.
        ...(candidate.employmentType === 'PROBATIONARY' && {
          probationEndDate: addMonths(joiningDate, candidate.probationMonths),
        }),
        qualification: candidate.qualification,
        specialization: candidate.specialization,
        experienceYears: candidate.experienceYears,
        status: 'ACTIVE',
        serviceEvents: joinedEvent(candidate, joiningDate, access.userId),
      };

      let userInput: Prisma.UserCreateInput | undefined;

      if (input.createLoginAccount && input.temporaryPassword) {
        // Map designation category to role name
        const roleName =
          candidate.designation.category === 'TEACHING'
            ? 'Faculty'
            : 'Non-Teaching Staff';

        const role = await repo.findRoleByName(roleName);
        if (!role) {
          throw new HttpError(
            500,
            'SERVER_ERROR',
            `Role ${roleName} not found.`,
          );
        }

        const passwordHash = await bcrypt.hash(
          input.temporaryPassword,
          BCRYPT_COST,
        );
        await assertLoginFree(candidate.email);
        userInput = {
          email: candidate.email,
          passwordHash,
          role: { connect: { id: role.id } },
          status: 'ACTIVE',
        };
      }

      const result = await repo
        .completeOnboarding({
          candidateId: id,
          seenUpdatedAt: candidate.updatedAt,
          employeeInput,
          userInput,
          actor: { actorUserId: access.userId, ip },
        })
        .catch(async (error: unknown) => {
          if (!isUniqueViolation(error)) throw error;
          await assertEmailFree(candidate.email, id);
          if (userInput) await assertLoginFree(candidate.email);
          // Otherwise another new employee took the code.
          throw new HttpError(
            409,
            'CONFLICT',
            'Another person was added at the same moment. Try again.',
          );
        });

      // Send welcome notification if notifier is available
      if (notifier && result.employee.id) {
        await notifier.notifyEmployee(result.employee.id, {
          kind: 'onboarding_welcome',
          title: 'Welcome to JCET!',
          body: `Congratulations ${candidate.firstName}! Your onboarding is complete. Your Employee Code is ${employeeCode}.`,
          link: '/dashboard',
        });
      }

      return {
        candidate: result.candidate,
        employee: result.employee,
      };
    },
  };
}
