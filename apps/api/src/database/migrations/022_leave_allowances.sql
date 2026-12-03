-- Yearly leave allowance per leave type, counted in hours. Approved and pending leave cuts its hours from the total.
CREATE TABLE leave_policies (
  company_id         uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  -- 'calendar' = the leave year is 1 January - 31 December; 'hire_date' = it starts on each employee's hire date.
  year_start         text NOT NULL DEFAULT 'calendar' CHECK (year_start IN ('calendar', 'hire_date')),
  -- Staff hired during a calendar year get the allowance for the months left (incl. the hire month).
  prorate_new_staff  boolean NOT NULL DEFAULT true,
  -- First set up: there is nothing to carry over from leave years that ended before this day.
  started_on         date NOT NULL DEFAULT current_date,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- No row for a leave type = no limit.
CREATE TABLE leave_allowances (
  company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  leave_type           text NOT NULL CHECK (leave_type IN ('annual', 'sick', 'personal', 'other')),
  days_per_year        numeric(6,2) NOT NULL CHECK (days_per_year >= 0 AND days_per_year <= 366),
  -- 'block' = a request over the hours left is refused; 'unpaid' = it is saved as unpaid leave.
  when_used_up         text NOT NULL DEFAULT 'block' CHECK (when_used_up IN ('block', 'unpaid')),
  -- Unused hours of last year added to this year: 0 = none, NULL = all, otherwise at most this many hours.
  carry_over_max_hours numeric(7,2) DEFAULT 0 CHECK (carry_over_max_hours IS NULL OR carry_over_max_hours >= 0),
  PRIMARY KEY (company_id, leave_type)
);

-- Set when a request was saved as unpaid leave because the hours of the asked type were used up.
ALTER TABLE leave_requests ADD COLUMN requested_type text;
