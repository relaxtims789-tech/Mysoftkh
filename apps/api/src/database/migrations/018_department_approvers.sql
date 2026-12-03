-- Leave approvers per department: employees who approve the department's leave requests in the staff app.
CREATE TABLE department_approvers (
  company_id     uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  department_id  uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  employee_id    uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (department_id, employee_id)
);
CREATE INDEX department_approvers_employee ON department_approvers (employee_id);
