-- Leave by hours (one day, a time range inside the work schedule) and paternity leave.
ALTER TABLE leave_requests DROP CONSTRAINT IF EXISTS leave_requests_leave_type_check;
ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_leave_type_check
  CHECK (leave_type IN ('annual', 'sick', 'personal', 'maternity', 'paternity', 'unpaid', 'other'));
ALTER TABLE leave_requests ALTER COLUMN days TYPE numeric(6,2);
ALTER TABLE leave_requests ADD COLUMN start_time time, ADD COLUMN end_time time, ADD COLUMN hours numeric(5,2);
ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_hours_check CHECK (
  (start_time IS NULL AND end_time IS NULL AND hours IS NULL)
  OR (start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time AND start_date = end_date AND hours > 0)
);
