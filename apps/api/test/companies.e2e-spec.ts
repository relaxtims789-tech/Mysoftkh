import * as fs from 'fs';
import * as path from 'path';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Pool } from 'pg';
import { runMigrations } from '../src/database/migrate';
import { resetSuperAdmin } from '../src/database/reset-superadmin';
import { createApp, Http, login, PASSWORD } from './helpers';

const MIGRATIONS = path.join(__dirname, '..', 'src', 'database', 'migrations');

/** A company that used the system before: the update must not change its leave, payroll or plan. */
describe('updating an existing many-company database', () => {
  it('keeps every company as it was', async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await pool.query('CREATE TABLE schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const f of fs.readdirSync(MIGRATIONS).filter((x) => /^\d+.*\.sql$/.test(x) && x < '016').sort()) {
      await pool.query(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
      await pool.query('INSERT INTO schema_migrations (version) VALUES ($1)', [f]);
    }
    const co = (await pool.query(`INSERT INTO companies (name, code, billing_exempt, paid_until) VALUES ('Paying Co', 'paying', false, '2027-01-31') RETURNING id`)).rows[0].id;
    const e = (await pool.query(`INSERT INTO employees (company_id, employee_code, name) VALUES ($1, 'E1', 'Sok') RETURNING id`, [co])).rows[0].id;
    await pool.query(`INSERT INTO attendance_rules (company_id) VALUES ($1)`, [co]);
    await pool.query(`INSERT INTO payroll_settings (company_id, unpaid_leave_types) VALUES ($1, '{unpaid,personal}')`, [co]);
    for (const t of ['annual', 'sick', 'personal', 'maternity', 'unpaid', 'other']) {
      await pool.query(`INSERT INTO leave_requests (company_id, employee_id, leave_type, start_date, end_date, days) VALUES ($1, $2, $3, '2026-10-05', '2026-10-05', 1)`, [co, e, t]);
    }
    await pool.query(`INSERT INTO users (company_id, username, name, role, password_hash) VALUES ($1, 'boss', 'Boss', 'company_admin', 'x') RETURNING id`, [co]);
    const group = (await pool.query(
      `INSERT INTO telegram_groups (company_id, chat_id, title, bot, events) VALUES ($1, -100, 'Staff', 'staff', '{attendance,leave}') RETURNING id, events`, [co])).rows[0];

    const applied = await runMigrations(pool, () => undefined);
    expect(applied.length).toBeGreaterThan(15);
    expect((await pool.query('SELECT leave_type FROM leave_requests ORDER BY leave_type')).rows.map((r) => r.leave_type)).toEqual(['annual', 'maternity', 'other', 'personal', 'sick', 'unpaid']);
    expect((await pool.query('SELECT unpaid_leave_types AS t FROM payroll_settings')).rows[0].t).toEqual(['unpaid', 'personal']);
    expect((await pool.query('SELECT billing_exempt, status FROM companies')).rows[0]).toEqual({ billing_exempt: false, status: 'active' });
    expect((await pool.query('SELECT events FROM telegram_groups WHERE id = $1', [group.id])).rows[0].events).toEqual(group.events);
    expect((await pool.query('SELECT one_check_out, annual_notice_days, annual_whole_days FROM attendance_rules')).rows[0]).toEqual({ one_check_out: false, annual_notice_days: 0, annual_whole_days: false });
    expect((await pool.query('SELECT count(*)::int AS n FROM leave_allowances')).rows[0].n).toBe(0);
    await pool.end();
  }, 60_000);
});

