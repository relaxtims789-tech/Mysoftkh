-- Leave balance in days and hours:
--  * "Special leave" is a new leave type. Personal leave of every company stays personal leave.
--  * Sick leave of 2 days or more asks for a photo of the medical certificate (HR decides when there is none).
--  * Gender on the employee profile: women get 90 days of maternity leave, men 7 days of paternity leave.

ALTER TABLE leave_requests DROP CONSTRAINT IF EXISTS leave_requests_leave_type_check;
ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_leave_type_check
  CHECK (leave_type IN ('annual', 'sick', 'special', 'personal', 'maternity', 'paternity', 'unpaid', 'other'));
ALTER TABLE leave_requests ADD COLUMN certificate_url text;

ALTER TABLE leave_allowances DROP CONSTRAINT IF EXISTS leave_allowances_leave_type_check;
ALTER TABLE leave_allowances ADD CONSTRAINT leave_allowances_leave_type_check CHECK (leave_type IN ('annual', 'sick', 'special', 'personal', 'other'));

ALTER TABLE employees ADD COLUMN gender text CHECK (gender IN ('man', 'woman'));
