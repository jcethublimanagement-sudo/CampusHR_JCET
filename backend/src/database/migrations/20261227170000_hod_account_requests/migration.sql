-- Marks requests made through the HOD link. Requests already waiting are
-- ordinary ones, and code from before this column leaves it false.
ALTER TABLE "account_requests"
  ADD COLUMN "for_hod" BOOLEAN NOT NULL DEFAULT false;
