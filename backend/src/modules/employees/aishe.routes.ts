// The teacher worksheet HR copies into the yearly AISHE return. It reads
// employee_personal_details: only the CSV carries those values, and each
// download is recorded. The JSON says what is missing, never what is there.
//
// The column names and option wording are second-hand. Check them on the live
// AISHE portal before relying on them.
import { Router } from 'express';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import { campusDay } from '../../common/campus-time.js';
import { escapeCsvCell } from '../../common/csv.js';
import { HttpError } from '../../common/http-error.js';
import { parse } from '../../common/validate.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Access, AuthService } from '../auth/auth.service.js';
import { addMonths } from '../onboarding/onboarding.service.js';
import { isAccountDeleted } from './delete-account.js';

const postSelect = {
  employmentType: true,
  department: { select: { name: true } },
  designation: { select: { name: true, level: true, category: true } },
} satisfies Prisma.EmployeeServiceEventSelect;

const employeeSelect = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  status: true,
  joiningDate: true,
  qualification: true,
  ...postSelect,
  serviceEvents: {
    select: { kind: true, effectiveDate: true, ...postSelect },
    // PostgreSQL sorts same-day rows by the order of the enum.
    orderBy: [{ effectiveDate: 'asc' }, { kind: 'asc' }],
  },
  personalDetails: {
    select: {
      gender: true,
      dateOfBirth: true,
      socialCategory: true,
      religiousCommunity: true,
      hasDisability: true,
      teachingSince: true,
      highestQualificationLevel: true,
      teachingEligibility: true,
      disciplineCategory: true,
      disciplineGroup: true,
      nonTeachingYears: true,
    },
  },
  exits: { where: { status: 'COMPLETED' }, select: { type: true } },
} satisfies Prisma.EmployeeSelect;
export type AisheEmployee = Prisma.EmployeeGetPayload<{
  select: typeof employeeSelect;
}>;
type Post = Pick<
  AisheEmployee,
  'department' | 'designation' | 'employmentType'
>;
type Details = NonNullable<AisheEmployee['personalDetails']>;

const WORDING = {
  gender: { MALE: 'Male', FEMALE: 'Female', TRANSGENDER: 'Transgender' },
  socialCategory: { GENERAL: 'General', SC: 'SC', ST: 'ST', OBC: 'OBC' },
  religiousCommunity: {
    HINDU: 'Hindu',
    MUSLIM: 'Muslim',
    CHRISTIAN: 'Christian',
    SIKH: 'Sikh',
    BUDDHIST: 'Buddhist',
    PARSI: 'Parsi',
    JAIN: 'Jain',
    OTHER: 'Other',
  },
  highestQualificationLevel: {
    BELOW_UG: 'Below Under Graduate',
    UG: 'Under Graduate',
    PG: 'Post Graduate',
    MPHIL: 'M.Phil.',
    PHD: 'Ph.D.',
    POST_DOCTORATE: 'Post Doctorate',
  },
  teachingEligibility: {
    NONE: 'None',
    NET: 'NET',
    SLET: 'SLET',
    CERTIFICATE: 'Certificate',
    DIPLOMA: 'Diploma',
    PG_DIPLOMA: 'PG Diploma',
  },
} satisfies {
  [Field in keyof Details]?: Record<
    NonNullable<Details[Field]> & string,
    string
  >;
};
const APPOINTMENTS: Record<Post['employmentType'], string> = {
  PERMANENT: 'Regular Teacher',
  PROBATIONARY: 'Regular Teacher',
  CONTRACT: 'Contract Teacher',
  VISITING: 'Visiting Teacher',
};
const DESIGNATIONS = [
  'Principal',
  'Professor',
  'Associate Professor',
  'Assistant Professor',
];
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** DD-MMM-YYYY. */
const showDate = (date: Date | null | undefined) =>
  date
    ? [
        String(date.getUTCDate()).padStart(2, '0'),
        MONTHS[date.getUTCMonth()],
        date.getUTCFullYear(),
      ].join('-')
    : null;

/** 10 digits, without +91 or a leading 0. */
const showMobile = (phone: string | null) =>
  phone?.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '') || null;

function choice<Field extends keyof typeof WORDING>(
  details: Details | null,
  field: Field,
) {
  const value = details?.[field];
  return value ? (WORDING[field] as Record<string, string>)[value]! : null;
}

interface Teacher {
  employee: AisheEmployee;
  post: Post;
  jobStatus: { name: string; since: Date | null };
  /** Names of the gaps HR should fill, as the employee screens call them. */
  missing: string[];
}

interface Column {
  header: string;
  /** null leaves the cell blank. */
  value: (teacher: Omit<Teacher, 'missing'>) => string | null;
  /** What to call it when it is blank; not given if it may be blank. */
  gap?: string;
}

