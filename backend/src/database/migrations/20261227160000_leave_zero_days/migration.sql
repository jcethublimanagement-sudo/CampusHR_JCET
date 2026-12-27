-- A holiday added after leave was requested can leave it with no working days,
-- so it is then charged 0 days. New requests of 0 days are refused by the API.
-- Every row that passed the old check passes this one, and one statement swaps
-- them, so the table is never without a check.
ALTER TABLE "leave_requests"
  DROP CONSTRAINT "leave_requests_range_check",
  ADD CONSTRAINT "leave_requests_range_check" CHECK ("start_date" <= "end_date" AND "days" >= 0 AND ("half_day" IS NULL OR ("start_date" = "end_date" AND "days" IN (0, 0.5))));
