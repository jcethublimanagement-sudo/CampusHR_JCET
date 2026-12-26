-- Staff who asked for a login on the Create account page. A row is deleted once
-- a Super Admin approves or rejects it; the audit log keeps the decision.
CREATE TABLE "account_requests" (
    "id" UUID NOT NULL,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "department_id" INTEGER NOT NULL,
    "designation_id" INTEGER NOT NULL,
    "password_hash" TEXT NOT NULL,
    "otp_hash" TEXT,
    "otp_expires_at" TIMESTAMP(3) NOT NULL,
    "otp_attempts" INTEGER NOT NULL DEFAULT 0,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "account_requests_email_idx" ON "account_requests"("email");

ALTER TABLE "account_requests" ADD CONSTRAINT "account_requests_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "account_requests" ADD CONSTRAINT "account_requests_designation_id_fkey" FOREIGN KEY ("designation_id") REFERENCES "designations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
