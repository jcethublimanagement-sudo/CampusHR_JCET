import { z } from 'zod';
import { ApiError, apiFetch } from './session';

export interface LeaveTypeDto {
  id: number;
  code: string;
  name: string;
  yearlyQuota: number | null;
  allowHalfDay: boolean;
  carryForwardMax: number;
  active: boolean;
}

export interface LeaveBalanceDto {
  leaveType: {
    id: number;
    code: string;
    name: string;
  };
  active: boolean;
  year: number;
  entitled: number | null;
  carriedIn: number;
  used: number;
  pending: number;
  remaining: number | null;
  adjustments?: number;
  allowHalfDay?: boolean;
  requiresAcademicCoverage?: boolean;
  requiresOperationalCoverage?: boolean;
  attendanceStatus?: string;
  employeeCategory?: 'TEACHING' | 'NON_TEACHING';
  isPolicyBased?: boolean;
}

export interface LeaveDecisionDto {
  step: number;
  role: string;
  approved: boolean;
  note: string | null;
  decidedAt: string;
  decidedBy?: string;
}

export interface LeaveRequestDto {
  id: string;
  employee: {
    id: string;
    employeeCode: string;
    name: string;
  };
  department: {
    id: number;
    code: string;
    name: string;
  };
  leaveType: {
    id: number;
    code: string;
    name: string;
    allowHalfDay?: boolean;
    colorToken?: string;
  };
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  halfDay: 'FIRST' | 'SECOND' | null;
  days: number;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  approverRoles: string[];
  pendingRole: string | null;
  /** The request waits for the signed-in user, by the server's rules. */
  canDecide?: boolean;
  decisions: LeaveDecisionDto[];
  createdAt?: string;
  dutyType?: string | null;
  organisation?: string | null;
  location?: string | null;
  referenceNumber?: string | null;
  restrictedHolidayId?: string | null;
  vacationPeriodId?: string | null;
  coverageRequired?: boolean;
  operationalCoverageRole?: string | null;
  operationalCoverageNote?: string | null;
  policyId?: string | null;
  policyVersion?: number | null;
  policySnapshot?: Record<string, unknown> | null;
  employeeCategory?: string;
  affectsTimetable?: boolean;
}

export interface LeaveApplyPayload {
  leaveTypeId: number;
  startDate: string;
  endDate: string;
  halfDay?: 'FIRST' | 'SECOND' | null;
  reason: string;
  dutyType?: string;
  organisation?: string;
  location?: string;
  referenceNumber?: string;
  restrictedHolidayId?: string;
  vacationPeriodId?: string;
  coverageRequired?: boolean;
}

const named = z.object({
  id: z.number().int().positive(),
  code: z.string(),
  name: z.string(),
});
const typeSchema = named.extend({
  yearlyQuota: z.number().nonnegative().nullable(),
  allowHalfDay: z.boolean(),
  carryForwardMax: z.number().nonnegative(),
  active: z.boolean(),
});
const balanceSchema = z
  .object({
    leaveType: named,
    active: z.boolean(),
    year: z.number().int(),
    entitled: z.number().nullable(),
    carriedIn: z.number().nonnegative(),
    used: z.number().nonnegative(),
    pending: z.number().nonnegative(),
    remaining: z.number().nullable(),
  })
  .passthrough();
