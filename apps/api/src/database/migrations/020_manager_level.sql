-- Position level "manager": same attendance rules as staff, and approves leave of staff-level people in their department.
ALTER TABLE positions DROP CONSTRAINT IF EXISTS positions_level_check;
ALTER TABLE positions ADD CONSTRAINT positions_level_check CHECK (level IN ('staff', 'manager', 'top'));
