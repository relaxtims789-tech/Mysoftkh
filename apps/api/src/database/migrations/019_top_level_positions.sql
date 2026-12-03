-- Position levels: leave of people in a "top" position is approved by special approvers, not the department approvers.
ALTER TABLE positions ADD COLUMN level text NOT NULL DEFAULT 'staff' CHECK (level IN ('staff', 'top'));
CREATE TABLE top_level_approvers (
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, employee_id)
);
