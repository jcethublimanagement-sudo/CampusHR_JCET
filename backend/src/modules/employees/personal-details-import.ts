// Fills in private details for many staff from a CSV. Messages name the
// column, never the value, and every run is recorded, checks included.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import { TRANSACTION_TIMEOUT_MS } from '../../common/transaction.js';
import { parse } from '../../common/validate.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { Access, AuthService } from '../auth/auth.service.js';
import {
  assertConsistent,
  FIELDS,
  isoDay,
  RESOURCE,
  toColumns,
  toFields,
} from './personal-details.repository.js';
import { assertAccountNotDeleted } from './delete-account.js';
import {
  personalFieldsSchema,
  type PersonalFields,
} from './personal-details.schema.js';

const KEY = 'employeeCode';
const COLUMNS: string[] = [KEY, ...FIELDS];

const importSchema = z.object({
  dryRun: z.boolean().default(true),
  rows: z.array(z.record(z.string(), z.string())).min(1).max(300),
});

const CHOICES = [
  'gender',
  'socialCategory',
  'religiousCommunity',
  'highestQualificationLevel',
  'teachingEligibility',
];
const HINTS: Record<string, string> = {
  dateOfBirth: 'Use a date as YYYY-MM-DD.',
  teachingSince: 'Use a date as YYYY-MM-DD.',
  hasDisability: 'Use Yes or No.',
  nonTeachingYears: 'Enter whole years, 0–60.',
  emergencyContactPhone: 'Enter a valid phone number.',
  orcidId: 'Use the form 0000-0000-0000-0000.',
};

/** A cell as the API expects it; anything unclear is left for the schema. */
function toValue(column: string, cell: string) {
  const upper = cell.toUpperCase();
  if (CHOICES.includes(column)) return upper.replace(/[\s-]+/g, '_');
  if (column === 'hasDisability') {
    return upper === 'YES' ? true : upper === 'NO' ? false : cell;
  }
  if (column === 'nonTeachingYears' && /^\d+$/.test(cell)) return Number(cell);
  return cell;
}

function parseRow(cells: Record<string, string>): PersonalFields {
  const filled = Object.entries(cells)
    .map(([column, cell]) => [column, cell.trim()] as const)
    .filter(([column, cell]) => column !== KEY && cell);
  if (filled.length === 0) throw rowError('No details are filled in.');
  const result = personalFieldsSchema.safeParse(
    Object.fromEntries(
      filled.map(([column, cell]) => [column, toValue(column, cell)]),
    ),
  );
  if (result.success) return result.data;
  throw rowError(
    result.error.issues
      .map((issue) => {
        const column = String(issue.path[0]);
        const hint =
          HINTS[column] ??
          (issue.code === 'invalid_value'
            ? `Use one of: ${issue.values.join(', ')}.`
            : issue.message);
        return `${column}: ${hint}`;
      })
      .join(' '),
  );
}

const rowError = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);

function assertColumns(rows: Record<string, string>[]) {
  const given = new Set(rows.flatMap((row) => Object.keys(row)));
  const unknown = [...given].filter((column) => !COLUMNS.includes(column));
  if (unknown.length > 0) {
    throw rowError(
      `These columns are not in the template: ${unknown
        .slice(0, 5)
        .map((column) => column.slice(0, 40))
        .join(', ')}. Nothing was imported.`,
    );
  }
  if (!given.has(KEY)) {
    throw rowError(`The file needs an ${KEY} column. Nothing was imported.`);
  }
}

interface RowResult {
  rowNumber: number;
  employeeCode: string;
  status: 'VALID' | 'SAVED' | 'ERROR';
  message: string;
}

