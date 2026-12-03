-- One account per person: the role is on the employee's own log-in. Log-ins that already belong to an employee with a
-- role: show the email and phone they sign in with on the employee record too.
UPDATE employees e SET email = coalesce(e.email, u.email), phone = coalesce(e.phone, u.phone)
  FROM users u
 WHERE u.employee_id = e.id AND u.role <> 'employee' AND (e.email IS NULL OR e.phone IS NULL);
