-- HR Admin edits anyone's timetable; Faculty edit only their own classes
-- (product/USER_ROLES.md and permissions.ts). Safe to run again.
INSERT INTO "permissions" ("key", "description")
VALUES
  ('timetable.manage.all', 'timetable manage all'),
  ('timetable.manage.own', 'timetable manage own')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM (VALUES
  ('HR Admin', 'timetable.manage.all'),
  ('Faculty', 'timetable.manage.own')
) AS g("role", "key")
JOIN "roles" r ON r."name" = g."role"
JOIN "permissions" p ON p."key" = g."key"
ON CONFLICT DO NOTHING;
