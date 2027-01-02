// Who may call each route. A route that is new, or asks for a different
// permission, fails here until this list is changed on purpose.
// Scope (all, department or own) is enforced further in; test/db covers that.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { MATRIX } from '../src/modules/auth/permissions.js';
import { probeRoutes, type RouteAnswer } from './route-permissions.js';

/** No session needed. Each has its own check, such as a password or a key. */
const PUBLIC = [
  'GET /app-version',
  'GET /auth/password-reset/options',
  'GET /auth/signup/options',
  'GET /cron/cleanup',
  'GET /health',
  'GET /iclock/cdata',
  'GET /iclock/getrequest',
  'GET /ready',
  'POST /auth/login',
  'POST /auth/logout',
  'POST /auth/native/login',
  'POST /auth/native/logout',
  'POST /auth/native/refresh',
  'POST /auth/password-reset/confirm',
  'POST /auth/password-reset/request',
  'POST /auth/refresh',
  'POST /auth/signup/hod-options',
  'POST /auth/signup/request',
  'POST /auth/signup/verify',
  'POST /iclock/cdata',
  'POST /iclock/devicecmd',
];

/** Anyone signed in, whatever their role. */
const SIGNED_IN = [
  'DELETE /notifications/push/devices',
  'GET /auth/me',
  'GET /settings',
  'POST /auth/native/password',
  'POST /auth/password',
];