/** Two companies on one server: the same employee IDs, and neither sees or changes anything of the other. */
describe('two companies', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let http: Http;
  let root: string;
  interface Co { id: string; admin: string; dep: string; pos: string; branch: string; emp: string; staff: string; qr: string; schedule: string; leave: string; key: string; group: string; topic: string; login: string }
  const co: Record<'cam' | 'lucky', Co> = {} as any;
  const req = (method: 'get' | 'post' | 'put' | 'delete', url: string, t: string, body?: unknown) => {
    const r = (http() as any)[method](url).set({ Authorization: `Bearer ${t}` });
    return body === undefined ? r : r.send(body);
  };

  async function company(code: 'cam' | 'lucky', free: boolean) {
    const c = await req('post', '/api/companies', root, { name: `${code} Co`, code, adminName: 'Boss', adminEmail: `boss@${code}.test`, adminPassword: PASSWORD, free });
    expect(c.status).toBe(201);
    const first = await login(http, { login: `boss@${code}.test`, password: PASSWORD });
    await req('put', '/api/auth/password', first.token, { currentPassword: PASSWORD, newPassword: 'AdminPass123' });
    const admin = (await login(http, { login: `boss@${code}.test`, password: 'AdminPass123' })).token;
    const id = (await pool.query('SELECT id FROM companies WHERE code = $1', [code])).rows[0].id;
    const dep = (await req('post', '/api/departments', admin, { name: 'Sales' })).body.id;
    const pos = (await req('post', '/api/positions', admin, { name: 'Officer' })).body.id;
    const branch = (await req('post', '/api/branches', admin, { name: 'Office', code: 'HQ', latitude: 11.55, longitude: 104.92, radius: 100 })).body.id;
    const qr = (await req('post', '/api/qr', admin, { branchId: branch, label: 'Door' })).body.id;
    const schedule = (await req('get', '/api/schedules', admin)).body[0].id;
    const made = await req('post', '/api/employees', admin, { employeeCode: 'E0001', name: `${code} person`, departmentId: dep, positionId: pos, branchId: branch, password: PASSWORD, phone: '012 000 111' });
    expect(made.status).toBe(201);
    const emp = made.body.employee.id;
    const s = await login(http, { companyCode: code, login: 'E0001', password: PASSWORD });
    await req('put', '/api/auth/password', s.token, { currentPassword: PASSWORD, newPassword: `Staff-${code}-1` });
    const leave = (await req('post', '/api/leave', s.token, { leaveType: 'sick', startDate: '2027-03-01', endDate: '2027-03-01', reason: `${code} secret` })).body.id;
    const key = (await req('post', '/api/integrations/keys', admin, { name: 'reader', scopes: ['punches', 'read'] })).body.key;
    const u = (await pool.query('SELECT id FROM users WHERE email = $1', [`boss@${code}.test`])).rows[0].id;
    const group = (await pool.query(`INSERT INTO telegram_groups (company_id, chat_id, title, bot) VALUES ($1, $2, $3, 'staff') RETURNING id`, [id, code === 'cam' ? -1 : -2, `${code} group`])).rows[0].id;
    const topic = (await pool.query(`INSERT INTO telegram_group_topics (group_id, thread_id, name) VALUES ($1, 5, $2) RETURNING id`, [group, `${code} topic`])).rows[0].id;
    co[code] = { id, admin, dep, pos, branch, emp, staff: s.token, qr, schedule, leave, key, group, topic, login: u };
  }

  beforeAll(async () => {
    ({ app, pool, http } = await createApp());
    root = (await login(http, { login: 'root@test.local', password: PASSWORD })).token;
    await company('cam', true);
    await company('lucky', false);
  }, 60_000);
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('the same employee ID and phone in both: the company code decides who signs in', async () => {
    for (const code of ['cam', 'lucky'] as const) {
      for (const name of ['E0001', '012 000 111']) {
        const s = await login(http, { companyCode: code, login: name, password: `Staff-${code}-1` });
        expect(s.user.company.code).toBe(code);
        expect(s.user.employee.name).toBe(`${code} person`);
      }
    }
    expect((await (http() as any).post('/api/auth/login').send({ companyCode: 'lucky', login: 'E0001', password: 'Staff-cam-1' })).status).toBe(401);
    expect((await (http() as any).post('/api/auth/login').send({ login: 'E0001', password: 'Staff-cam-1' })).status).toBe(401);
  });

  it('CAM is free, the other company has a trial; the Super Admin sees both and works in the one chosen', async () => {
    const list = (await req('get', '/api/companies', root)).body;
    expect(list.map((c: any) => c.code).sort()).toEqual(['cam', 'lucky']);
    expect((await pool.query('SELECT code, billing_exempt AS free FROM companies ORDER BY code')).rows).toEqual([{ code: 'cam', free: true }, { code: 'lucky', free: false }]);
    expect((await req('get', '/api/companies', co.cam.admin)).status).toBe(403);
    for (const p of ['settings', 'tiers', 'subscriptions', 'invoices', 'visitors']) expect([p, (await req('get', `/api/platform/${p}`, co.cam.admin)).status, (await req('get', `/api/platform/${p}`, root)).status]).toEqual([p, 403, 200]);
    for (const code of ['cam', 'lucky'] as const) {
      const seen = (await req('get', '/api/employees', root).set('x-company-id', co[code].id)).body.items;
      expect(seen.map((e: any) => e.name)).toEqual([`${code} person`]);
      // only a Super Admin may choose a company: the header does nothing for anyone else
      const other = code === 'cam' ? 'lucky' : 'cam';
      expect((await req('get', '/api/employees', co[code].admin).set('x-company-id', co[other].id)).body.items.map((e: any) => e.name)).toEqual([`${code} person`]);
    }
  });

  it('lists, reports and API keys show only the own company', async () => {
    const urls = ['/api/employees?status=all', '/api/employees/old-accounts', '/api/departments', '/api/positions', '/api/branches', '/api/qr', '/api/schedules', '/api/holidays', '/api/leave', '/api/leave/balances',
      '/api/leave/approvers', '/api/leave/top-approvers', '/api/leave/department-managers', '/api/leave/policy', '/api/corrections', '/api/devices', '/api/overtime?from=2026-01-01&to=2026-01-31', '/api/attendance/live', '/api/attendance/records?from=2026-01-01&to=2026-12-31',
      '/api/dashboard', '/api/reports/daily', '/api/reports/leave?from=2027-03-01&to=2027-03-31', '/api/integrations/keys', '/api/telegram-groups', '/api/audit-logs', '/api/payroll/settings', '/api/companies/current'];
    for (const code of ['cam', 'lucky'] as const) {
      const other = code === 'cam' ? 'lucky' : 'cam';
      const foreign = [`${other} person`, `${other} secret`, `${other} group`, `${other} topic`, `boss@${other}.test`, `${other} Co`, ...Object.entries(co[other]).filter(([k]) => ['id', 'dep', 'pos', 'branch', 'emp', 'qr', 'schedule', 'leave', 'group', 'topic', 'login'].includes(k)).map(([, v]) => v)];
      for (const url of urls) {
        const r = await req('get', url, co[code].admin);
        expect([url, r.status]).toEqual([url, 200]);
        for (const f of foreign) expect([url, r.text.includes(f)]).toEqual([url, false]);
      }
      const byKey = await (http() as any).get('/api/employees').set('x-api-key', co[code].key);
      expect(byKey.body.items.map((e: any) => e.name)).toEqual([`${code} person`]);
      expect((await (http() as any).get(`/api/employees/${co[other].emp}`).set('x-api-key', co[code].key)).status).toBe(404);
    }
  });

  it('an admin cannot read or change anything of the other company by its id', async () => {
    const me = co.lucky;
    const x = co.cam;
    const before = (await pool.query(`SELECT row_to_json(e) AS e FROM employees e WHERE id = $1`, [x.emp])).rows[0].e;
    const calls: [('get' | 'post' | 'put' | 'delete'), string, unknown?][] = [
      ['get', `/api/employees/${x.emp}`], ['put', `/api/employees/${x.emp}`, { name: 'Hacked' }], ['delete', `/api/employees/${x.emp}`],
      ['post', `/api/employees/${x.emp}/reset-password`, {}], ['post', `/api/employees/${x.emp}/reset-device`, {}], ['delete', `/api/employees/${x.emp}/photo`],
      ['put', `/api/employees/old-accounts/${x.login}`, { status: 'disabled' }], ['post', `/api/employees/old-accounts/${x.login}/reset-password`, {}],
      ['post', `/api/employees/${me.emp}/join-account`, { userId: x.login }], ['post', `/api/employees/${x.emp}/join-account`, { userId: me.login }],
      ['put', `/api/departments/${x.dep}`, { name: 'Hacked' }], ['delete', `/api/departments/${x.dep}`], ['put', `/api/positions/${x.pos}`, { name: 'Hacked' }],
      ['get', `/api/branches/${x.branch}`], ['put', `/api/branches/${x.branch}`, { name: 'Hacked' }], ['put', `/api/schedules/${x.schedule}`, { checkInFrom: '07:00' }],
      ['get', `/api/qr/${x.qr}/print`], ['post', `/api/qr/${x.qr}/disable`, {}], ['post', `/api/qr/${x.qr}/regenerate`, {}],
      ['post', `/api/leave/${x.leave}/approve`, {}], ['post', `/api/leave/${x.leave}/reject`, {}], ['post', `/api/leave/${x.leave}/cancel`, {}],
      ['post', `/api/leave/approvals/${x.leave}/approve`, {}], ['get', `/api/leave/balance?employeeId=${x.emp}`],
      ['post', '/api/leave', { employeeId: x.emp, leaveType: 'sick', startDate: '2027-05-03', endDate: '2027-05-03' }],
      ['put', `/api/leave/min-staff/${x.dep}`, { minStaffAtWork: 1 }], ['put', `/api/leave/approvers/${x.dep}`, { employeeIds: [me.emp] }], ['put', `/api/leave/approvers/${me.dep}`, { employeeIds: [x.emp] }],
      ['put', `/api/leave/position-levels/${x.pos}`, { level: 'top' }], ['put', '/api/leave/top-approvers', { employeeIds: [x.emp] }],
      ['get', `/api/attendance/history?employeeId=${x.emp}&from=2026-01-01&to=2026-01-31`],
      ['post', '/api/corrections/manual', { employeeId: x.emp, workDate: '2026-11-02', attendanceType: 'check_in', time: '08:00', reason: 'Forgot to scan' }],
      ['put', `/api/telegram-groups/${x.group}`, { active: false }], ['post', `/api/telegram-groups/${x.group}/test`, {}], ['put', `/api/telegram-groups/${x.group}/topics/${x.topic}`, { take: 'check_in' }],
      ['put', `/api/telegram-groups/${me.group}/topics/${x.topic}`, { take: 'check_in' }], ['delete', `/api/telegram-groups/${x.group}/topics/${x.topic}`], ['delete', `/api/telegram-groups/${x.group}`],
      ['put', `/api/employees/${me.emp}`, { role: 'manager', departmentIds: [x.dep] }], ['put', `/api/employees/${me.emp}`, { departmentId: x.dep }], ['put', `/api/employees/${me.emp}`, { branchId: x.branch }], ['put', `/api/employees/${me.emp}`, { scheduleId: x.schedule }],
      ['put', `/api/companies/${x.id}`, { name: 'Hacked' }], ['get', `/api/companies/${x.id}`],
    ];
    for (const [m, url, body] of calls) {
      const r = await req(m, url, me.admin, body);
      expect([m, url, r.status, r.status >= 400 && r.status < 500]).toEqual([m, url, r.status, true]);
      expect([m, url, /^Cannot (GET|PUT|POST|DELETE) /.test(String(r.body?.message))]).toEqual([m, url, false]);
    }
    expect((await pool.query(`SELECT row_to_json(e) AS e FROM employees e WHERE id = $1`, [x.emp])).rows[0].e).toEqual(before);
    expect((await pool.query('SELECT status FROM leave_requests WHERE id = $1', [x.leave])).rows[0].status).toBe('pending');
    expect((await pool.query('SELECT status FROM users WHERE id = $1', [x.login])).rows[0].status).toBe('active');
    expect((await pool.query('SELECT count(*)::int AS n FROM department_approvers')).rows[0].n + (await pool.query('SELECT count(*)::int AS n FROM top_level_approvers')).rows[0].n).toBe(0);
    expect((await pool.query('SELECT count(*)::int AS n FROM telegram_group_topics WHERE group_id = $1', [x.group])).rows[0].n).toBe(1);
    // staff of one company: not the other's requests either
    expect((await req('post', `/api/leave/${x.leave}/cancel`, me.staff, {})).status).toBeGreaterThanOrEqual(400);
    expect((await req('get', `/api/leave/staffing?start=2027-03-01&end=2027-03-01&employeeId=${x.emp}`, me.staff)).text).not.toContain('cam');
  });

  it('a rule of one company does not touch the other', async () => {
    expect((await req('put', '/api/settings/attendance-rules', co.cam.admin, { oneCheckOut: true, annualNoticeDays: 2, annualWholeDays: true })).body).toMatchObject({ oneCheckOut: true, annualNoticeDays: 2, annualWholeDays: true });
    expect((await req('get', '/api/leave/rules', co.cam.staff)).body.annualNoticeWorkdays).toBe(2);
    expect((await req('get', '/api/leave/rules', co.lucky.staff)).body).toMatchObject({ annualNoticeWorkdays: 0, annualEarliest: null, annualWholeDays: false });
    expect((await req('get', '/api/settings/attendance-rules', co.lucky.admin)).body).toMatchObject({ oneCheckOut: false, annualNoticeDays: 0, annualWholeDays: false });
  });

  it('a fingerprint punch lands only in the company of the API key', async () => {
    const r = await (http() as any).post('/api/integrations/punches').set('x-api-key', co.cam.key).send({ punches: [{ source: 'zkteco', employeeCode: 'E0001', time: '2026-11-02T08:00:00+07:00', externalId: 'cam-1' }] });
    expect(r.status).toBeLessThan(300);
    expect((await pool.query('SELECT DISTINCT company_id FROM attendance')).rows).toEqual([{ company_id: co.cam.id }]);
  });

  it('Super Admin from .env: created, reset, and never takes over a company account', async () => {
    expect(await resetSuperAdmin(pool, 'owner@platform.test', 'Owner12345')).toBe('created');
    const first = await login(http, { login: 'Owner@platform.test', password: 'Owner12345' });
    expect(first.user.role).toBe('super_admin');
    await pool.query(`UPDATE users SET status = 'disabled', locked_until = now() + interval '1 hour' WHERE email = 'owner@platform.test'`);
    expect(await resetSuperAdmin(pool, 'owner@platform.test', 'Other12345')).toBe('reset');
    expect((await login(http, { login: 'owner@platform.test', password: 'Other12345' })).user.role).toBe('super_admin');
    expect((await (http() as any).post('/api/auth/login').send({ login: 'owner@platform.test', password: 'Owner12345' })).status).toBe(401);
    expect((await (http() as any).post('/api/auth/refresh').set('Cookie', first.cookie)).status).toBe(401);
    await expect(resetSuperAdmin(pool, 'boss@cam.test', 'Other12345')).rejects.toThrow('Nothing was changed');
    await expect(resetSuperAdmin(pool, 'owner@platform.test', 'short')).rejects.toThrow('at least 8');
    await expect(resetSuperAdmin(pool, 'owner@platform.test', '')).rejects.toThrow('SUPERADMIN_PASSWORD');
    expect((await login(http, { login: 'boss@cam.test', password: 'AdminPass123' })).user.role).toBe('company_admin');
  });
});
