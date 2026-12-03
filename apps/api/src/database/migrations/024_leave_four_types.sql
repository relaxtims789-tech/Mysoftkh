-- Four leave types: Annual, Sick and Special each have their own yearly balance set by the company; Maternity
-- (women 90 days) / Paternity (men 7 days) is a fixed length. "Other" and "Unpaid" can no longer be requested
-- (existing requests stay as they are; "Unpaid" is still what a request becomes when a balance runs out and the
-- company chose "Save it as unpaid leave").

ALTER TABLE leave_allowances DROP CONSTRAINT IF EXISTS leave_allowances_leave_type_check;
ALTER TABLE leave_allowances ADD CONSTRAINT leave_allowances_leave_type_check CHECK (leave_type IN ('annual', 'sick', 'special', 'personal'));

-- Special leave was "7 days a year, from annual leave": companies that already set up allowances keep 7 days,
-- now as its own balance.
INSERT INTO leave_allowances (company_id, leave_type, days_per_year, when_used_up, carry_over_max_hours)
SELECT company_id, 'special', 7, 'block', 0 FROM leave_policies
ON CONFLICT (company_id, leave_type) DO NOTHING;
