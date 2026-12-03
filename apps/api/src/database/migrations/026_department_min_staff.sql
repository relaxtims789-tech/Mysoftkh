-- Department rule: at least this many active staff must be at work on every work day. Annual / special leave that
-- would leave fewer at work is refused. NULL = no limit.
ALTER TABLE departments ADD COLUMN min_staff_at_work integer CHECK (min_staff_at_work IS NULL OR min_staff_at_work >= 0);