/** The permission each other route asks for first. */
const GUARDED: Record<string, string[]> = {
  'academic_calendar.manage': [
    'DELETE /academic-calendar/:id',
    'DELETE /academic-calendar/:id/period',
    'DELETE /academic-years/:id',
    'DELETE /semesters/:id',
    'PATCH /academic-calendar/:id',
    'PATCH /academic-calendar/working-pattern',
    'PATCH /academic-years/:id',
    'PATCH /restricted-holidays/:id',
    'PATCH /semesters/:id',
    'POST /academic-calendar',
    'POST /academic-calendar/holidays/bulk',
    'POST /academic-calendar/range',
    'POST /academic-years',
    'POST /academic-years/:id/set-current',
    'POST /restricted-holidays',
    'POST /semesters',
    'POST /semesters/:id/set-current',
  ],
  'academic_calendar.read': [
    'GET /academic-calendar',
    'GET /academic-calendar/:id',
    'GET /academic-calendar/integration/check-day',
    'GET /academic-calendar/integration/working-days',
    'GET /academic-calendar/overview',
    'GET /academic-calendar/working-pattern',
    'GET /academic-years',
    'GET /academic-years/:id',
    'GET /academic-years/current',
    'GET /holidays',
    'GET /restricted-holidays',
    'GET /semesters',
    'GET /semesters/:id',
    'GET /semesters/current',
  ],
  'academic_record.manage': [
    'DELETE /academic-records/:employeeId/publications/:id',
    'DELETE /academic-records/:employeeId/qualifications/:id',
    'DELETE /academic-records/:employeeId/trainings/:id',
    'POST /academic-records/:employeeId/publications',
    'POST /academic-records/:employeeId/qualifications',
    'POST /academic-records/:employeeId/trainings',
  ],
  'announcement.send': ['POST /notifications/announcements'],
  'appraisal.read': ['GET /appraisals', 'GET /appraisals/:id'],
  'appraisal.review': [
    'GET /appraisals/:id/review',
    'POST /appraisals/:id/review',
  ],
  'appraisal.submit': [
    'DELETE /appraisals/:id',
    'PATCH /appraisals/:id',
    'POST /appraisals',
    'POST /appraisals/:id/submit',
  ],
  'attendance.check_in': ['POST /attendance/punch'],
  'attendance.read': [
    'GET /attendance',
    'GET /attendance/corrections',
    'GET /attendance/settings',
    'GET /attendance/today',
  ],
  'attendance.record': [
    'GET /attendance/biometric/devices',
    'GET /attendance/biometric/stats',
    'POST /attendance/biometric/import',
    'POST /attendance/biometric/sync',
    'POST /attendance/record',
  ],
  'attendance_correction.approve': ['PATCH /attendance/corrections/:id'],
  'attendance_correction.request': [
    'POST /attendance/corrections',
    'POST /attendance/corrections/:id/cancel',
  ],
  'attendance_settings.manage': ['PUT /attendance/settings'],
  'audit_log.read': ['GET /audit-logs'],
  'circular.manage': [
    'GET /circulars/:id/compliance',
    'GET /circulars/:id/compliance/export',
    'PATCH /circulars/:id',
    'POST /circulars',
  ],
  'circular.read': [
    'GET /circulars',
    'GET /circulars/:id',
    'POST /circulars/:id/acknowledge',
  ],
  'department.manage': [
    'PATCH /departments/:id',
    'PATCH /designations/:id',
    'POST /departments',
    'POST /designations',
  ],
  'department.read': [
    'GET /acting-hod',
    'GET /departments',
    'GET /departments/:id',
    'GET /designations',
  ],
  'employee.archive': [
    'DELETE /employees/:id',
    'POST /employees/:id/delete-account',
  ],
  'employee.create': [
    'GET /employees/next-code',
    'POST /employees',
    'POST /employees/bulk-import',
  ],
  'employee.read': [
    'GET /academic-records/:employeeId',
    'GET /employees',
    'GET /employees/:id',
    'GET /employees/:id/service-history',
  ],
  'employee.read_sensitive': [
    'GET /aishe/teachers',
    'GET /employees/:id/personal',
    'PATCH /employees/:id/personal',
    'POST /employees/personal-import',
  ],
  'employee.update': [
    'DELETE /employees/:id/service-history/:eventId',
    'PATCH /employees/:id',
    'POST /employees/:id/service-history',
  ],
  'exam_duty.manage': [
    'POST /exam-duty/auto-allot',
    'POST /exam-duty/duties',
    'POST /exam-duty/duties/:id/swap-decide',
    'POST /exam-duty/sessions',
  ],
  'exam_duty.read': [
    'GET /exam-duty/duties',
    'GET /exam-duty/sessions',
    'GET /exam-duty/swap-colleagues',
    'POST /exam-duty/duties/:id/swap-request',
  ],
  'exit.approve': ['POST /exits/:id/cancel', 'POST /exits/:id/decision'],
  'exit.clear': ['PUT /exits/:id/clearances/:section'],
  'exit.manage': [
    'PATCH /exits/:id',
    'POST /exits/:id/complete',
    'POST /exits/record',
  ],
  'exit.read': ['GET /exits', 'GET /exits/:id'],
  'exit.request': ['POST /exits'],
  'exit.request + exit.manage + exit.clear + exit.approve': [
    'POST /exits/:id/withdraw',
  ],
  'helpdesk.create': [
    'GET /helpdesk/tickets',
    'GET /helpdesk/tickets/:id',
    'POST /helpdesk/tickets',
    'POST /helpdesk/tickets/:id/comments',
  ],
  'helpdesk.manage': ['PATCH /helpdesk/tickets/:id'],
  'leave.apply': ['GET /leave/preview', 'POST /leave/requests'],
  'leave.approve': [
    'PATCH /leave/requests/:id/approve',
    'PATCH /leave/requests/:id/recommend',
    'PATCH /leave/requests/:id/recommend_coverage',
    'PATCH /leave/requests/:id/reject',
  ],
  'leave.cancel': ['PATCH /leave/requests/:id/cancel'],
  'leave.read': [
    'GET /leave-balances/:employeeId',
    'GET /leave-balances/me',
    'GET /leave/balances',
    'GET /leave/calendar',
    'GET /leave/requests',
    'GET /leave/requests/:id',
    'GET /leave/requests/:id/classes',
    'GET /leave/rollover/export',
    'GET /leave/rollover/preview',
    'GET /leave/types',
  ],
  'leave_policy.manage': [
    'DELETE /leave-policies/:id',
    'PATCH /leave-policies/:id',
    'PATCH /leave-policies/duty-mappings',
    'POST /leave-adjustments',
    'POST /leave-policies',
  ],
  'leave_policy.read': [
    'GET /leave-adjustments',
    'GET /leave-policies',
    'GET /leave-policies/:id',
    'GET /leave-policies/applicable',
    'GET /leave-policies/duty-mappings',
    'GET /leave-policies/groups',
  ],
  'leave_type.manage': [
    'PATCH /leave/types/:id',
    'POST /leave/rollover/execute',
    'POST /leave/types',
  ],
  'notification.read': [
    'GET /notifications',
    'GET /notifications/:id',
    'GET /notifications/push',
    'GET /notifications/unread-count',
    'PATCH /notifications/:id/read',
    'PATCH /notifications/read-all',
    'POST /notifications/push/devices',
    'POST /notifications/test',
  ],
  'on_duty.apply': [
    'POST /on-duty',
    'POST /on-duty/:id/cancel',
    'POST /on-duty/:id/certificate',
  ],
  'on_duty.approve': ['POST /on-duty/:id/review'],
  'on_duty.read': ['GET /on-duty', 'GET /on-duty/:id'],
  'recruitment.approve': ['POST /onboarding/:id/decision'],
  'recruitment.manage': [
    'PATCH /onboarding/:id',
    'POST /onboarding',
    'POST /onboarding/:id/complete',
    'POST /onboarding/:id/issue-letter',
    'POST /onboarding/:id/status',
  ],
  'recruitment.read': ['GET /onboarding', 'GET /onboarding/:id'],
  'report.read': [
    'GET /accreditation/summary',
    'GET /reports/attendance',
    'GET /reports/continuity',
    'GET /reports/leave',
    'GET /reports/summary',
    'GET /reports/workload',
  ],
  'settings.manage': ['PATCH /settings'],
  'substitution.assign': [
    'DELETE /substitution/assignments/:id',
    'GET /substitution/leave/:leaveId/candidates',
    'PATCH /acting-hod/:id/revoke',
    'PATCH /substitution/swaps/:id/review',
    'POST /acting-hod',
    'POST /substitution/assignments',
  ],
  'substitution.read': [
    'GET /substitution/fairness',
    'GET /substitution/leave',
    'GET /substitution/leave/:leaveId',
    'GET /substitution/mine',
    'GET /substitution/mine/given',
    'GET /substitution/rubric',
    'GET /substitution/swaps',
    'GET /timetable/swap-options',
    'PATCH /substitution/swaps/:id/cancel',
    'PATCH /substitution/swaps/:id/peer',
    'POST /substitution/swaps',
  ],
  'timetable.manage': [
    'DELETE /timetable/entries/:id',
    'PATCH /timetable/entries/:id',
    'POST /timetable/entries',
    'POST /timetable/rooms',
    'POST /timetable/subjects',
  ],
  'timetable.read': [
    'GET /timetable/entries',
    'GET /timetable/periods',
    'GET /timetable/rooms',
    'GET /timetable/subjects',
  ],
  'user.manage': [
    'DELETE /account-requests/hod-link',
    'GET /account-requests',
    'GET /account-requests/hod-link',
    'GET /account-requests/signup',
    'GET /users/employee/:employeeId',
    'GET /users/roles',
    'PATCH /users/:id',
    'POST /account-requests/:id/approve',
    'POST /account-requests/:id/reject',
    'POST /account-requests/hod-link',
    'POST /users',
    'PUT /account-requests/signup',
  ],
  'work_assignment.assign': [
    'POST /work-assignments',
    'POST /work-assignments/:id/cancel',
    'POST /work-assignments/:id/review',
  ],
  'work_assignment.read': [
    'GET /work-assignments',
    'GET /work-assignments/:id',
    'PATCH /work-assignments/:id/status',
  ],
  'workload.configure': ['PUT /workload/thresholds/:designationId'],
  'workload.read': [
    'GET /workload',
    'GET /workload/faculty/:id',
    'GET /workload/thresholds',
  ],
};

