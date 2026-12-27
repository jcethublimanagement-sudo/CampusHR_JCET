// The only general access to employee_personal_details. The audit log gets
// field names, never values: the Principal can read it.
import { writeAudit, type AuditEntry } from '../../common/audit.js';
import { campusDay } from '../../common/campus-time.js';
import { HttpError } from '../../common/http-error.js';
import type {
  EmployeePersonalDetails,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { assertAccountNotDeleted } from './delete-account.js';
import { recordChanged } from './employee.repository.js';
import {
  personalFieldsSchema,
  type PersonalFields,
} from './personal-details.schema.js';

type Actor = Pick<AuditEntry, 'actorUserId' | 'ip'>;
type FieldName = keyof PersonalFields;

export const FIELDS = Object.keys(personalFieldsSchema.shape) as FieldName[];
export const RESOURCE = 'employee_personal_details';

export const isoDay = (date: Date | null | undefined) =>
  date?.toISOString().slice(0, 10) ?? null;

/** Every field, null when not filled in. */
export const toFields = (row: EmployeePersonalDetails | null) =>
  ({
    ...Object.fromEntries(FIELDS.map((field) => [field, row?.[field] ?? null])),
    dateOfBirth: isoDay(row?.dateOfBirth),
    teachingSince: isoDay(row?.teachingSince),
  }) as PersonalFields;

async function readDetails(tx: Prisma.TransactionClient, employeeId: string) {
  const row = await tx.employeePersonalDetails.findUnique({
    where: { employeeId },
  });
  return {
    updatedAt: row?.updatedAt.toISOString() ?? null,
    fields: toFields(row),
  };
}

/**
 * Checks fields against each other, but only the ones being changed, so an
 * old problem elsewhere doesn't block an unrelated edit. A field left out of
 * `merged` is unknown, and rules that need it are skipped.
 */
export function assertConsistent(
  input: PersonalFields,
  merged: PersonalFields,
  joiningDate: string,
) {
  const changes = (...fields: FieldName[]) =>
    fields.some((field) => input[field] !== undefined);
  const refuse = (message: string) => {
    throw new HttpError(400, 'VALIDATION_ERROR', message);
  };
  const { dateOfBirth, teachingSince } = merged;

  if (changes('dateOfBirth') && dateOfBirth && dateOfBirth >= joiningDate) {
    refuse('The date of birth must be before the joining date.');
  }
  if (changes('teachingSince') && teachingSince) {
    if (teachingSince > isoDay(campusDay())!) {
      refuse('The date they started teaching can’t be in the future.');
    }
  }
  if (
    changes('dateOfBirth', 'teachingSince') &&
    dateOfBirth &&
    teachingSince &&
    teachingSince <= dateOfBirth
  ) {
    refuse('The date they started teaching must be after the date of birth.');
  }
  if (
    merged.emergencyContactName !== undefined &&
    merged.emergencyContactPhone !== undefined &&
    changes(
      'emergencyContactName',
      'emergencyContactRelation',
      'emergencyContactPhone',
    )
  ) {
    const name = Boolean(merged.emergencyContactName);
    const phone = Boolean(merged.emergencyContactPhone);
    if (name !== phone || (merged.emergencyContactRelation && !name)) {
      refuse('Enter both the name and phone number of the emergency contact.');
    }
  }
}

const toDate = (value: string | null | undefined) =>
  value ? new Date(`${value}T00:00:00Z`) : value;

/** The given fields as stored. */
export const toColumns = (input: PersonalFields) => ({
  ...input,
  dateOfBirth: toDate(input.dateOfBirth),
  teachingSince: toDate(input.teachingSince),
});

export function createPersonalDetailsRepository(prisma: PrismaClient) {
  return {
    findEmployee(where: Prisma.EmployeeWhereInput) {
      return prisma.employee.findFirst({ where, select: { id: true } });
    },

    /** Someone else's details are returned only once the view is recorded. */
    async view(
      employeeId: string,
      { isOwn, ...actor }: Actor & { isOwn: boolean },
    ) {
      const { updatedAt, fields } = await readDetails(prisma, employeeId);
      if (!isOwn) {
        await writeAudit(prisma, {
          ...actor,
          action: 'employee.personal_details.view',
          resource: RESOURCE,
          resourceId: employeeId,
        });
      }
      return { updatedAt, ...fields };
    },

    /**
     * Saves the given fields if nobody saved since `seenUpdatedAt`. Returns
     * their names only, so nobody can read values without a recorded view.
     * HR may still complete the details of someone who left, for AISHE.
     */
    save(
      employeeId: string,
      seenUpdatedAt: string | null,
      input: PersonalFields,
      { isHr, ...actor }: Actor & { isHr: boolean },
    ) {
      return prisma.$transaction(async (tx) => {
        // One save at a time, and in turn with archiving.
        await tx.$queryRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE`;
        const employee = await tx.employee.findUniqueOrThrow({
          where: { id: employeeId },
          select: { status: true, joiningDate: true, email: true },
        });
        if (employee.status === 'ARCHIVED' && !isHr) {
          throw new HttpError(
            409,
            'ARCHIVED',
            'Archived employees cannot be edited.',
          );
        }
        assertAccountNotDeleted(employee);
        const before = await readDetails(tx, employeeId);
        // Checked before the values, so an error can't describe unseen ones.
        if (before.updatedAt !== seenUpdatedAt) throw recordChanged();
        assertConsistent(
          input,
          { ...before.fields, ...input },
          isoDay(employee.joiningDate)!,
        );

        const data = toColumns(input);
        const { updatedAt } = await tx.employeePersonalDetails.upsert({
          where: { employeeId },
          create: { employeeId, ...data },
          update: data,
          select: { updatedAt: true },
        });
        const changed = FIELDS.filter((field) => input[field] !== undefined);
        await writeAudit(tx, {
          ...actor,
          action: 'employee.personal_details.update',
          resource: RESOURCE,
          resourceId: employeeId,
          after: { fields: changed },
        });
        return { updatedAt: updatedAt.toISOString(), changed };
      });
    },
  };
}
