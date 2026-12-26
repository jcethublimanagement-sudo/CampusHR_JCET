-- JCET gives the Principal every Super Admin and HR Admin permission
-- (product/USER_ROLES.md and permissions.ts). Safe to run again.
INSERT INTO "permissions" ("key", "description")
SELECT g."key", replace(g."key", '.', ' ')
FROM (VALUES
  ('employee.create.all'),
  ('employee.update.all'),
  ('employee.archive.all'),
  ('employee.read_sensitive.all'),
  ('academic_record.manage.all'),
  ('department.manage.all'),
  ('attendance.record.all'),
  ('attendance_correction.approve.all'),
  ('leave_type.manage.all'),
  ('leave_policy.manage.all'),
  ('timetable.manage.all'),
  ('substitution.assign.all'),
  ('academic_profile.update.all'),
  ('academic_calendar.manage.all'),
  ('recruitment.manage.all'),
  ('exit.manage.all'),
  ('exit.clear.all'),
  ('helpdesk.manage.all'),
  ('user.manage.all'),
  ('role.manage.all'),
  ('settings.manage.all')
) AS g("key")
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM (VALUES
  ('employee.create.all'),
  ('employee.update.all'),
  ('employee.archive.all'),
  ('employee.read_sensitive.all'),
  ('academic_record.manage.all'),
  ('department.manage.all'),
  ('attendance.record.all'),
  ('attendance_correction.approve.all'),
  ('leave_type.manage.all'),
  ('leave_policy.manage.all'),
  ('timetable.manage.all'),
  ('substitution.assign.all'),
  ('academic_profile.update.all'),
  ('academic_calendar.manage.all'),
  ('recruitment.manage.all'),
  ('exit.manage.all'),
  ('exit.clear.all'),
  ('helpdesk.manage.all'),
  ('user.manage.all'),
  ('role.manage.all'),
  ('settings.manage.all')
) AS g("key")
JOIN "permissions" p ON p."key" = g."key"
JOIN "roles" r ON r."name" = 'Principal'
ON CONFLICT DO NOTHING;

-- A role holds only its widest scope, so drop the narrower ones.
DELETE FROM "role_permissions" rp
USING "roles" r, "permissions" p
WHERE rp."role_id" = r."id"
  AND rp."permission_id" = p."id"
  AND r."name" = 'Principal'
  AND p."key" IN (
    'employee.update.own',
    'employee.read_sensitive.own',
    'academic_record.manage.own'
  );
