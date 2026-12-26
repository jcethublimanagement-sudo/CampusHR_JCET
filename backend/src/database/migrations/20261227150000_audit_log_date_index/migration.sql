-- The audit page sorts by date; without this it reads the whole table.
CREATE INDEX IF NOT EXISTS "audit_logs_created_at_idx" ON "audit_logs"("created_at");