const COLUMNS: Column[] = [
  { header: 'Employee ID', value: ({ employee }) => employee.employeeCode },
  // Nationality is not recorded, so HR corrects this for anyone from abroad.
  { header: 'Country Name', value: () => 'India' },
  { header: 'Faculty', value: () => null },
  { header: 'Department', value: ({ post }) => post.department.name },
  {
    header: 'Name of the Employee',
    value: ({ employee }) => `${employee.firstName} ${employee.lastName}`,
  },
  {
    header: 'Email',
    value: ({ employee }) =>
      isAccountDeleted(employee) ? null : employee.email,
  },
  {
    header: 'Mobile',
    value: ({ employee }) => showMobile(employee.phone),
    gap: 'Mobile number',
  },
  // Never stored here (docs: no PAN or Aadhaar).
  { header: 'PAN No. (copy from paper file)', value: () => null },
  {
    header: 'Gender',
    value: ({ employee }) => choice(employee.personalDetails, 'gender'),
    gap: 'Gender',
  },
  {
    // Its gap names the designation, so aisheTeacher adds it.
    header: 'Designation',
    value: ({ post }) =>
      DESIGNATIONS.find(
        (name) =>
          name.toLowerCase() === post.designation.name.trim().toLowerCase(),
      ) ?? null,
  },
  {
    header: 'Social Category',
    value: ({ employee }) => choice(employee.personalDetails, 'socialCategory'),
    gap: 'Social category',
  },
  {
    header: 'Date of Birth',
    value: ({ employee }) => showDate(employee.personalDetails?.dateOfBirth),
    gap: 'Date of birth',
  },
  {
    header: 'PwBD',
    value: ({ employee }) => {
      const hasDisability = employee.personalDetails?.hasDisability ?? null;
      return hasDisability === null ? null : hasDisability ? 'Yes' : 'No';
    },
    gap: 'Person with disability',
  },
  {
    header: 'Religious Community',
    value: ({ employee }) =>
      choice(employee.personalDetails, 'religiousCommunity'),
    gap: 'Religious community',
  },
  {
    header: 'Date of Joining Teaching Profession',
    value: ({ employee }) => showDate(employee.personalDetails?.teachingSince),
    gap: 'Teaching since',
  },
  {
    header: 'Nature of Appointment',
    value: ({ post }) => APPOINTMENTS[post.employmentType],
  },
  {
    header: 'Highest Qualification',
    value: ({ employee }) =>
      choice(employee.personalDetails, 'highestQualificationLevel'),
    gap: 'Highest qualification level',
  },
  {
    header: 'Date of Joining',
    value: ({ employee }) => showDate(employee.joiningDate),
  },
  {
    header: 'Broad Discipline Group Category',
    value: ({ employee }) =>
      employee.personalDetails?.disciplineCategory ?? null,
    gap: 'Discipline category',
  },
  {
    header: 'Programme of Highest Qualification',
    value: ({ employee }) => employee.qualification?.trim() || null,
    gap: 'Highest qualification',
  },
  {
    header: 'Additional/Eligibility Qualification',
    value: ({ employee }) =>
      choice(employee.personalDetails, 'teachingEligibility'),
    gap: 'Eligibility qualification',
  },
  {
    header: 'Broad Discipline Group Name',
    value: ({ employee }) => employee.personalDetails?.disciplineGroup ?? null,
    gap: 'Discipline group',
  },
  {
    header: 'Years in other than teaching job',
    value: ({ employee }) =>
      employee.personalDetails?.nonTeachingYears?.toString() ?? null,
    gap: 'Years in other jobs',
  },
  { header: 'Job Status', value: ({ jobStatus }) => jobStatus.name },
  {
    header: 'Date of Job Status Change',
    value: ({ jobStatus }) => showDate(jobStatus.since),
  },
];
export const AISHE_HEADERS = COLUMNS.map(({ header }) => header);

export const aisheRow = (teacher: Teacher) =>
  COLUMNS.map(({ value }) => value(teacher));

/** The latest 31 December: this year's from July, otherwise last year's. */
export function defaultAisheDate(today: Date) {
  const year = today.getUTCFullYear();
  return new Date(Date.UTC(today.getUTCMonth() >= 6 ? year : year - 1, 11, 31));
}

const leavingDate = ({ serviceEvents }: AisheEmployee) =>
  serviceEvents.find(({ kind }) => kind === 'LEFT')?.effectiveDate;

