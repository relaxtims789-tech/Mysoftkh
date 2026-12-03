-- Late deduction by late days: e.g. 3 late days in a month cut 1 day of salary, 6 cut 2 days.
-- late_repeat: after the last step, 1 more day is cut for every N more late days (0 = no more).
ALTER TABLE payroll_settings DROP CONSTRAINT IF EXISTS payroll_settings_late_mode_check;
ALTER TABLE payroll_settings ADD CONSTRAINT payroll_settings_late_mode_check CHECK (late_mode IN ('per_minute', 'per_time', 'per_days'));
ALTER TABLE payroll_settings ADD COLUMN late_steps jsonb NOT NULL DEFAULT '[{"late":3,"cut":1},{"late":6,"cut":2}]';
ALTER TABLE payroll_settings ADD COLUMN late_repeat integer NOT NULL DEFAULT 3 CHECK (late_repeat BETWEEN 0 AND 31);
