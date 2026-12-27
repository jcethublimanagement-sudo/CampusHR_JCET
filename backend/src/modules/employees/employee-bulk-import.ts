import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { parse } from '../../common/validate.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { Access } from '../auth/auth.service.js';
import {
  optionalDate,
  staffDatesError,
  toStaffDateColumns,
} from './employee.schema.js';
import { TRANSACTION_TIMEOUT_MS } from '../../common/transaction.js';
import { joinedEvent } from './service-history.js';

// An empty cell means there is no date.
const dateCell = z
  .literal('')
  .transform(() => null)
  .or(optionalDate);

const bulkRowSchema = z.object({
  employeeCode: z.string().trim().min(2).max(40),
  biometricPin: z.string().trim().max(32).optional(),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().max(30).optional(),
  departmentCode: z.string().trim().min(1).max(30),
  designationName: z.string().trim().min(1).max(120),
  employmentType: z
    .enum(['PERMANENT', 'CONTRACT', 'VISITING', 'PROBATIONARY'], {
      error: 'Use PERMANENT, CONTRACT, VISITING or PROBATIONARY.',
    })
    .default('PERMANENT'),
  joiningDate: z.iso.date('Write the date as YYYY-MM-DD.'),
  probationEndDate: dateCell,
  contractEndDate: dateCell,
  retirementDate: dateCell,
  qualification: z.string().trim().max(120).optional(),
  highestQualification: z.string().trim().max(120).optional(),
});

const bulkImportSchema = z.object({
  dryRun: z.boolean().default(true),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(300),
});

export interface BulkImportRowResult {
  rowNumber: number;
  employeeCode: string;
  email: string;
  status: 'VALID' | 'CREATED' | 'SKIPPED_DUPLICATE' | 'ERROR';
  message: string;
}

