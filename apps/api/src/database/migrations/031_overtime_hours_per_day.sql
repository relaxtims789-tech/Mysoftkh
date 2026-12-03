-- Overtime hourly rate follows Payroll: hours per month = payroll days per month x hours per day.
-- The old monthly_hours column is no longer read.
ALTER TABLE overtime_policies
  ADD COLUMN IF NOT EXISTS hours_per_day numeric(4,2) NOT NULL DEFAULT 8 CHECK (hours_per_day > 0 AND hours_per_day <= 24);
