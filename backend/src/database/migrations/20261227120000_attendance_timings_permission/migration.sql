-- HR Admin may change attendance timings without the wider settings.manage
-- (product/USER_ROLES.md and permissions.ts). Safe to run again.
INSERT INTO "permissions" ("key", "description")
VALUES ('attendance_settings.manage.all', 'attendance_settings manage all')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'attendance_settings.manage.all'
WHERE r."name" IN ('Super Admin', 'HR Admin', 'Principal')
ON CONFLICT DO NOTHING;