export function createEmployeeBulkImportHandler(prisma: PrismaClient) {
  return async (req: Request, res: Response) => {
    const input = parse(bulkImportSchema, req.body);
    const actor = res.locals.access as Access;

    const [departments, designations, existingEmployees] = await Promise.all([
      prisma.department.findMany({
        select: { id: true, code: true, name: true },
      }),
      prisma.designation.findMany({ select: { id: true, name: true } }),
      prisma.employee.findMany({
        select: { employeeCode: true, email: true, biometricPin: true },
      }),
    ]);

    const deptByCode = new Map(
      departments.map((d) => [d.code.toUpperCase(), d]),
    );
    const desigByName = new Map(
      designations.map((d) => [d.name.toLowerCase(), d]),
    );
    const existingCodes = new Set(
      existingEmployees.map((e) => e.employeeCode.toUpperCase()),
    );
    const existingEmails = new Set(
      existingEmployees.map((e) => e.email.toLowerCase()),
    );
    const existingPins = new Set(
      existingEmployees
        .map((e) => e.biometricPin?.trim())
        .filter((p): p is string => Boolean(p)),
    );

    const seenCodes = new Set<string>();
    const seenEmails = new Set<string>();
    const seenPins = new Set<string>();
    const results: BulkImportRowResult[] = [];
    const toCreate: Array<{
      employeeCode: string;
      biometricPin: string | null;
      firstName: string;
      lastName: string;
      email: string;
      phone: string | null;
      departmentId: number;
      designationId: number;
      employmentType: 'PERMANENT' | 'CONTRACT' | 'VISITING' | 'PROBATIONARY';
      joiningDate: Date;
      staffDates: ReturnType<typeof toStaffDateColumns>;
      qualification: string | null;
    }> = [];

    for (let idx = 0; idx < input.rows.length; idx++) {
      const rowNumber = idx + 2; // 1-indexed + header row
      const raw = input.rows[idx]!;
      const parsed = bulkRowSchema.safeParse(raw);
      const rawCode = String(raw.employeeCode ?? '').trim();
      const rawEmail = String(raw.email ?? '').trim();

      if (!parsed.success) {
        results.push({
          rowNumber,
          employeeCode: rawCode,
          email: rawEmail,
          status: 'ERROR',
          message: parsed.error.issues
            .map((i) => `${i.path.join('.') || 'row'}: ${i.message}`)
            .join('; '),
        });
        continue;
      }

      const row = parsed.data;
      const codeKey = row.employeeCode.toUpperCase();
      const emailKey = row.email.toLowerCase();
      const pinValue = row.biometricPin?.trim() || null;

      if (
        existingCodes.has(codeKey) ||
        existingEmails.has(emailKey) ||
        seenCodes.has(codeKey) ||
        seenEmails.has(emailKey) ||
        (pinValue && (existingPins.has(pinValue) || seenPins.has(pinValue)))
      ) {
        results.push({
          rowNumber,
          employeeCode: row.employeeCode,
          email: row.email,
          status: 'SKIPPED_DUPLICATE',
          message: 'Employee code, email, or biometric PIN already exists.',
        });
        continue;
      }

      const dept = deptByCode.get(row.departmentCode.toUpperCase());
      if (!dept) {
        results.push({
          rowNumber,
          employeeCode: row.employeeCode,
          email: row.email,
          status: 'ERROR',
          message: `Unknown department code "${row.departmentCode}".`,
        });
        continue;
      }

      const desig = desigByName.get(row.designationName.toLowerCase());
      if (!desig) {
        results.push({
          rowNumber,
          employeeCode: row.employeeCode,
          email: row.email,
          status: 'ERROR',
          message: `Unknown designation "${row.designationName}".`,
        });
        continue;
      }

      const dateProblem = staffDatesError(row.joiningDate, row);
      if (dateProblem) {
        results.push({
          rowNumber,
          employeeCode: row.employeeCode,
          email: row.email,
          status: 'ERROR',
          message: dateProblem,
        });
        continue;
      }

      seenCodes.add(codeKey);
      seenEmails.add(emailKey);
      if (pinValue) seenPins.add(pinValue);
      toCreate.push({
        // Every other lookup expects capitals; the reply keeps what was typed.
        employeeCode: codeKey,
        biometricPin: pinValue,
        firstName: row.firstName,
        lastName: row.lastName,
        email: emailKey,
        phone: row.phone || null,
        departmentId: dept.id,
        designationId: desig.id,
        employmentType: row.employmentType,
        joiningDate: new Date(`${row.joiningDate}T00:00:00.000Z`),
        staffDates: toStaffDateColumns(row),
        qualification: row.qualification || row.highestQualification || null,
      });

      results.push({
        rowNumber,
        employeeCode: row.employeeCode,
        email: emailKey,
        status: input.dryRun ? 'VALID' : 'CREATED',
        message: input.dryRun ? 'Ready to import.' : 'Created.',
      });
    }

    if (!input.dryRun && toCreate.length > 0) {
      const staff = toCreate.map(({ staffDates, ...item }) => ({
        id: randomUUID(),
        ...item,
        ...staffDates,
      }));
      await prisma.$transaction(
        async (tx) => {
          await tx.employee.createMany({ data: staff });
          await tx.employeeServiceEvent.createMany({
            data: staff.map((person) => ({
              employeeId: person.id,
              ...joinedEvent(person, person.joiningDate, actor.userId).create,
            })),
          });
          await tx.auditLog.create({
            data: {
              actorUserId: actor.userId,
              action: 'employee.bulk_import',
              resource: 'Employee',
              resourceId: 'bulk',
              ip: req.ip ?? null,
              afterJson: {
                createdCount: staff.length,
                totalRows: input.rows.length,
              },
            },
          });
        },
        { timeout: TRANSACTION_TIMEOUT_MS },
      );
    }

    res.status(input.dryRun ? 200 : 201).json({
      data: {
        dryRun: input.dryRun,
        totalRows: input.rows.length,
        validOrCreatedCount: toCreate.length,
        skippedCount: results.filter((r) => r.status === 'SKIPPED_DUPLICATE')
          .length,
        errorCount: results.filter((r) => r.status === 'ERROR').length,
        results,
      },
    });
  };
}
