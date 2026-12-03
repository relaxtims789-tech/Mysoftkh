import { Pool } from 'pg';
import { config } from '../config';
import { hashPassword } from '../common/crypto';
import { PASSWORD_RULE, PASSWORD_RULE_TEXT } from '../modules/auth/auth.dto';
import { runMigrations } from './migrate';

/**
 * Super Admin from SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD (.env): creates the account, or gives the existing one this
 * password, turns it on, unlocks it and signs it out everywhere. Other accounts are never changed.
 */
export async function resetSuperAdmin(pool: Pool, email = config.superAdminEmail, password = config.superAdminPassword): Promise<'created' | 'reset'> {
  if (!email || !password) throw new Error('Set SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD in .env first.');
  if (!PASSWORD_RULE.test(password)) throw new Error(PASSWORD_RULE_TEXT);
  const login = email.trim().toLowerCase();
  const hash = await hashPassword(password);
  const { rows } = await pool.query('SELECT id, role FROM users WHERE lower(email) = $1 OR (company_id IS NULL AND lower(username) = $1)', [login]);
  if (rows.some((u) => u.role !== 'super_admin')) throw new Error(`${login} is already the sign-in of a company account. Nothing was changed.`);
  if (!rows.length) {
    await pool.query(
      `INSERT INTO users (company_id, username, email, name, role, password_hash, must_change_password)
       VALUES (NULL, $1, $1, 'Super Admin', 'super_admin', $2, false)`,
      [login, hash],
    );
    return 'created';
  }
  await pool.query(
    `UPDATE users SET password_hash = $2, must_change_password = false, status = 'active', failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1`,
    [rows[0].id, hash],
  );
  await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [rows[0].id]);
  return 'reset';
}

if (require.main === module) {
  const pool = new Pool({ connectionString: config.databaseUrl });
  runMigrations(pool)
    .then(() => resetSuperAdmin(pool))
    .then((done) => console.log(`Super Admin ${config.superAdminEmail}: ${done === 'created' ? 'created' : 'password reset'}. Sign in on /admin.`))
    .then(() => pool.end())
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
}