function jobStatusOn(
  employee: AisheEmployee,
  asOf: Date,
  yearBefore: Date,
): Teacher['jobStatus'] {
  const left = leavingDate(employee);
  if (left && left <= asOf) {
    const type = employee.exits[0]?.type;
    const name =
      type === 'RETIREMENT' ? 'Retired' : type === 'DEATH' ? 'Death' : 'Left';
    return { name, since: left };
  }
  if (employee.joiningDate > yearBefore) {
    return { name: 'Joined', since: employee.joiningDate };
  }
  const promotion = employee.serviceEvents.findLast(
    ({ kind, effectiveDate, designation }, index, events) =>
      // An opening row only marks when records began.
      ['PAST', 'CHANGED'].includes(kind) &&
      effectiveDate > yearBefore &&
      effectiveDate <= asOf &&
      index > 0 &&
      // Lower is more senior.
      designation.level < events[index - 1]!.designation.level,
  );
  return promotion
    ? { name: 'Promoted', since: promotion.effectiveDate }
    : { name: 'Continue', since: null };
}

/**
 * The employee as a teacher on the date, or null if they don't belong in that
 * year's list.
 */
export function aisheTeacher(
  employee: AisheEmployee,
  asOf: Date,
): Teacher | null {
  const { joiningDate, serviceEvents, status } = employee;
  const yearBefore = addMonths(asOf, -12);
  const left = leavingDate(employee);
  if (joiningDate > asOf) return null;
  if (status === 'ARCHIVED' && !left) return null;
  // The second check drops people who never started.
  if (left && (left <= yearBefore || left <= joiningDate)) return null;

  const recorded = serviceEvents.findLast(
    ({ effectiveDate }) => effectiveDate <= asOf,
  );
  const post = recorded ?? serviceEvents[0] ?? employee;
  if (post.designation.category !== 'TEACHING') return null;

  const teacher = {
    employee,
    post,
    jobStatus: jobStatusOn(employee, asOf, yearBefore),
  };
  // HR cannot fill gaps for someone whose account was deleted.
  const missing = isAccountDeleted(employee)
    ? []
    : COLUMNS.flatMap(({ header, value, gap }) => {
        if (value(teacher) !== null) return [];
        if (header === 'Designation') {
          return `Designation (AISHE has no match for “${post.designation.name}”)`;
        }
        return gap ?? [];
      });
  return {
    ...teacher,
    missing: recorded ? missing : ['Service history on this date', ...missing],
  };
}

/** Archived before leaving dates were kept, so nobody knows which year. */
export const hasUnknownLeavingDate = (employee: AisheEmployee, asOf: Date) =>
  employee.status === 'ARCHIVED' &&
  !leavingDate(employee) &&
  employee.joiningDate <= asOf &&
  employee.designation.category === 'TEACHING';

const querySchema = z.object({
  asOf: z.iso.date().optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

const summary = ({ id, employeeCode, ...employee }: AisheEmployee) => ({
  employeeId: id,
  employeeCode,
  name: `${employee.firstName} ${employee.lastName}`,
});

/** Mounted at /aishe. */
export function createAisheRouter(auth: AuthService, prisma: PrismaClient) {
  return Router().get(
    '/teachers',
    ...requirePermission(auth, 'employee.read_sensitive'),
    async (req, res) => {
      const access = res.locals.access as Access;
      if (access.scope !== 'all') {
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only HR can open the AISHE worksheet.',
        );
      }
      const query = parse(querySchema, req.query);
      const today = campusDay();
      const asOf = query.asOf ? campusDay(query.asOf) : defaultAisheDate(today);
      if (asOf.getUTCFullYear() > today.getUTCFullYear()) {
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Choose a date up to 31 December of this year.',
        );
      }
      const employees = await prisma.employee.findMany({
        where: { joiningDate: { lte: asOf } },
        select: employeeSelect,
        orderBy: { employeeCode: 'asc' },
      });
      const teachers = employees.flatMap(
        (employee) => aisheTeacher(employee, asOf) ?? [],
      );
      const date = asOf.toISOString().slice(0, 10);
      res.set('Cache-Control', 'no-store');

      if (query.format === 'json') {
        res.json({
          data: {
            asOf: date,
            teachers: teachers.map(({ employee, post, missing }) => ({
              ...summary(employee),
              department: post.department.name,
              missing,
            })),
            leavingDateUnknown: employees
              .filter((employee) => hasUnknownLeavingDate(employee, asOf))
              .map(summary),
          },
        });
        return;
      }

      // Before the file is sent, so there is no unrecorded download.
      await writeAudit(prisma, {
        actorUserId: access.userId,
        ip: req.ip,
        action: 'aishe.export',
        resource: 'aishe',
        resourceId: date,
        after: { teachers: teachers.length },
      });
      res
        .type('text/csv; charset=utf-8')
        .attachment(`aishe-teachers-${date}.csv`)
        .send(
          [AISHE_HEADERS, ...teachers.map(aisheRow)]
            .map((cells) => cells.map(escapeCsvCell).join(','))
            .join('\r\n'),
        );
    },
  );
}