export const requestSchema = z.object({
  id: z.uuid(),
  employee: z.object({
    id: z.uuid(),
    employeeCode: z.string(),
    name: z.string(),
  }),
  department: named,
  leaveType: named.extend({ allowHalfDay: z.boolean().optional() }),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  halfDay: z.enum(['FIRST', 'SECOND']).nullable(),
  // Leave that a later holiday left with no working days. The server sends the
  // app 0.01 for it, as versions up to 1.1.3 refuse 0.
  days: z
    .number()
    .nonnegative()
    .transform((days) => (days < 0.5 ? 0 : days)),
  reason: z.string(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']),
  approverRoles: z.array(z.string()),
  pendingRole: z.string().nullable(),
  canDecide: z.boolean().default(false),
  decisions: z.array(
    z.object({
      step: z.number().int().nonnegative(),
      role: z.string(),
      approved: z.boolean(),
      note: z.string().nullable(),
      decidedAt: z.iso.datetime({ offset: true }),
      decidedBy: z.string().optional(),
    }),
  ),
  createdAt: z.iso.datetime({ offset: true }).optional(),
  dutyType: z.string().nullable().optional(),
  organisation: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  referenceNumber: z.string().nullable().optional(),
  restrictedHolidayId: z.string().nullable().optional(),
  vacationPeriodId: z.string().nullable().optional(),
  coverageRequired: z.boolean().optional(),
  operationalCoverageRole: z.string().nullable().optional(),
  operationalCoverageNote: z.string().nullable().optional(),
  policyId: z.string().nullable().optional(),
  policyVersion: z.number().nullable().optional(),
  policySnapshot: z.record(z.string(), z.unknown()).nullable().optional(),
  employeeCategory: z.string().optional(),
  affectsTimetable: z.boolean().optional(),
});
const leaveCalendarSchema = z.object({
  restrictedHolidays: z.array(
    z.object({ id: z.string(), name: z.string(), date: z.iso.date() }),
  ),
  vacations: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      startDate: z.iso.date(),
      endDate: z.iso.date(),
    }),
  ),
});
export type LeaveCalendar = z.infer<typeof leaveCalendarSchema>;
export const leaveInputSchema = z
  .object({
    leaveTypeId: z.number().int().positive(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    halfDay: z.enum(['FIRST', 'SECOND']).nullable().optional(),
    reason: z
      .string()
      .trim()
      .min(3, 'Give a reason with at least 3 characters.')
      .max(500, 'Keep the reason within 500 characters.'),
    dutyType: z.string().trim().optional(),
    organisation: z.string().trim().optional(),
    location: z.string().trim().optional(),
    referenceNumber: z.string().trim().optional(),
    restrictedHolidayId: z.string().trim().optional(),
    vacationPeriodId: z.string().trim().optional(),
    coverageRequired: z.boolean().optional(),
    operationalCoverageRole: z.string().trim().optional(),
    operationalCoverageNote: z.string().trim().optional(),
  })
  .superRefine((value, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (value.endDate < value.startDate)
      fail('End date cannot be before start date.');
    if (value.halfDay && value.startDate !== value.endDate)
      fail('Half-day leave must cover one date.');
  });
/** Why these dates cannot cross 31 December, as the server decides it. */
export function yearEndProblem(
  code: string,
  startDate: string,
  endDate: string,
): string | null {
  const years = Number(endDate.slice(0, 4)) - Number(startDate.slice(0, 4));
  if (code === 'MATERNITY' || code === 'PATERNITY')
    return years > 1
      ? 'This leave can continue into the next year only.'
      : null;
  return years > 0 ? 'Apply separately for each calendar year.' : null;
}
export const uncertainLeaveWrite = (error: unknown) =>
  !(
    error instanceof ApiError &&
    [400, 401, 403, 404, 409, 422, 429].includes(error.status)
  );
// shortcut: no server idempotency key; add one before allowing automatic write retries.
let writing = false;
async function writeLeave(path: string, method: string, body?: unknown) {
  if (writing)
    throw new ApiError(
      409,
      'WRITE_PENDING',
      'Another leave action is still pending.',
    );
  writing = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await apiFetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    return z.object({ data: requestSchema }).parse(await res.json()).data;
  } finally {
    clearTimeout(timeout);
    writing = false;
  }
}

// Fixtures are available only to explicitly selected demo sessions.
const DEMO_LEAVE_CALENDAR: LeaveCalendar = {
  restrictedHolidays: [
    { id: 'demo-rh', name: 'Guru Nanak Jayanti', date: '2026-11-24' },
  ],
  vacations: [
    {
      id: 'demo-vacation',
      name: 'Winter vacation',
      startDate: '2026-12-21',
      endDate: '2026-12-31',
    },
  ],
};

export const OOD_DUTY_TYPES = [
  'VTU Academic Committee',
  'VTU Syllabus Revision',
  'Institutional Representation',
  'Official Inspection / LIC',
  'National Conference / Workshop',
  'Academic Council Duty',
  'Institutional MOU / Industrial Visit',
  'Other Official Duty',
];

export const ODE_DUTY_TYPES = [
  'VTU Theory Exam Invigilation',
  'VTU Practical Exam Examiner',
  'Central Valuation / Evaluation',
  'Flying Squad Duty',
  'Deputy Chief Superintendent (External)',
  'Room Superintendent (Internal)',
  'Re-evaluation / Script Review',
  'Other Examination Duty',
];

