-- Personal leave is its own leave type, with its own yearly balance set by the company.
ALTER TABLE leave_requests DROP CONSTRAINT IF EXISTS leave_requests_leave_type_check;
ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_leave_type_check
  CHECK (leave_type IN ('annual', 'sick', 'special', 'personal', 'maternity', 'paternity', 'unpaid', 'other'));
ALTER TABLE leave_allowances DROP CONSTRAINT IF EXISTS leave_allowances_leave_type_check;
ALTER TABLE leave_allowances ADD CONSTRAINT leave_allowances_leave_type_check CHECK (leave_type IN ('annual', 'sick', 'special', 'personal'));
