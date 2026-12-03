import { Injectable } from '@nestjs/common';
import { Db, Queryable } from '../../database/db.service';
import { AuthUser } from '../../common/auth';
import { badRequest, conflict, forbidden, notFound, rethrowUnique } from '../../common/errors';
import { hashPassword, tempPassword } from '../../common/crypto';
import { normalizePhone } from '../../common/phone';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';

/** Roles an employee's log-in can have, from least to most access. */
export const EMPLOYEE_ROLES = ['employee', 'manager', 'hr', 'company_admin'] as const;

/** Names compared for "same person": trimmed, single spaces, any case. */
const SAME_NAME = (a: string, b: string) => `lower(regexp_replace(btrim(${a}), '\\s+', ' ', 'g')) = lower(regexp_replace(btrim(${b}), '\\s+', ' ', 'g'))`;

export const isSuperAdmin = (u: AuthUser) => u.role === 'company_admin' || u.role === 'super_admin';

/**
 * Who may use the admin pages: the role on an employee's log-in, and the old separate staff accounts that can be
 * joined to an employee. Only a Company admin changes roles, nobody changes their own, and one Company admin always stays.
 */
@Injectable()
export class AccessService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly auth: AuthService) {}

  /** HR looks after everyone except Company admins (their sign-in, password and status). */
  assertMayManage(actor: AuthUser, targetRole: string | null | undefined) {
    if (targetRole === 'company_admin' && !isSuperAdmin(actor)) throw forbidden('Only a Company admin can change a Company admin.', 'SUPER_ADMIN_ONLY');
  }

  /** Refuses the change when no other Company admin could sign in afterwards. */
  async assertOtherAdmin(companyId: string, userId: string, tx: Queryable) {
    // The rows are locked so two admins cannot remove each other at the same time.
    const rows = await tx.query(`SELECT id, status, employee_id FROM users WHERE company_id = $1 AND role = 'company_admin' ORDER BY id FOR UPDATE`, [companyId]);
    const others = rows.filter((r) => r.id !== userId && r.status === 'active');
    const linked = others.filter((r) => r.employee_id).map((r) => r.employee_id);
    const activeEmployees = new Set((await tx.query(`SELECT id FROM employees WHERE id = ANY($1::uuid[]) AND status = 'active'`, [linked])).map((r) => r.id));
    if (!others.some((r) => !r.employee_id || activeEmployees.has(r.employee_id))) {
      throw badRequest('At least one Company admin must stay.', 'LAST_ADMIN');
    }
  }

  async departmentsOf(userId: string, tx: Queryable = this.db): Promise<string[]> {
    return (await tx.query('SELECT department_id FROM manager_departments WHERE user_id = $1', [userId])).map((r) => r.department_id);
  }

  /** Sets the role (and, for managers, the departments) of an employee's log-in, inside the caller's transaction. */
  async setRole(
    tx: Queryable, companyId: string, login: { id: string; role: string }, role: string | undefined, departmentIds: string[] | undefined,
    actor: AuthUser, employeeId: string, ip: string,
  ) {
    const next = role ?? login.role;
    const before = await this.departmentsOf(login.id, tx);
    const wanted = next !== 'manager' ? [] : departmentIds ? [...new Set(departmentIds)] : before;
    const sameDeps = wanted.length === before.length && wanted.every((d) => before.includes(d));
    if (next === login.role && sameDeps) return;
    if (!isSuperAdmin(actor)) throw forbidden('Only a Company admin can give or change roles.', 'SUPER_ADMIN_ONLY');
    if (next !== login.role) {
      if (login.id === actor.id) throw badRequest('You cannot change your own role.', 'SELF_CHANGE');
      if (login.role === 'company_admin') await this.assertOtherAdmin(companyId, login.id, tx);
      await tx.query('UPDATE users SET role = $2, updated_at = now() WHERE id = $1', [login.id, next]);
      // Sign in again with the new role. (The current role is also read from the database on every request.)
      await tx.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [login.id]);
    }
    if (!sameDeps) {
      const valid = await tx.query('SELECT id FROM departments WHERE company_id = $1 AND id = ANY($2::uuid[])', [companyId, wanted]);
      if (valid.length !== wanted.length) throw badRequest('Department not found.', 'BAD_REFERENCE');
      await tx.query('DELETE FROM manager_departments WHERE user_id = $1', [login.id]);
      if (wanted.length) await tx.query('INSERT INTO manager_departments (user_id, department_id) SELECT $1, unnest($2::uuid[])', [login.id, wanted]);
    }
    await this.audit.log({
      companyId, userId: actor.id, action: 'change_role', module: 'employees', recordId: employeeId,
      oldValue: { role: login.role, departmentIds: before }, newValue: { role: next, departmentIds: wanted }, ip,
    }, tx);
  }

  /**
   * The log-in follows the employee record: ID and name always, phone and (with a role) email when they changed. People
   * with a role also sign in on the admin page by phone, so their phone must not be another admin's.
   */
  async syncLogin(tx: Queryable, employeeId: string, changed: { phone: boolean; email: boolean } = { phone: true, email: true }) {
    const u = await tx.maybeOne(
      `SELECT u.id, u.role, u.phone AS old_phone, u.phone_norm, u.email AS old_email, e.employee_code, e.name, e.phone, e.email
         FROM users u JOIN employees e ON e.id = u.employee_id WHERE e.id = $1`,
      [employeeId],
    );
    if (!u) return;
    const staff = u.role !== 'employee';
    const phone = changed.phone ? u.phone : u.old_phone;
    const phoneNorm = changed.phone ? normalizePhone(u.phone) : u.phone_norm;
    const email = !staff ? null : changed.email ? u.email : u.old_email;
    if (staff && changed.phone) await this.assertPhoneFree(tx, phoneNorm, u.id);
    if (changed.email && email) {
      const taken = await tx.maybeOne('SELECT 1 FROM users WHERE lower(email) = lower($1) AND id <> $2', [email, u.id]);
      if (taken) throw conflict('That email is already used by another account.', 'DUPLICATE');
    }
    await tx.query(
      'UPDATE users SET username = $2, name = $3, phone = $4, phone_norm = $5, email = $6, updated_at = now() WHERE id = $1',
      [u.id, u.employee_code, u.name, phone, phoneNorm, email],
    );
  }

  private async assertPhoneFree(tx: Queryable, phoneNorm: string | null, userId: string) {
    if (!phoneNorm) return;
    const taken = await tx.maybeOne(`SELECT 1 FROM users WHERE phone_norm = $1 AND role <> 'employee' AND status = 'active' AND id <> $2`, [phoneNorm, userId]);
    if (taken) throw conflict('That phone number is already used by another admin, HR or manager.', 'DUPLICATE');
  }

  /** Admin, HR and manager accounts without an employee record (from before roles were on employees). */
  async oldAccounts(companyId: string, actor: AuthUser) {
    // `match`: the one employee with the same name who has no role yet.
    const rows = await this.db.query(
      `SELECT u.id, u.name, u.email, u.phone, u.username, u.role, u.status, u.last_login_at AS "lastLoginAt",
              (SELECT CASE WHEN count(*) = 1 THEN json_build_object('employeeId', min(e.id::text), 'employeeCode', min(e.employee_code), 'name', min(e.name)) END
                 FROM employees e
                WHERE e.company_id = $1 AND e.status = 'active' AND ${SAME_NAME('e.name', 'u.name')}
                  AND NOT EXISTS (SELECT 1 FROM users r WHERE r.employee_id = e.id AND r.role <> 'employee')) AS match
         FROM users u WHERE u.company_id = $1 AND u.employee_id IS NULL AND u.role <> 'employee'
        ORDER BY u.created_at, u.id`,
      [companyId],
    );
    // The owner log-in (the first Company admin, made with the company) stays as it is, so there is always a way in.
    const owner = rows.find((r) => r.role === 'company_admin');
    return rows.map((r) => ({ ...r, owner: r.id === owner?.id, self: r.id === actor.id }));
  }

  private async oldAccount(companyId: string, userId: string, actor: AuthUser) {
    const u = (await this.oldAccounts(companyId, actor)).find((r) => r.id === userId);
    if (!u) throw notFound('Account');
    if (u.owner) throw badRequest('The owner log-in stays as it is.', 'OWNER_ACCOUNT');
    return u;
  }

  /** Turns an old account off (or on again) without joining it to an employee. */
  async setOldAccountStatus(companyId: string, userId: string, status: 'active' | 'disabled', actor: AuthUser, ip: string) {
    const u = await this.oldAccount(companyId, userId, actor);
    if (u.self) throw badRequest('You cannot disable yourself.', 'SELF_CHANGE');
    if (u.status === status) return { ok: true };
    await this.db.tx(async (tx) => {
      if (status === 'disabled' && u.role === 'company_admin') await this.assertOtherAdmin(companyId, userId, tx);
      await tx.query('UPDATE users SET status = $2, updated_at = now() WHERE id = $1', [userId, status]);
      await this.audit.log({ companyId, userId: actor.id, action: 'update', module: 'users', recordId: userId, oldValue: { status: u.status }, newValue: { status }, ip }, tx);
    });
    if (status === 'disabled') await this.auth.revokeAll(userId);
    return { ok: true };
  }

  /** A new temporary password for an account without an employee record (the owner log-in too). */
  async resetOldAccount(companyId: string, userId: string, actor: AuthUser, ip: string) {
    const u = (await this.oldAccounts(companyId, actor)).find((r) => r.id === userId);
    if (!u) throw notFound('Account');
    if (u.self) throw badRequest('Change your own password in your profile.', 'SELF_CHANGE');
    const password = tempPassword();
    await this.db.query('UPDATE users SET password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1', [userId, await hashPassword(password)]);
    await this.auth.revokeAll(userId);
    await this.audit.log({ companyId, userId: actor.id, action: 'reset_password', module: 'users', recordId: userId, ip });
    return { temporaryPassword: password, signIn: [u.email, u.phone].filter(Boolean).join(' or ') || u.username };
  }

  /**
   * Joins an old account to an employee: one account stays, with the old account's role, password and email, and the
   * employee's ID, phone sign-in and Telegram. Everything the employee's log-in did (requests, approvals, audit) moves to it.
   */
  async join(companyId: string, employeeId: string, userId: string, actor: AuthUser, ip: string) {
    const old = await this.oldAccount(companyId, userId, actor);
    try {
      await this.db.tx(async (tx) => {
        const staff = await tx.one('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
        if (staff.employee_id) throw badRequest('This account is already joined.', 'ALREADY_JOINED');
        if (staff.status !== 'active') throw badRequest('This account is turned off. Turn it on first.', 'ACCOUNT_DISABLED');
        const emp = await tx.maybeOne('SELECT id, employee_code, name, phone, email, status FROM employees WHERE company_id = $1 AND id = $2', [companyId, employeeId]);
        if (!emp) throw notFound('Employee');
        if (emp.status !== 'active') throw badRequest('This employee is disabled. Enable them first.', 'EMPLOYEE_INACTIVE');
        const login = await tx.maybeOne('SELECT * FROM users WHERE employee_id = $1 FOR UPDATE', [employeeId]);
        if (login && login.role !== 'employee') throw badRequest('This employee already has a role.', 'ALREADY_STAFF');
        if (login) {
          // Open sessions and unfinished Telegram links of the employee's log-in end here: they must not become an admin session.
          for (const t of ['refresh_tokens', 'telegram_link_tokens', 'telegram_group_tokens', 'manager_departments']) await tx.query(`DELETE FROM ${t} WHERE user_id = $1`, [login.id]);
          // Everything else that points at the employee's log-in now points at the account that stays (from the foreign keys).
          const refs = await tx.query(
            `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
               FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
              WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass AND c.conrelid <> 'users'::regclass`,
          );
          for (const r of refs) await tx.query(`UPDATE ${r.tbl} SET "${r.col}" = $1 WHERE "${r.col}" = $2`, [userId, login.id]);
          await tx.query('DELETE FROM users WHERE id = $1', [login.id]);
        }
        const phone = staff.phone ?? emp.phone;
        const phoneNorm = staff.phone_norm ?? normalizePhone(emp.phone);
        await this.assertPhoneFree(tx, phoneNorm, userId);
        const tg = !staff.telegram_user_id && login?.telegram_user_id ? login : staff;
        await tx.query(
          `UPDATE users SET employee_id = $2, username = $3, name = $4, phone = $5, phone_norm = $6, email = coalesce(email, $7),
                  telegram_user_id = $8, telegram_username = $9, telegram_lang = $10, telegram_linked_at = $11, updated_at = now()
            WHERE id = $1`,
          [userId, employeeId, emp.employee_code, emp.name, phone, phoneNorm, emp.email, tg.telegram_user_id, tg.telegram_username, tg.telegram_lang, tg.telegram_linked_at],
        );
        await tx.query('UPDATE employees SET email = coalesce(email, $2), phone = coalesce(phone, $3), updated_at = now() WHERE id = $1', [employeeId, staff.email, staff.phone]);
        await this.audit.log({
          companyId, userId: actor.id, action: 'join_account', module: 'employees', recordId: employeeId,
          oldValue: { account: old.name, email: old.email, phone: old.phone, employeeLogin: login?.id ?? null }, newValue: { account: userId, role: staff.role }, ip,
        }, tx);
      });
    } catch (e) {
      rethrowUnique(e, 'That email (or sign-in name) is already used.');
    }
    return { ok: true };
  }
}
