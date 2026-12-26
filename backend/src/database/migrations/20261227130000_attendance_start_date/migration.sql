-- The first day attendance is counted. Null until HR sets it, and until then
-- nobody is worked out as absent.
ALTER TABLE "attendance_settings" ADD COLUMN "attendance_start_date" DATE;