const short = ({ route }: RouteAnswer) => route.replace(' /api/v1', ' ');
let answers: RouteAnswer[];
before(async () => {
  answers = await probeRoutes();
});

test('every route asks for its agreed permission', () => {
  const found: Record<string, string[]> = {};
  for (const answer of answers)
    if (answer.asked) (found[answer.asked] ??= []).push(short(answer));
  for (const routes of Object.values(found)) routes.sort();
  assert.deepEqual(found, GUARDED);
});

test('every guarded route turns away the signed-out and the ungranted', () => {
  for (const answer of answers) {
    if (!answer.asked) continue;
    assert.equal(answer.signedOut, 401, answer.route);
    assert.equal(answer.withoutGrants, 403, answer.route);
  }
});

test('only the listed routes work without a permission', () => {
  const open = answers.filter(({ asked }) => !asked).map(short);
  assert.deepEqual(open.sort(), [...PUBLIC, ...SIGNED_IN].sort());
  for (const answer of answers)
    if (SIGNED_IN.includes(short(answer)))
      assert.equal(answer.signedOut, 401, answer.route);
});

test('every permission a route asks for exists in the role matrix', () => {
  for (const permission of Object.keys(GUARDED).flatMap((key) =>
    key.split(' + '),
  ))
    assert.ok(permission in MATRIX, permission);
});
