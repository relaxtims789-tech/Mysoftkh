-- Leave balance option: 'per_type' (option 1: each leave type has its own days) or 'total' (option 2: one yearly total
-- that every annual / sick / special / personal leave cuts; each type keeps only its max days per month).
ALTER TABLE leave_policies
  ADD COLUMN balance_mode text NOT NULL DEFAULT 'per_type' CHECK (balance_mode IN ('per_type', 'total')),
  ADD COLUMN total_days_per_year numeric(6,2) CHECK (total_days_per_year IS NULL OR (total_days_per_year >= 0 AND total_days_per_year <= 366)),
  ADD COLUMN total_when_used_up text NOT NULL DEFAULT 'block' CHECK (total_when_used_up IN ('block', 'unpaid')),
  ADD COLUMN total_carry_over_max_hours numeric(7,2) DEFAULT 0 CHECK (total_carry_over_max_hours IS NULL OR total_carry_over_max_hours >= 0);

-- A leave type may have only a monthly limit (no days per year).
ALTER TABLE leave_allowances ALTER COLUMN days_per_year DROP NOT NULL;
