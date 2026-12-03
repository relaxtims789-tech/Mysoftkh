-- Monthly limit per leave type: at most this many days of the leave in one calendar month (approved + waiting).
-- NULL = no monthly limit.
ALTER TABLE leave_allowances ADD COLUMN max_days_per_month numeric(5,2)
  CHECK (max_days_per_month IS NULL OR (max_days_per_month >= 0 AND max_days_per_month <= 31));
