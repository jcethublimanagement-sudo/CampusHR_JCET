-- The HOD form does not ask for a designation; the approver chooses it. Only
-- relaxes the column, so rows and code from before this keep working.
ALTER TABLE "account_requests" ALTER COLUMN "designation_id" DROP NOT NULL;