export const INITIAL_DEMO_TYPES: LeaveTypeDto[] = [
  {
    id: 1,
    code: 'CL',
    name: 'Casual Leave',
    yearlyQuota: 12,
    allowHalfDay: true,
    carryForwardMax: 0,
    active: true,
  },
  {
    id: 2,
    code: 'EL',
    name: 'Earned Leave',
    yearlyQuota: 10,
    allowHalfDay: false,
    carryForwardMax: 15,
    active: true,
  },
  {
    id: 3,
    code: 'SPL_ML',
    name: 'Special / Medical Leave',
    yearlyQuota: null,
    allowHalfDay: false,
    carryForwardMax: 0,
    active: true,
  },
  {
    id: 4,
    code: 'OOD',
    name: 'On Official Duty',
    yearlyQuota: 12,
    allowHalfDay: true,
    carryForwardMax: 0,
    active: true,
  },
  {
    id: 5,
    code: 'ODE',
    name: 'Official / Examination Duty',
    yearlyQuota: 12,
    allowHalfDay: true,
    carryForwardMax: 0,
    active: true,
  },
  {
    id: 6,
    code: 'RH',
    name: 'Restricted Holiday',
    yearlyQuota: null,
    allowHalfDay: false,
    carryForwardMax: 0,
    active: true,
  },
  {
    id: 7,
    code: 'VL',
    name: 'Vacation Leave',
    yearlyQuota: null,
    allowHalfDay: false,
    carryForwardMax: 0,
    active: true,
  },
];

export const INITIAL_DEMO_BALANCES: LeaveBalanceDto[] = [
  {
    leaveType: { id: 1, code: 'CL', name: 'Casual Leave' },
    active: true,
    year: 2026,
    entitled: 12,
    carriedIn: 0,
    used: 3,
    pending: 1,
    remaining: 8,
  },
  {
    leaveType: { id: 2, code: 'EL', name: 'Earned Leave' },
    active: true,
    year: 2026,
    entitled: 10,
    carriedIn: 0,
    used: 2,
    pending: 0,
    remaining: 8,
  },
  {
    leaveType: { id: 3, code: 'SPL_ML', name: 'Special / Medical Leave' },
    active: true,
    year: 2026,
    entitled: null,
    carriedIn: 0,
    used: 0,
    pending: 0,
    remaining: null,
  },
  {
    leaveType: { id: 4, code: 'OOD', name: 'On Official Duty' },
    active: true,
    year: 2026,
    entitled: 12,
    carriedIn: 0,
    used: 2,
    pending: 0,
    remaining: 10,
  },
  {
    leaveType: { id: 5, code: 'ODE', name: 'Official / Examination Duty' },
    active: true,
    year: 2026,
    entitled: 12,
    carriedIn: 0,
    used: 1,
    pending: 0,
    remaining: 11,
  },
  {
    leaveType: { id: 6, code: 'RH', name: 'Restricted Holiday' },
    active: true,
    year: 2026,
    entitled: null,
    carriedIn: 0,
    used: 1,
    pending: 0,
    remaining: null,
  },
  {
    leaveType: { id: 7, code: 'VL', name: 'Vacation Leave' },
    active: true,
    year: 2026,
    entitled: null,
    carriedIn: 0,
    used: 0,
    pending: 0,
    remaining: null,
  },
];