async function checkRows(
  tx: Prisma.TransactionClient,
  rows: Record<string, string>[],
  dryRun: boolean,
) {
  const codes = rows.map((row) => (row[KEY] ?? '').trim().toUpperCase());
  // Some codes were stored in small letters. A save takes the same lock as a
  // single one, so neither overwrites the other.
  const found = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM employees WHERE upper(employee_code) = ANY(${codes}::text[])
    ORDER BY id ${dryRun ? Prisma.empty : Prisma.sql`FOR UPDATE`}`;
  const employees = await tx.employee.findMany({
    where: { id: { in: found.map(({ id }) => id) } },
    select: {
      id: true,
      employeeCode: true,
      email: true,
      joiningDate: true,
      personalDetails: true,
    },
  });
  const withCode = (code: string) =>
    employees.filter(({ employeeCode }) => employeeCode.toUpperCase() === code);

  const check = (cells: Record<string, string>, index: number) => {
    const code = codes[index]!;
    const [employee, namesake] = withCode(code);
    if (!code) throw rowError('Enter the employee code.');
    if (codes.indexOf(code) < index) {
      throw rowError('This employee is in the file more than once.');
    }
    if (!employee) throw rowError('No employee has this code.');
    if (namesake) {
      throw rowError('More than one employee has this code. Use the profile.');
    }
    assertAccountNotDeleted(employee);
    const input = parseRow(cells);
    assertConsistent(
      input,
      // A check must not compare with saved values, or repeating it with
      // different cells would reveal them.
      dryRun ? input : { ...toFields(employee.personalDetails), ...input },
      isoDay(employee.joiningDate)!,
    );
    return {
      employeeId: employee.id,
      isNew: !employee.personalDetails,
      input,
    };
  };

  return rows.map((cells, index) => {
    const row = { rowNumber: index + 2, employeeCode: codes[index]! };
    try {
      return { row, change: check(cells, index) };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return {
        row,
        error: error.message,
        employeeId: withCode(row.employeeCode)[0]?.id,
      };
    }
  });
}

export function createPersonalImportHandler(
  auth: AuthService,
  prisma: PrismaClient,
) {
  return async (req: Request, res: Response) => {
    const access = res.locals.access as Access;
    const editing = await auth.authorize(access.userId, 'employee.update');
    if (access.scope !== 'all' || editing.scope !== 'all') {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'Only HR can import personal details.',
      );
    }
    const { dryRun, rows } = parse(importSchema, req.body);
    assertColumns(rows);
    const actor = { actorUserId: access.userId, ip: req.ip };

    const checked = await prisma.$transaction(
      async (tx) => {
        const checked = await checkRows(tx, rows, dryRun);
        const changes = checked.flatMap(({ change }) => change ?? []);
        if (!dryRun && changes.length > 0) {
          await tx.employeePersonalDetails.createMany({
            data: changes
              .filter(({ isNew }) => isNew)
              .map(({ employeeId, input }) => ({
                employeeId,
                ...toColumns(input),
              })),
          });
          for (const { employeeId, input, isNew } of changes) {
            if (isNew) continue;
            await tx.employeePersonalDetails.update({
              where: { employeeId },
              data: toColumns(input),
              select: { employeeId: true },
            });
          }
          await tx.auditLog.createMany({
            data: changes.map(({ employeeId, input }) => ({
              ...actor,
              action: 'employee.personal_details.update',
              resource: RESOURCE,
              resourceId: employeeId,
              afterJson: { fields: Object.keys(input) },
            })),
          });
        }
        await writeAudit(tx, {
          ...actor,
          action: 'employee.personal_details.import',
          resource: RESOURCE,
          resourceId: 'bulk',
          after: {
            dryRun,
            totalRows: rows.length,
            // A refusal can depend on saved values, so say whose.
            ...(!dryRun && {
              savedRows: changes.length,
              refusedEmployeeIds: checked.flatMap(
                ({ employeeId }) => employeeId ?? [],
              ),
            }),
          },
        });
        return checked;
      },
      { timeout: TRANSACTION_TIMEOUT_MS },
    );

    const results = checked.map(({ row, error }): RowResult => {
      if (error !== undefined) {
        return { ...row, status: 'ERROR', message: error };
      }
      return dryRun
        ? { ...row, status: 'VALID', message: 'Ready to save.' }
        : { ...row, status: 'SAVED', message: 'Saved.' };
    });
    const errorCount = results.filter(
      ({ status }) => status === 'ERROR',
    ).length;
    res.set('Cache-Control', 'no-store').json({
      data: {
        dryRun,
        totalRows: rows.length,
        validOrSavedCount: rows.length - errorCount,
        errorCount,
        results,
      },
    });
  };
}
