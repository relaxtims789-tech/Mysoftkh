-- Rules each company switches on for itself (off = as before).
ALTER TABLE attendance_rules
  -- Staff check out once a day on the phone; a second check-out is refused.
  ADD COLUMN one_check_out      boolean NOT NULL DEFAULT false,
  -- Annual leave must be asked for this many working days before it starts (0 = no notice needed).
  ADD COLUMN annual_notice_days integer NOT NULL DEFAULT 0 CHECK (annual_notice_days BETWEEN 0 AND 30),
  -- Annual leave only in full days (no half days, no hours).
  ADD COLUMN annual_whole_days  boolean NOT NULL DEFAULT false;