const demoDays = ({
  startDate,
  endDate,
  halfDay,
}: Pick<LeaveApplyPayload, 'startDate' | 'endDate' | 'halfDay'>) =>
  halfDay
    ? 0.5
    : (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1;

let demoRequestsStore: LeaveRequestDto[] = [
  {
    id: 'req-demo-001',
    employee: {
      id: 'demo-faculty-021',
      employeeCode: 'JCET-CSE-021',
      name: 'Prof. Asha Patil',
    },
    department: {
      id: 1,
      code: 'CSE',
      name: 'Computer Science & Engineering',
    },
    leaveType: {
      id: 4,
      code: 'OOD',
      name: 'On Official Duty',
      allowHalfDay: true,
    },
    startDate: '2026-10-22',
    endDate: '2026-10-22',
    halfDay: null,
    days: 1.0,
    reason:
      'Attending VTU syllabus revision committee meeting at Belagavi campus.',
    dutyType: 'VTU Syllabus Revision',
    organisation: 'Visvesvaraya Technological University (VTU)',
    location: 'Belagavi Campus',
    referenceNumber: 'VTU/ACA/2026/SYL-REV-04',
    coverageRequired: true,
    status: 'PENDING',
    approverRoles: ['HOD', 'HR Admin'],
    pendingRole: 'HOD',
    canDecide: true,
    decisions: [],
  },
  {
    id: 'req-demo-002',
    employee: {
      id: 'demo-faculty-021',
      employeeCode: 'JCET-CSE-021',
      name: 'Prof. Asha Patil',
    },
    department: {
      id: 1,
      code: 'CSE',
      name: 'Computer Science & Engineering',
    },
    leaveType: {
      id: 1,
      code: 'CL',
      name: 'Casual Leave',
      allowHalfDay: true,
    },
    startDate: '2026-09-15',
    endDate: '2026-09-16',
    halfDay: null,
    days: 2.0,
    reason: 'Family function in Hubballi.',
    status: 'APPROVED',
    approverRoles: ['HOD', 'HR Admin'],
    pendingRole: null,
    decisions: [
      {
        step: 1,
        role: 'HOD',
        approved: true,
        note: 'Approved. Classes adjusted with Prof. Priya Kulkarni.',
        decidedAt: '2026-09-14T10:30:00Z',
        decidedBy: 'Dr. Ramesh K',
      },
      {
        step: 2,
        role: 'HR Admin',
        approved: true,
        note: 'Verified and balance updated.',
        decidedAt: '2026-09-14T14:15:00Z',
        decidedBy: 'HR Office',
      },
    ],
  },
];

export async function getLeaveTypes(
  token: string | null,
): Promise<LeaveTypeDto[]> {
  if (!token) throw new Error('Sign in to load leave records.');
  if (token.startsWith('demo-')) return INITIAL_DEMO_TYPES;
  const response = await apiFetch('/leave/types');
  return z.object({ data: z.array(typeSchema) }).parse(await response.json())
    .data;
}
/** The restricted holidays and vacations HR has published for this person. */
export async function getLeaveCalendar(
  token: string | null,
): Promise<LeaveCalendar> {
  if (!token) throw new Error('Sign in to load leave records.');
  if (token.startsWith('demo-')) return DEMO_LEAVE_CALENDAR;
  const response = await apiFetch('/leave/calendar');
  return z.object({ data: leaveCalendarSchema }).parse(await response.json())
    .data;
}
/** The days the server would count, or its reason to refuse. */
export async function getLeaveDays(
  token: string | null,
  input: Pick<
    LeaveApplyPayload,
    'leaveTypeId' | 'startDate' | 'endDate' | 'halfDay'
  >,
): Promise<number> {
  if (!token) throw new Error('Sign in to load leave records.');
  if (token.startsWith('demo-')) return demoDays(input);
  const params = new URLSearchParams({
    leaveTypeId: String(input.leaveTypeId),
    startDate: input.startDate,
    endDate: input.endDate,
  });
  if (input.halfDay) params.set('halfDay', input.halfDay);
  const response = await apiFetch(`/leave/preview?${params}`);
  return z
    .object({ data: z.object({ days: z.number() }) })
    .parse(await response.json()).data.days;
}
export async function getLeaveBalances(
  token: string | null,
  employeeId?: string,
  year?: number,
): Promise<LeaveBalanceDto[]> {
  if (!token) throw new Error('Sign in to load leave records.');
  if (token.startsWith('demo-')) return INITIAL_DEMO_BALANCES;
  const params = new URLSearchParams();
  if (employeeId) params.set('employeeId', employeeId);
  if (year) params.set('year', String(year));
  const response = await apiFetch(`/leave/balances?${params}`);
  const data = z
    .object({ data: z.array(balanceSchema) })
    .parse(await response.json()).data;
  if (year && data.some((row) => row.year !== year))
    throw new Error('Balances belong to another year.');
  return data;
}
export async function getLeaveRequests(
  token: string | null,
  options?: {
    awaitingMe?: boolean;
    status?: string;
    employeeId?: string;
    year?: number;
  },
): Promise<LeaveRequestDto[]> {
  if (!token) throw new Error('Sign in to load leave records.');
  if (!token.startsWith('demo-')) {
    const params = new URLSearchParams();
    if (options?.awaitingMe) params.set('awaitingMe', 'true');
    if (options?.status) params.set('status', options.status);
    if (options?.employeeId) params.set('employeeId', options.employeeId);
    if (options?.year) params.set('year', String(options.year));
    const response = await apiFetch(`/leave/requests?${params}`);
    const data = z
      .object({ data: z.array(requestSchema) })
      .parse(await response.json()).data;
    if (
      options?.employeeId &&
      data.some((r) => r.employee.id !== options.employeeId)
    )
      throw new Error('Leave response belongs to another employee.');
    if (
      options?.year &&
      data.some((r) => !r.startDate.startsWith(String(options.year)))
    )
      throw new Error('Leave response belongs to another year.');
    return data;
  }
  let list = [...demoRequestsStore];
  if (options?.awaitingMe)
    list = list.filter(
      (r) => r.status === 'PENDING' && r.pendingRole === 'HOD',
    );
  else if (options?.status)
    list = list.filter((r) => r.status === options.status);
  return list;
}

export async function applyForLeave(
  token: string | null,
  payload: LeaveApplyPayload,
  currentUser: {
    id: string;
    name?: string;
    employeeCode?: string;
    role: string;
  },
): Promise<LeaveRequestDto> {
  if (!token) throw new Error('Sign in to update leave records.');
  if (!token.startsWith('demo-')) {
    const value = leaveInputSchema.parse(payload);
    const data = await writeLeave('/leave/requests', 'POST', value);
    if (
      data.employee.id !== currentUser.id ||
      data.status !== 'PENDING' ||
      data.startDate !== value.startDate ||
      data.endDate !== value.endDate ||
      data.leaveType.id !== value.leaveTypeId ||
      data.halfDay !== (value.halfDay ?? null) ||
      data.reason !== value.reason
    )
      throw new Error(
        'The server did not confirm the requested leave. Check request history.',
      );
    return data;
  }

  const type =
    INITIAL_DEMO_TYPES.find((t) => t.id === payload.leaveTypeId) ||
    INITIAL_DEMO_TYPES[0];

  const newRequest: LeaveRequestDto = {
    id: `req-${Date.now()}`,
    employee: {
      id: currentUser.id,
      employeeCode: currentUser.employeeCode || 'JCET-FACULTY',
      name: currentUser.name || 'Faculty Member',
    },
    department: {
      id: 1,
      code: 'CSE',
      name: 'Computer Science & Engineering',
    },
    leaveType: {
      id: type.id,
      code: type.code,
      name: type.name,
      allowHalfDay: type.allowHalfDay,
    },
    startDate: payload.startDate,
    endDate: payload.endDate,
    halfDay: payload.halfDay || null,
    days: demoDays(payload),
    reason: payload.reason,
    status: 'PENDING',
    approverRoles: ['HOD', 'HR Admin'],
    pendingRole: 'HOD',
    decisions: [],
    dutyType: payload.dutyType || null,
    organisation: payload.organisation || null,
    location: payload.location || null,
    referenceNumber: payload.referenceNumber || null,
    restrictedHolidayId: payload.restrictedHolidayId || null,
    vacationPeriodId: payload.vacationPeriodId || null,
    coverageRequired: payload.coverageRequired,
  };

  demoRequestsStore = [newRequest, ...demoRequestsStore];
  return newRequest;
}

export async function decideLeaveRequest(
  token: string | null,
  requestId: string,
  approvedOrAction:
    boolean | 'approve' | 'recommend' | 'recommend_coverage' | 'reject',
  note?: string,
  deciderName?: string,
): Promise<LeaveRequestDto> {
  const isReject = approvedOrAction === false || approvedOrAction === 'reject';
  const isRecommend =
    approvedOrAction === 'recommend' ||
    approvedOrAction === 'recommend_coverage';
  const action =
    typeof approvedOrAction === 'string'
      ? approvedOrAction
      : approvedOrAction
        ? 'approve'
        : 'reject';

  if (isReject && (!note || note.trim().length < 3)) {
    throw new Error(
      'Please provide a rejection reason (minimum 3 characters).',
    );
  }

  if (!token) throw new Error('Sign in to update leave records.');
  if (!token.startsWith('demo-')) {
    if ((note?.trim().length ?? 0) > 500)
      throw new ApiError(
        400,
        'INVALID_NOTE',
        'Keep the note within 500 characters.',
      );
    const data = await writeLeave(
      // The server has one approve route; a recommendation is the HOD's approval.
      `/leave/requests/${requestId}/${isReject ? 'reject' : 'approve'}`,
      'PATCH',
      { note: note?.trim() },
    );
    if (
      data.id !== requestId ||
      !data.decisions.some(
        (d) => d.approved === !isReject && d.note === (note?.trim() || null),
      ) ||
      (isReject
        ? data.status !== 'REJECTED'
        : !['PENDING', 'APPROVED'].includes(data.status))
    )
      throw new Error(
        'The server did not confirm this decision. Refresh requests.',
      );
    return data;
  }

  // Demo fallback
  const index = demoRequestsStore.findIndex((r) => r.id === requestId);
  if (index === -1) {
    throw new Error('Leave request not found.');
  }

  const req = demoRequestsStore[index];
  const updatedDecision: LeaveDecisionDto = {
    step: isRecommend ? 1 : 2,
    role: isRecommend ? 'HOD' : 'HR Admin',
    approved: !isReject,
    note:
      note?.trim() ||
      (isReject
        ? null
        : action === 'recommend_coverage'
          ? 'Recommended with class coverage arranged.'
          : isRecommend
            ? 'Recommended for HR approval.'
            : 'Approved.'),
    decidedAt: new Date().toISOString(),
    decidedBy: deciderName || 'Dr. Ramesh K (HOD)',
  };

  const updatedReq: LeaveRequestDto = {
    ...req,
    status: isReject ? 'REJECTED' : isRecommend ? 'PENDING' : 'APPROVED',
    pendingRole: isRecommend ? 'HR Admin' : null,
    canDecide: false,
    decisions: [...req.decisions, updatedDecision],
  };

  demoRequestsStore[index] = updatedReq;
  return updatedReq;
}

export async function cancelLeaveRequest(
  token: string | null,
  requestId: string,
): Promise<LeaveRequestDto | undefined> {
  if (!token) throw new Error('Sign in to update leave records.');
  if (!token.startsWith('demo-')) {
    const data = await writeLeave(
      `/leave/requests/${requestId}/cancel`,
      'PATCH',
    );
    if (data.id !== requestId || data.status !== 'CANCELLED')
      throw new Error(
        'The server did not confirm cancellation. Refresh requests.',
      );
    return data;
  }

  const index = demoRequestsStore.findIndex((r) => r.id === requestId);
  if (index !== -1) {
    demoRequestsStore[index] = {
      ...demoRequestsStore[index],
      status: 'CANCELLED',
      pendingRole: null,
    };
  }
}

export async function getLeaveRequest(token: string | null, id: string) {
  if (!token || token.startsWith('demo-'))
    throw new Error('Sign in to check this request.');
  const response = await apiFetch(`/leave/requests/${id}`);
  const data = z
    .object({ data: requestSchema })
    .parse(await response.json()).data;
  if (data.id !== id) throw new Error('The server returned another request.');
  return data;
}

export interface LeavePolicyDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  policyYear: string;
  employeeCategory: 'TEACHING' | 'NON_TEACHING';
  appliesToAllCategories: boolean;
  employmentType: string | null;
  departmentId: number | null;
  leaveTypeId: number | null;
  leaveType?: { id: number; code: string; name: string } | null;
  annualEntitlement: number | null;
  entitlementUnit: string;
  carryForwardAllowed: boolean;
  carryForwardLimit: number;
  carryForwardExpiryMonths: number | null;
  lapseAtYearEnd: boolean;
  halfDayAllowed: boolean;
  minimumNoticeDays: number;
  maximumConsecutiveDays: number | null;
  minimumServiceDays: number | null;
  reasonRequired: boolean;
  attendanceClassification: string;
  requiresAcademicCoverage: boolean;
  requiresOperationalCoverage: boolean;
  affectsTimetable: boolean;
  countsAsWorkingDay: boolean;
  approvalPolicyKey: string | null;
  isActive: boolean;
  version: number;
}

export async function fetchApplicablePolicies(
  policyYear?: string,
): Promise<LeavePolicyDto[]> {
  const search = policyYear ? `?policyYear=${policyYear}` : '';
  const response = await apiFetch(`/leave-policies/applicable${search}`);
  const json = (await response.json()) as { data: LeavePolicyDto[] };
  return json.data;
}
