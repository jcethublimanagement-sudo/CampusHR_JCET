import { Router, type Response } from 'express';
import { z } from 'zod';
import { escapeCsvCell } from '../../common/csv.js';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Access, AuthService } from '../auth/auth.service.js';
import { hasPhd } from './phd.js';

const access = (res: Response) => res.locals.access as Access;

const accreditationQuerySchema = z.object({
  departmentId: z.coerce.number().int().positive().optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

function yearsSince(date: Date, now: Date): number {
  const diff = now.getTime() - date.getTime();
  return Math.max(0, Math.round((diff / (365.25 * 86_400_000)) * 10) / 10);
}

export function createAccreditationRouter(
  auth: AuthService,
  prisma: PrismaClient,
) {
  const canRead = requirePermission(auth, 'report.read');

  return Router().get('/summary', ...canRead, async (req, res) => {
    const query = parse(accreditationQuerySchema, req.query);
    const actor = access(res);

    if (actor.scope === 'own') {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'You do not have permission to view accreditation reports.',
      );
    }
    const scopedDeptId =
      actor.scope === 'department'
        ? (actor.departmentId ?? undefined)
        : query.departmentId;

    if (actor.scope === 'department' && !scopedDeptId) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        'User is not assigned to a department.',
      );
    }

    const now = new Date();
    const employees = await prisma.employee.findMany({
      where: {
        status: 'ACTIVE',
        ...(scopedDeptId ? { departmentId: scopedDeptId } : {}),
        designation: { category: 'TEACHING' },
      },
      include: {
        department: { select: { id: true, code: true, name: true } },
        designation: { select: { name: true, category: true } },
        qualifications: {
          orderBy: { year: 'desc' },
          select: {
            degree: true,
            specialization: true,
            institution: true,
            year: true,
          },
        },
        publications: {
          select: { type: true, year: true },
        },
      },
      orderBy: [{ department: { code: 'asc' } }, { employeeCode: 'asc' }],
    });

    let professors = 0;
    let associateProfessors = 0;
    let assistantProfessors = 0;
    let otherTeaching = 0;
    let phdCount = 0;
    let totalExperienceYears = 0;
    const pubTotals = {
      journal: 0,
      conference: 0,
      bookChapter: 0,
      patent: 0,
      total: 0,
    };

    const deptMap = new Map<
      number,
      {
        departmentId: number;
        code: string;
        name: string;
        totalFaculty: number;
        phdCount: number;
        professors: number;
        associateProfessors: number;
        assistantProfessors: number;
        publications: number;
        patents: number;
      }
    >();

    const facultyRows = employees.map((emp) => {
      const desigLower = emp.designation.name.toLowerCase();
      if (desigLower.includes('assistant')) assistantProfessors++;
      else if (desigLower.includes('associate')) associateProfessors++;
      else if (desigLower.includes('professor')) professors++;
      else otherTeaching++;

      const isPhd = hasPhd(emp);
      if (isPhd) phdCount++;

      const serviceYears = yearsSince(emp.joiningDate, now);
      totalExperienceYears += serviceYears;

      let journal = 0;
      let conference = 0;
      let bookChapter = 0;
      let patent = 0;
      for (const p of emp.publications) {
        if (p.type === 'JOURNAL') journal++;
        else if (p.type === 'CONFERENCE') conference++;
        else if (p.type === 'BOOK_CHAPTER') bookChapter++;
        else if (p.type === 'PATENT') patent++;
      }
      const totalPubs = journal + conference + bookChapter + patent;
      pubTotals.journal += journal;
      pubTotals.conference += conference;
      pubTotals.bookChapter += bookChapter;
      pubTotals.patent += patent;
      pubTotals.total += totalPubs;

      let dept = deptMap.get(emp.department.id);
      if (!dept) {
        dept = {
          departmentId: emp.department.id,
          code: emp.department.code,
          name: emp.department.name,
          totalFaculty: 0,
          phdCount: 0,
          professors: 0,
          associateProfessors: 0,
          assistantProfessors: 0,
          publications: 0,
          patents: 0,
        };
        deptMap.set(emp.department.id, dept);
      }
      dept.totalFaculty++;
      if (isPhd) dept.phdCount++;
      if (desigLower.includes('assistant')) dept.assistantProfessors++;
      else if (desigLower.includes('associate')) dept.associateProfessors++;
      else if (desigLower.includes('professor')) dept.professors++;
      dept.publications += totalPubs;
      dept.patents += patent;

      const highestDegree =
        emp.qualifications[0]?.degree ?? emp.qualification ?? '—';

      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        name: `${emp.firstName} ${emp.lastName}`.trim(),
        departmentCode: emp.department.code,
        departmentName: emp.department.name,
        designation: emp.designation.name,
        joiningDate: emp.joiningDate.toISOString().slice(0, 10),
        serviceYears,
        highestQualification: highestDegree,
        isPhd,
        journal,
        conference,
        bookChapter,
        patent,
        totalPublications: totalPubs,
      };
    });

    const totalFaculty = facultyRows.length;
    const phdPercentage = totalFaculty
      ? Math.round((phdCount / totalFaculty) * 1000) / 10
      : 0;
    const avgExperienceYears = totalFaculty
      ? Math.round((totalExperienceYears / totalFaculty) * 10) / 10
      : 0;

    // NBA Criterion 5 ideal cadre ratio is 1:2:6 (11.1% Prof, 22.2% Assoc, 66.7% Asst)
    const requiredProfessors = Math.floor(totalFaculty / 9);
    const requiredAssociates = Math.floor((totalFaculty * 2) / 9);
    const cadreCompliant =
      totalFaculty > 0 &&
      professors >= requiredProfessors &&
      associateProfessors >= requiredAssociates;

    if (query.format === 'csv') {
      const headers = [
        'Employee Code',
        'Faculty Name',
        'Department',
        'Designation',
        'Joining Date',
        'Service Years',
        'Highest Qualification',
        'PhD',
        'Journal Papers',
        'Conference Papers',
        'Book Chapters',
        'Patents',
        'Total Research Outputs',
      ];
      const csvLines = facultyRows.map((r) =>
        [
          r.employeeCode,
          r.name,
          r.departmentCode,
          r.designation,
          r.joiningDate,
          r.serviceYears,
          r.highestQualification,
          r.isPhd ? 'Yes' : 'No',
          r.journal,
          r.conference,
          r.bookChapter,
          r.patent,
          r.totalPublications,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
      const csv = [headers.join(','), ...csvLines].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="naac-nba-faculty-master.csv"',
      );
      res.send(csv);
      return;
    }

    res.json({
      data: {
        overview: {
          totalFaculty,
          phdCount,
          phdPercentage,
          avgExperienceYears,
        },
        cadreRatio: {
          professors,
          associateProfessors,
          assistantProfessors,
          otherTeaching,
          requiredProfessors,
          requiredAssociates,
          idealRatio: '1:2:6',
          compliant: cadreCompliant,
        },
        research: pubTotals,
        departments: [...deptMap.values()],
        faculty: facultyRows,
      },
    });
  });
}
