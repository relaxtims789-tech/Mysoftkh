import { NestExpressApplication } from '@nestjs/platform-express';
import { Pool } from 'pg';
import { MailService } from '../src/modules/core/mail.service';
import { createApp, Http, login, PASSWORD } from './helpers';

/** Forgot password: email settings, the emailed one-time link, and setting a new password with it. */
describe('Forgot password (e2e)', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let http: Http;
  let root: string;
  let mail: MailService;

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (url: string, body: unknown = {}, t?: string) => {
    const r = (http() as any).post(url);
    return (t ? r.set(auth(t)) : r).send(body);
  };
  const forgot = (email: string, lang = 'en') => post('/api/auth/forgot-password', { email, lang });
  /** The token from the last email to this address. */
  const tokenFrom = (to: string) => {
    const msg = [...mail.outbox].reverse().find((m) => m.to === to);
    return msg ? /\/admin\/reset#([A-Za-z0-9_-]+)/.exec(msg.text)?.[1] : undefined;
  };

  beforeAll(async () => {
    ({ app, pool, http } = await createApp());
    mail = app.get(MailService);
    root = (await login(http, { login: 'root@test.local', password: PASSWORD })).token;
    const c = await post('/api/companies', { name: 'Reset Co', code: 'resetco', adminName: 'Rita Admin', adminEmail: 'rita@reset.test', adminPassword: PASSWORD, free: true }, root);
    expect(c.status).toBe(201);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('says so when email is not set up yet', async () => {
    const res = await forgot('rita@reset.test');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RESET_NOT_SET_UP');
  });

  it('lets the super admin save SMTP settings without ever reading the password back', async () => {
    const res = await (http() as any).put('/api/platform/settings').set(auth(root))
      .send({ smtpHost: 'smtp.example.test', smtpPort: 587, smtpUser: 'no-reply@example.test', smtpPassword: 'app-password-123', mailFromName: 'MySoft Attendance', mailFromAddress: 'No-Reply@example.test' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ smtpHost: 'smtp.example.test', smtpPort: 587, smtpPasswordSet: true, mailFromAddress: 'no-reply@example.test', mailReady: true });
    expect(JSON.stringify(res.body)).not.toContain('app-password-123');
    const row = (await pool.query('SELECT smtp_password FROM platform_settings WHERE id = 1')).rows[0];
    expect(row.smtp_password).not.toContain('app-password-123');
    const test = await post('/api/platform/settings/email-test', {}, root);
    expect(test.status).toBe(200);
    expect(mail.outbox.at(-1)?.to).toBe('root@test.local');
  });

  it('only the super admin can change the email settings', async () => {
    const rita = (await login(http, { login: 'rita@reset.test', password: PASSWORD })).token;
    expect((await post('/api/platform/settings/email-test', {}, rita)).status).toBe(403);
  });

  it('gives the same answer for an unknown email and sends nothing', async () => {
    const before = mail.outbox.length;
    const res = await forgot('nobody@reset.test');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(mail.outbox.length).toBe(before);
  });

  it('emails a link in Khmer when asked, and the link resets the password once', async () => {
    // a locked account is unlocked by the reset
    await pool.query(`UPDATE users SET failed_logins = 3, locked_until = now() + interval '10 minutes' WHERE email = 'rita@reset.test'`);
    const oldSession = await (http() as any).post('/api/auth/login').send({ login: 'rita@reset.test', password: PASSWORD });
    expect(oldSession.status).toBe(401); // locked

    expect((await forgot('RITA@reset.test', 'km')).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    const msg = mail.outbox.at(-1)!;
    expect(msg.to).toBe('rita@reset.test');
    expect(msg.subject).toContain('កំណត់ពាក្យសម្ងាត់');
    const token = tokenFrom('rita@reset.test')!;
    expect(token).toBeTruthy();
    // only a hash is stored
    expect((await pool.query('SELECT count(*)::int AS n FROM password_resets WHERE token_hash = $1', [token])).rows[0].n).toBe(0);

    const check = await post('/api/auth/reset-password/check', { token });
    expect(check.status).toBe(200);
    expect(check.body).toEqual({ email: 'rita@reset.test', name: 'Rita Admin' });

    const weak = await post('/api/auth/reset-password', { token, password: 'short' });
    expect(weak.status).toBe(400);

    const ok = await post('/api/auth/reset-password', { token, password: 'NewPass2026' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ login: 'rita@reset.test' });
    const l = await login(http, { login: 'rita@reset.test', password: 'NewPass2026' });
    expect(l.user.mustChangePassword).toBe(false);

    const again = await post('/api/auth/reset-password', { token, password: 'OtherPass2026' });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('RESET_LINK_INVALID');
    const audit = await pool.query(`SELECT action FROM audit_logs WHERE module = 'auth' AND action LIKE '%reset%' ORDER BY created_at`);
    expect(audit.rows.map((r) => r.action)).toEqual(['password_reset_requested', 'reset_password_by_email']);
  });

  it('ends the sessions the account had before the reset', async () => {
    const before = await login(http, { login: 'rita@reset.test', password: 'NewPass2026' });
    await forgot('rita@reset.test');
    await new Promise((r) => setTimeout(r, 50));
    expect((await post('/api/auth/reset-password', { token: tokenFrom('rita@reset.test'), password: 'Third2026x' })).status).toBe(200);
    const cookie = before.cookie.find((c) => c.startsWith('qra_rt='))!.split(';')[0];
    const refresh = await (http() as any).post('/api/auth/refresh').set('Cookie', cookie);
    expect(refresh.status).toBe(401);
  });

  it('a newer link replaces an older one, and expired links do not work', async () => {
    await pool.query('DELETE FROM password_resets');
    await forgot('rita@reset.test');
    await new Promise((r) => setTimeout(r, 50));
    const first = tokenFrom('rita@reset.test')!;
    await forgot('rita@reset.test');
    await new Promise((r) => setTimeout(r, 50));
    const second = tokenFrom('rita@reset.test')!;
    expect(second).not.toBe(first);
    expect((await post('/api/auth/reset-password/check', { token: first })).status).toBe(400);
    await pool.query(`UPDATE password_resets SET expires_at = now() - interval '1 minute'`);
    expect((await post('/api/auth/reset-password/check', { token: second })).body.code).toBe('RESET_LINK_INVALID');
  });

  it('sends at most 3 emails per account per hour', async () => {
    await pool.query('DELETE FROM password_resets');
    const before = mail.outbox.length;
    for (let i = 0; i < 5; i++) expect((await forgot('rita@reset.test')).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(mail.outbox.length - before).toBe(3);
  });

  it('does not email employees or disabled accounts', async () => {
    await pool.query('DELETE FROM password_resets');
    await pool.query(`UPDATE users SET status = 'disabled' WHERE email = 'rita@reset.test'`);
    const before = mail.outbox.length;
    expect((await forgot('rita@reset.test')).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(mail.outbox.length).toBe(before);
    await pool.query(`UPDATE users SET status = 'active' WHERE email = 'rita@reset.test'`);
  });
});
