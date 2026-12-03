import { NestExpressApplication } from '@nestjs/platform-express';
import { Pool } from 'pg';
import { createApp, FakePhone, Http, login, north, PASSWORD } from './helpers';

/**
 * End-to-end: super admin creates a company, the admin sets it up, employees register phones and scan.
 * Runs against a real PostgreSQL (embedded, started by global-setup.js).
 */
describe('QR attendance (e2e)', () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let http: Http;
  let admin: string;
  let branch: { id: string; latitude: number; longitude: number };
  let qrToken: string;
  let qrId: string;
  const BR = { latitude: 11.5564, longitude: 104.9282 };
  const emp: Record<string, { id: string; token: string; phone: FakePhone }> = {};

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const get = (url: string, t: string) => (http() as any).get(url).set(auth(t));
  const post = (url: string, t: string, body: unknown = {}) => (http() as any).post(url).set(auth(t)).send(body);
  const put = (url: string, t: string, body: unknown = {}) => (http() as any).put(url).set(auth(t)).send(body);
  const shiftDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const count = async (sql: string, params: unknown[] = []) => Number((await pool.query(sql, params)).rows[0].n);

  /** Every schedule day is a working day and the day spans the whole clock, so tests do not depend on the time they run. */
  async function allDaySchedule() {
    const list = (await get('/api/schedules', admin)).body;
    await put(`/api/schedules/${list[0].id}`, admin, { startTime: '00:00', endTime: '23:59', lunchStart: null, lunchEnd: null, lateAfterMinutes: 0, graceMinutes: 0, workDays: [1, 2, 3, 4, 5, 6, 7] });
  }

  async function addEmployee(code: string, extra: Record<string, unknown> = {}) {
    const res = await post('/api/employees', admin, { employeeCode: code, name: `Employee ${code}`, branchId: branch.id, password: PASSWORD, ...extra });
    expect(res.status).toBe(201);
    const l = await login(http, { companyCode: 'acme', login: code, password: PASSWORD });
    // new employees must change their password before anything else
    expect((await get('/api/attendance/today', l.token)).body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await put('/api/auth/password', l.token, { currentPassword: PASSWORD, newPassword: 'Changed123' })).status).toBe(200);
    const phone = new FakePhone();
    emp[code] = { id: res.body.employee.id, token: l.token, phone };
    return emp[code];
  }

  beforeAll(async () => {
    ({ app, pool, http } = await createApp());
    const root = await login(http, { login: 'root@test.local', password: PASSWORD });
    const c = await post('/api/companies', root.token, { name: 'Acme Co', code: 'acme', adminName: 'Ann Admin', adminEmail: 'ann@acme.test', adminPassword: PASSWORD, free: true });
    expect(c.status).toBe(201);
    const a = await login(http, { login: 'ann@acme.test', password: PASSWORD });
    await put('/api/auth/password', a.token, { currentPassword: PASSWORD, newPassword: 'AdminPass123' });
    admin = (await login(http, { login: 'ann@acme.test', password: 'AdminPass123' })).token;
    const b = await post('/api/branches', admin, { name: 'CAM Phnom Penh', code: 'PP', ...BR, radius: 100 });
    expect(b.status).toBe(201);
    branch = b.body;
    const q = await post('/api/qr', admin, { branchId: branch.id, label: 'Entrance' });
    expect(q.status).toBe(201);
    qrToken = q.body.token;
    qrId = q.body.id;
    expect(q.body.url).toMatch(new RegExp(`/scan/${qrToken}$`));
    await allDaySchedule();
    await addEmployee('E1');
    await addEmployee('E2');
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  describe('authentication', () => {
    it('rejects a wrong password with a generic message', async () => {
      const res = await (http() as any).post('/api/auth/login').send({ companyCode: 'acme', login: 'E1', password: 'nope' });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
    });

    it('locks an account after 5 wrong passwords', async () => {
      await post('/api/employees', admin, { employeeCode: 'LOCK1', name: 'Lock Test', password: PASSWORD });
      for (let i = 0; i < 5; i++) await (http() as any).post('/api/auth/login').send({ companyCode: 'acme', login: 'LOCK1', password: 'wrong' });
      const res = await (http() as any).post('/api/auth/login').send({ companyCode: 'acme', login: 'LOCK1', password: PASSWORD });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('ACCOUNT_LOCKED');
    });

    it('rejects requests without a token', async () => {
      expect((await (http() as any).get('/api/attendance/today')).status).toBe(401);
    });

    it('refresh rotates the cookie; logout ends the session', async () => {
      const l = await login(http, { companyCode: 'acme', login: 'E1', password: 'Changed123' });
      const r1 = await (http() as any).post('/api/auth/refresh').set('Cookie', l.cookie);
      expect(r1.status).toBe(200);
      expect(r1.body.accessToken).toBeTruthy();
      const newCookie = r1.headers['set-cookie'];
      expect((await (http() as any).post('/api/auth/logout').set('Cookie', newCookie)).status).toBe(200);
      expect((await (http() as any).post('/api/auth/refresh').set('Cookie', newCookie)).status).toBe(401);
    });

    it('employees cannot use admin endpoints', async () => {
      expect((await get('/api/employees', emp.E1.token)).status).toBe(403);
      expect((await post('/api/qr', emp.E1.token, { branchId: branch.id })).status).toBe(403);
    });

    it('validates input and rejects unknown fields', async () => {
      const res = await post('/api/branches', admin, { name: 'X', code: 'X1', latitude: 200, longitude: 0 });
      expect(res.status).toBe(400);
      expect((await post('/api/branches', admin, { name: 'X', code: 'X2', latitude: 1, longitude: 1, hacker: true })).status).toBe(400);
    });
  });

  describe('device binding', () => {
    it('first phone is approved automatically, a second phone waits for approval', async () => {
      const r = await emp.E1.phone.register(http, emp.E1.token);
      expect(r.status).toBe(201);
      expect(r.body.device.status).toBe('active');
      const other = new FakePhone();
      const r2 = await other.register(http, emp.E1.token);
      expect(r2.body.device.status).toBe('pending');
      const scan = await post('/api/attendance/check-in', emp.E1.token, await other.scanBody(http, emp.E1.token, { qrToken, ...north(BR.latitude, BR.longitude, 10), accuracy: 10 }));
      expect(scan.status).toBe(403);
      expect(scan.body.code).toBe('DEVICE_PENDING');
    });

    it('an unregistered phone is rejected', async () => {
      const stranger = new FakePhone();
      const res = await post('/api/attendance/scan', emp.E2.token, await stranger.scanBody(http, emp.E2.token, { qrToken, ...BR, accuracy: 10 }));
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('DEVICE_NOT_REGISTERED');
    });
  });

  describe('scan pipeline', () => {
    it('records a check-in inside the geofence', async () => {
      const body = await emp.E1.phone.scanBody(http, emp.E1.token, { qrToken: `http://localhost:3200/scan/${qrToken}`, ...north(BR.latitude, BR.longitude, 40), accuracy: 12 });
      const res = await post('/api/attendance/scan', emp.E1.token, body);
      expect(res.status).toBe(200);
      expect(res.body.type).toBe('check_in');
      expect(res.body.branchName).toBe('CAM Phnom Penh');
      expect(res.body.distance).toBeGreaterThan(35);
      expect(res.body.distance).toBeLessThan(45);
      expect(await count(`SELECT count(*) n FROM attendance WHERE employee_id = $1`, [emp.E1.id])).toBe(1);
    });

    it('a second scan within 30 seconds is "Attendance already recorded." and creates nothing', async () => {
      const res = await post('/api/attendance/scan', emp.E1.token, await emp.E1.phone.scanBody(http, emp.E1.token, { qrToken, ...BR, accuracy: 12 }));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('DUPLICATE_SCAN');
      expect(res.body.message).toBe('Attendance already recorded.');
      expect(await count(`SELECT count(*) n FROM attendance WHERE employee_id = $1`, [emp.E1.id])).toBe(1);
    });

    it('simultaneous scans still create only one record', async () => {
      await emp.E2.phone.register(http, emp.E2.token);
      const bodies = await Promise.all([1, 2, 3].map(() => emp.E2.phone.scanBody(http, emp.E2.token, { qrToken, ...BR, accuracy: 10 })));
      const results = await Promise.all(bodies.map((b) => post('/api/attendance/scan', emp.E2.token, b)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(await count(`SELECT count(*) n FROM attendance WHERE employee_id = $1`, [emp.E2.id])).toBe(1);
    });

    it('outside the radius is rejected with the spec message and logged, not recorded', async () => {
      const e = await addEmployee('E3');
      await e.phone.register(http, e.token);
      const res = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken, ...north(BR.latitude, BR.longitude, 250), accuracy: 10 }));
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('OUTSIDE_GEOFENCE');
      expect(res.body.message).toBe('Your location is outside the allowed attendance area.');
      expect(await count(`SELECT count(*) n FROM attendance WHERE employee_id = $1`, [e.id])).toBe(0);
      expect(await count(`SELECT count(*) n FROM attendance_attempts WHERE employee_id = $1 AND reason_code = 'OUTSIDE_GEOFENCE'`, [e.id])).toBe(1);
    });

    it('requires GPS and rejects weak fixes', async () => {
      const e = emp.E3;
      const noGps = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken }));
      expect(noGps.body.code).toBe('GPS_REQUIRED');
      const weak = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken, ...BR, accuracy: 900 }));
      expect(weak.body.code).toBe('GPS_INACCURATE');
    });

    it('rejects a tampered location (signature no longer matches)', async () => {
      const e = emp.E3;
      const body = await e.phone.scanBody(http, e.token, { qrToken, ...north(BR.latitude, BR.longitude, 900), accuracy: 10 });
      body.latitude = BR.latitude; // move the claimed position inside the fence after signing
      const res = await post('/api/attendance/scan', e.token, body);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('BAD_DEVICE_SIGNATURE');
    });

    it('rejects a replayed challenge', async () => {
      const e = await addEmployee('E4');
      await e.phone.register(http, e.token);
      const body = await e.phone.scanBody(http, e.token, { qrToken, ...BR, accuracy: 10 });
      expect((await post('/api/attendance/scan', e.token, body)).status).toBe(200);
      await pool.query(`UPDATE attendance SET scan_time = scan_time - interval '1 hour' WHERE employee_id = $1`, [e.id]);
      const again = await post('/api/attendance/scan', e.token, body);
      expect(again.body.code).toBe('BAD_CHALLENGE');
    });

    it('rejects invalid, foreign and disabled QR codes', async () => {
      const e = emp.E3;
      expect((await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken: 'https://evil.example/hello', ...BR, accuracy: 5 }))).body.code).toBe('INVALID_QR');
      expect((await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken: 'A'.repeat(43), ...BR, accuracy: 5 }))).body.code).toBe('INVALID_QR');
      const q2 = (await post('/api/qr', admin, { branchId: branch.id })).body;
      await post(`/api/qr/${q2.id}/disable`, admin);
      const res = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken: q2.token, ...BR, accuracy: 5 }));
      expect(res.body.code).toBe('QR_DISABLED');
    });

    it('regenerating a QR makes the printed one stop working', async () => {
      const q3 = (await post('/api/qr', admin, { branchId: branch.id })).body;
      const regen = (await post(`/api/qr/${q3.id}/regenerate`, admin)).body;
      expect(regen.token).not.toBe(q3.token);
      const e = emp.E3;
      const res = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken: q3.token, ...BR, accuracy: 5 }));
      expect(res.body.code).toBe('INVALID_QR');
    });

    it('a second check-in the same day is refused', async () => {
      const e = emp.E1;
      await pool.query(`UPDATE attendance SET scan_time = scan_time - interval '5 minutes' WHERE employee_id = $1`, [e.id]);
      const res = await post('/api/attendance/check-in', e.token, await e.phone.scanBody(http, e.token, { qrToken, ...BR, accuracy: 5 }));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ALREADY_CHECKED_IN');
    });

    it('an early check-out needs confirmation, then is recorded as early leave', async () => {
      const e = emp.E1;
      const first = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken, ...BR, accuracy: 5 }));
      expect(first.status).toBe(409);
      expect(first.body.code).toBe('CONFIRM_EARLY_CHECKOUT');
      const ok = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken, ...BR, accuracy: 5, confirmEarly: true }));
      expect(ok.status).toBe(200);
      expect(ok.body.type).toBe('check_out');
      expect(ok.body.status).toBe('early_leave');
      const today = (await get('/api/attendance/today', e.token)).body;
      expect(today.records.map((r: any) => r.type)).toEqual(['check_in', 'check_out']);
      expect(today.summary.flags).toContain('early_leave');
    });

    it('with GPS and device binding switched off, a plain scan works', async () => {
      await put('/api/settings/attendance-rules', admin, { requireGps: false, requireDeviceBinding: false });
      const e = await addEmployee('E5');
      const res = await post('/api/attendance/check-in', e.token, { qrToken });
      expect(res.status).toBe(200);
      await put('/api/settings/attendance-rules', admin, { requireGps: true, requireDeviceBinding: true });
    });

    it('home-branch restriction', async () => {
      const b2 = (await post('/api/branches', admin, { name: 'Siem Reap', code: 'SR', latitude: 13.3633, longitude: 103.8564 })).body;
      const q = (await post('/api/qr', admin, { branchId: b2.id })).body;
      await put('/api/settings/attendance-rules', admin, { restrictToHomeBranch: true });
      const e = emp.E3;
      const res = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken: q.token, latitude: 13.3633, longitude: 103.8564, accuracy: 5 }));
      expect(res.body.code).toBe('WRONG_BRANCH');
      await put('/api/settings/attendance-rules', admin, { restrictToHomeBranch: false });
    });

    it('a QR from another company is not accepted', async () => {
      const root = await login(http, { login: 'root@test.local', password: PASSWORD });
      await post('/api/companies', root.token, { name: 'Other', code: 'other', adminName: 'O', adminEmail: 'o@other.test', adminPassword: PASSWORD });
      const companyId = (await pool.query(`SELECT id FROM companies WHERE code = 'other'`)).rows[0].id;
      const ob = (await (http() as any).post('/api/branches').set(auth(root.token)).set('x-company-id', companyId).send({ name: 'HQ', code: 'HQ', ...BR })).body;
      const oq = (await (http() as any).post('/api/qr').set(auth(root.token)).set('x-company-id', companyId).send({ branchId: ob.id })).body;
      const e = emp.E3;
      const res = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken: oq.token, ...BR, accuracy: 5 }));
      expect(res.body.code).toBe('INVALID_QR');
      // and the other company's admin cannot see Acme's employees
      const o = await login(http, { login: 'o@other.test', password: PASSWORD });
      await put('/api/auth/password', o.token, { currentPassword: PASSWORD, newPassword: 'OtherPass123' });
      expect((await get(`/api/employees/${emp.E1.id}`, o.token)).status).toBe(404);
      expect((await get('/api/employees', o.token)).body.total).toBe(0);
    });
  });

  describe('overtime pay, split and approval', () => {
    /** Most recent past date (Phnom Penh) with the given ISO weekday, at least 2 days ago. */
    function lastWeekday(iso: number) {
      const d = new Date(Date.now() + 7 * 3600000);
      d.setUTCDate(d.getUTCDate() - 2);
      while (((d.getUTCDay() + 6) % 7) + 1 !== iso) d.setUTCDate(d.getUTCDate() - 1);
      return d.toISOString().slice(0, 10);
    }

    it('prices OT per hour on work days and per day on days off; approval controls what counts', async () => {
      const sched = (await post('/api/schedules', admin, { name: 'Office 8-5', startTime: '08:00', endTime: '17:00', lateAfterMinutes: 15, graceMinutes: 5, workDays: [1, 2, 3, 4, 5] })).body;
      const e = await addEmployee('OT1', { scheduleId: sched.id, monthlySalary: 416 });
      const policy = await put('/api/overtime/policy', admin, {
        currency: 'USD', hoursPerDay: 8, workDay: { mode: 'multiplier', value: 1.5 },
        dayOff: { mode: 'fixed_day', value: 15, minHours: 4 }, holiday: { mode: 'multiplier', value: 2 },
      });
      expect(policy.status).toBe(200);

      const wed = lastWeekday(3);
      const sun = lastWeekday(7);
      const key = (await post('/api/integrations/keys', admin, { name: 'OT test' })).body.key;
      const punches = [
        { employeeCode: 'OT1', time: `${wed}T08:00:00+07:00`, type: 'check_in', externalId: 'ot1-1' },
        { employeeCode: 'OT1', time: `${wed}T18:30:00+07:00`, type: 'check_out', externalId: 'ot1-2' },
        { employeeCode: 'OT1', time: `${sun}T09:00:00+07:00`, type: 'check_in', externalId: 'ot1-3' },
        { employeeCode: 'OT1', time: `${sun}T14:00:00+07:00`, type: 'check_out', externalId: 'ot1-4' },
      ];
      expect((await (http() as any).post('/api/integrations/punches').set('x-api-key', key).send({ punches })).body.created).toBe(4);

      const from = sun < wed ? sun : wed;
      const to = sun < wed ? wed : sun;
      const payRow = async () => { const b = (await get(`/api/reports/overtime-pay?from=${from}&to=${to}&employeeId=${e.id}`, admin)).body; return b.rows[0]; };
      // $416 / 208 h = $2/h. Wednesday 1.5 h x 1.5 x $2 = $4.50; Sunday 5 h >= 4 h -> $15 for the day.
      expect(await payRow()).toMatchObject({ hourlyRate: 2, otWorkDay: 1.5, otDayOff: 5, otDays: 2, paidDays: 1, weighted: 2.25, amount: 19.5 });

      // Hours per month follow Payroll's days per month: 13 days x 8 h = 104 h -> $4/h; 6.5 h a day -> 84.5 h.
      expect((await put('/api/payroll/settings', admin, { fixedDays: 13 })).status).toBe(200);
      expect((await get('/api/overtime/policy', admin)).body).toMatchObject({ daysBasis: 'fixed', daysPerMonth: 13, hoursPerDay: 8, monthlyHours: 104 });
      expect(await payRow()).toMatchObject({ hourlyRate: 4 });
      expect((await put('/api/overtime/policy', admin, { hoursPerDay: 6.5 })).body).toMatchObject({ monthlyHours: 84.5 });
      // "Work days in the month": the employee's scheduled days (Mon-Fri) in the month x hours per day.
      await put('/api/payroll/settings', admin, { daysBasis: 'schedule' });
      const y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
      let weekdays = 0;
      for (let d = 1; d <= new Date(Date.UTC(y, m, 0)).getUTCDate(); d++) if (![0, 6].includes(new Date(Date.UTC(y, m - 1, d)).getUTCDay())) weekdays++;
      expect((await payRow()).hourlyRate).toBeCloseTo(416 / (weekdays * 6.5), 2);
      await put('/api/payroll/settings', admin, { daysBasis: 'fixed', fixedDays: 26 });
      await put('/api/overtime/policy', admin, { hoursPerDay: 8 });
      expect(await payRow()).toMatchObject({ hourlyRate: 2 });

      // monthly summary shows the split
      const monthly = (await get(`/api/reports/monthly?from=${from}&to=${to}&employeeId=${e.id}`, admin)).body;
      expect(monthly.columns.map((c: any) => c.key)).toEqual(expect.arrayContaining(['otWorkDay', 'otDayOff', 'otHoliday', 'otDays']));
      expect(monthly.rows[0]).toMatchObject({ otWorkDay: 1.5, otDayOff: 5, otDays: 2 });

      // approval on: nothing counts until approved
      await put('/api/overtime/policy', admin, { requiresApproval: true });
      expect(await payRow()).toMatchObject({ amount: 0, pending: 6.5 });
      await post('/api/overtime/reason', e.token, { workDate: wed, reason: 'Stock count' });
      const pending = (await get(`/api/overtime?from=${from}&to=${to}&status=pending&employeeId=${e.id}`, admin)).body.rows;
      expect(pending).toHaveLength(2);
      expect(pending.find((r: any) => r.workDate === wed).reason).toBe('Stock count');

      // approve 60 of 90 minutes on Wednesday, reject Sunday
      const rev = await post('/api/overtime/review', admin, { items: [
        { employeeId: e.id, workDate: wed, decision: 'approve', minutes: 60 },
        { employeeId: e.id, workDate: sun, decision: 'reject', note: 'Not requested' },
      ] });
      expect(rev.body.reviewed).toBe(2);
      expect(await payRow()).toMatchObject({ otWorkDay: 1, otDayOff: 0, amount: 3 });
      const mine = (await get(`/api/overtime/mine?from=${from}&to=${to}`, e.token)).body;
      expect(mine.days.map((d: any) => d.status).sort()).toEqual(['approved', 'rejected']);
      expect(await count(`SELECT count(*) n FROM audit_logs WHERE module = 'overtime' AND action IN ('approve', 'reject')`)).toBe(2);

      await put('/api/overtime/policy', admin, { requiresApproval: false });
    });
  });

  describe('payroll', () => {
    it('works out pay, tax and NSSF; locks the month on approval; only a company admin unlocks', async () => {
      const now = new Date(Date.now() + 7 * 3600000);
      const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
      const month = prev.toISOString().slice(0, 7);
      const days = Array.from({ length: prev.getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
      const weekdays = days.filter((d) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w >= 1 && w <= 5; });

      const sched = (await post('/api/schedules', admin, { name: 'Payroll 8-5', startTime: '08:00', endTime: '17:00', lateAfterMinutes: 15, graceMinutes: 5, workDays: [1, 2, 3, 4, 5] })).body;
      const e = await addEmployee('PAY1', {
        scheduleId: sched.id, monthlySalary: 520, hiredOn: '2020-01-01', dependents: 1, bankName: 'ABA Bank', bankAccount: '000 123 456', bankAccountName: 'PAY ONE',
      });
      // works every weekday of the month except the first one (absent = 1 unpaid day)
      const key = (await post('/api/integrations/keys', admin, { name: 'Payroll test' })).body.key;
      const punches = weekdays.slice(1).flatMap((d, i) => [
        { employeeCode: 'PAY1', time: `${d}T07:55:00+07:00`, type: 'check_in', externalId: `pay-${i}-in` },
        { employeeCode: 'PAY1', time: `${d}T17:05:00+07:00`, type: 'check_out', externalId: `pay-${i}-out` },
      ]);
      expect((await (http() as any).post('/api/integrations/punches').set('x-api-key', key).send({ punches })).body.created).toBe(punches.length);

      const settings = (await get('/api/payroll/settings', admin)).body;
      expect(settings).toMatchObject({ currency: 'USD', fixedDays: 26, tax: true, nssf: true, exchangeRate: 4100, dependentAllowance: 150000 });
      expect(settings.taxBrackets).toHaveLength(5);

      expect((await post(`/api/payroll/employees/${e.id}/allowances`, admin, { name: 'Transport', amount: 20 })).status).toBe(201);
      expect((await post(`/api/payroll/employees/${e.id}/allowances`, admin, { name: 'Meal', amount: 10, tax: 'exempt' })).status).toBe(201);

      // Late rule: 3 late days cut 1 day of salary, 6 cut 2. Checked on 4 late days, then switched off again.
      const late = weekdays.slice(1, 5).map((d, i) => ({ employeeCode: 'LATE1', time: `${d}T08:30:00+07:00`, type: 'check_in', externalId: `late-${i}` }));
      const le = await addEmployee('LATE1', { scheduleId: sched.id, monthlySalary: 520, hiredOn: '2020-01-01' });
      const inTime = weekdays.filter((d) => !late.some((x) => x.time.startsWith(d))).map((d, i) => ({ employeeCode: 'LATE1', time: `${d}T08:15:00+07:00`, type: 'check_in', externalId: `late-ok-${i}` }));
      await (http() as any).post('/api/integrations/punches').set('x-api-key', key).send({ punches: [...late, ...inTime] });
      expect((await put('/api/payroll/settings', admin, { lateMode: 'per_days', lateSteps: [{ late: 3, cut: 2 }, { late: 6, cut: 2 }] })).body.code).toBe('BAD_LATE_STEPS');
      expect((await put('/api/payroll/settings', admin, { lateMode: 'per_days', lateSteps: [] })).body.code).toBe('BAD_LATE_STEPS');
      expect((await put('/api/payroll/settings', admin, { lateSteps: [{ late: 0, cut: 1 }] })).status).toBe(400);
      const saved = (await put('/api/payroll/settings', admin, { lateDeduction: true, lateMode: 'per_days', includeEarlyLeave: false, lateSteps: [{ late: 6, cut: 2 }, { late: 3, cut: 1 }], lateRepeat: 0 })).body;
      expect(saved).toMatchObject({ lateMode: 'per_days', lateSteps: [{ late: 3, cut: 1 }, { late: 6, cut: 2 }], lateRepeat: 0 });
      const lateLine = (await post(`/api/payroll/runs/${month}/calculate`, admin, { exchangeRate: 4100 })).body.lines.find((l: any) => l.employeeId === le.id);
      expect(lateLine).toMatchObject({ lateChargeable: 4, lateDaysCut: 1, lateDeduction: 20, basePay: 520, gross: 500 });
      await put('/api/payroll/settings', admin, { lateDeduction: false, lateMode: 'per_minute', includeEarlyLeave: true, lateRepeat: 3 });

      const calc = await post(`/api/payroll/runs/${month}/calculate`, admin, { exchangeRate: 4100 });
      expect(calc.status).toBe(200);
      expect(calc.body.run.status).toBe('draft');
      const lineOf = async () => (await get(`/api/payroll/runs/${month}`, admin)).body.lines.find((l: any) => l.employeeId === e.id);
      let line = calc.body.lines.find((l: any) => l.employeeId === e.id);
      // $520 / 26 days = $20 a day; 1 absent day. Gross 500 + 20 + 10 = 530, taxable 520 (meal is tax-free).
      expect(line).toMatchObject({ salary: 520, dailyRate: 20, unpaidDays: 1, basePay: 500, gross: 530, taxableGross: 520 });
      expect(line.days).toMatchObject({ absent: 1, worked: weekdays.length - 1 });
      expect(line.nssf).toMatchObject({ wageKhr: 1200000, employeeKhr: 24000, employee: 5.85 });
      // 2,132,000 - 24,000 pension - 150,000 dependant = 1,958,000 -> 5% over 1.5M = 22,900 riel
      expect(line.tax).toMatchObject({ baseKhr: 1958000, taxKhr: 22900, tax: 5.59 });
      expect(line.net).toBe(518.56);

      // one-off deduction and an advance refresh the draft line straight away
      const item = await post('/api/payroll/items', admin, { employeeId: e.id, month, kind: 'deduction', name: 'Uniform', amount: 5 });
      expect(item.status).toBe(201);
      const adv = await post('/api/payroll/advances', admin, { employeeId: e.id, amount: 120, installment: 50, startMonth: month, issuedOn: `${month}-02` });
      expect(adv.status).toBe(201);
      line = await lineOf();
      expect(line).toMatchObject({ deductionsTotal: 5, advancesTotal: 50, totalDeductions: 66.44, net: 463.56 });
      expect(line.advances[0]).toMatchObject({ amount: 50, balance: 70 });
      expect(line.bank).toMatchObject({ name: 'ABA Bank', account: '000 123 456' });

      // drafts are not visible to the employee
      expect((await get('/api/payroll/mine', e.token)).body).toEqual([]);
      expect((await get(`/api/payroll/mine/${month}`, e.token)).status).toBe(404);
      expect((await get('/api/payroll/runs', e.token)).status).toBe(403);

      // HR prepares payroll but cannot approve or unlock
      const hrUser = (await post('/api/employees', admin, { employeeCode: 'PAYHR', name: 'Pay HR', email: 'payhr@acme.test', role: 'hr' })).body.login;
      const hr1 = await login(http, { login: 'payhr@acme.test', password: hrUser.temporaryPassword });
      await put('/api/auth/password', hr1.token, { currentPassword: hrUser.temporaryPassword, newPassword: 'HrPass1234' });
      const hr = (await login(http, { login: 'payhr@acme.test', password: 'HrPass1234' })).token;
      expect((await post(`/api/payroll/runs/${month}/calculate`, hr)).status).toBe(200);
      expect((await post(`/api/payroll/runs/${month}/approve`, hr)).status).toBe(403);
      expect((await put('/api/payroll/settings', hr, { tax: false })).status).toBe(403);

      const approved = await post(`/api/payroll/runs/${month}/approve`, admin);
      expect(approved.status).toBe(200);
      expect(approved.body.run.status).toBe('approved');
      expect(approved.body.run.approvedBy).toBe('Ann Admin');
      expect((await get(`/api/payroll/advances?employeeId=${e.id}`, admin)).body[0]).toMatchObject({ repaid: 50, balance: 70, status: 'active' });

      // locked: no recalculation, no new items, no attendance changes in that month
      expect((await post(`/api/payroll/runs/${month}/calculate`, admin)).body.code).toBe('PAYROLL_LOCKED');
      expect((await post('/api/payroll/items', admin, { employeeId: e.id, month, kind: 'earning', name: 'Bonus', amount: 9 })).body.code).toBe('PAYROLL_LOCKED');
      expect((await post('/api/overtime/review', admin, { items: [{ employeeId: e.id, workDate: weekdays[3], decision: 'approve' }] })).body.code).toBe('PAYROLL_LOCKED');

      // the employee sees the payslip now
      const mine = (await get('/api/payroll/mine', e.token)).body;
      expect(mine).toEqual([expect.objectContaining({ month, status: 'approved', net: 463.56 })]);
      const pdf = await get(`/api/payroll/mine/${month}/pdf`, e.token).buffer(true).parse((res: any, cb: any) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');

      // exports
      const bank = await get(`/api/payroll/runs/${month}/export?kind=bank&format=csv`, admin);
      expect(bank.status).toBe(200);
      expect(bank.text).toContain('000 123 456');
      expect(bank.text).toContain('463.56');
      const summary = await get(`/api/payroll/runs/${month}/export?kind=summary&format=xlsx`, admin).buffer(true);
      expect(summary.headers['content-type']).toContain('spreadsheetml');
      expect((await get(`/api/payroll/runs/${month}/export?kind=payslips&employeeId=${e.id}`, admin).buffer(true)).headers['content-type']).toBe('application/pdf');

      expect((await post(`/api/payroll/runs/${month}/paid`, admin)).body.run.status).toBe('paid');
      expect((await post(`/api/payroll/runs/${month}/unlock`, hr, { reason: 'Fix bonus' })).status).toBe(403);
      expect((await post(`/api/payroll/runs/${month}/unlock`, admin, {})).status).toBe(400);
      const unlocked = await post(`/api/payroll/runs/${month}/unlock`, admin, { reason: 'Add missing bonus' });
      expect(unlocked.body.run.status).toBe('draft');
      expect((await get(`/api/payroll/advances?employeeId=${e.id}`, admin)).body[0]).toMatchObject({ repaid: 0, balance: 120 });
      expect((await post('/api/payroll/items', admin, { employeeId: e.id, month, kind: 'earning', name: 'Bonus', amount: 9 })).status).toBe(201);
      expect((await lineOf()).gross).toBe(539);
      expect(await count(`SELECT count(*) n FROM audit_logs WHERE module = 'payroll' AND action IN ('approve', 'paid', 'unlock')`)).toBe(3);
      expect((await (http() as any).delete(`/api/payroll/runs/${month}`).set(auth(admin))).status).toBe(200);
    });
  });

  describe('sign-up, free trial, plans and payment', () => {
    const ppToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const shift = (d: string, days: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + days); return x.toISOString().slice(0, 10); };
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

    it('website sign-up starts a trial; staff limit, bank transfer, approval, read-only after grace, PayWay', async () => {
      const root = (await login(http, { login: 'root@test.local', password: PASSWORD })).token;
      const plans = (await (http() as any).get('/api/public/plans')).body;
      expect(plans.tiers).toHaveLength(11);
      expect(plans.tiers[0]).toMatchObject({ minStaff: 1, maxStaff: 5 });
      expect(plans.tiers[10]).toMatchObject({ minStaff: 2001, maxStaff: 3000 });
      expect(plans.payment).toEqual({ payway: false, banks: [] });

      // super admin: 2-month trial, prices, bank account
      expect((await put('/api/platform/settings', admin, { trialMonths: 2 })).status).toBe(403);
      const st = await put('/api/platform/settings', root, { trialMonths: 2, yearlyFreeMonths: 2, abaAccountName: 'MYSOFT KH', abaAccountNumber: '000 111 222', salesPhone: '012 000 111' });
      expect(st.status).toBe(200);
      const tiers = (await get('/api/platform/tiers', root)).body;
      tiers[0].monthlyPrice = 10;
      tiers[1].monthlyPrice = 15;
      expect((await put('/api/platform/tiers', root, { tiers: tiers.map(({ id, minStaff, maxStaff, monthlyPrice }: any) => ({ id, minStaff, maxStaff, monthlyPrice })) })).status).toBe(200);
      const t5 = tiers[0].id;
      const t10 = tiers[1].id;

      const signup = (body: object) => (http() as any).post('/api/public/signup').send({
        companyName: 'Lucky Shop', fullName: 'Lucky Owner', email: 'owner@lucky.test', phone: '015 222 333', password: 'Lucky1234', tierId: t5, acceptTerms: true, ...body,
      });
      expect((await signup({ website: 'http://spam' })).body.code).toBe('REJECTED');
      expect((await signup({ acceptTerms: false })).status).toBe(400);
      const s = await signup({});
      expect(s.status).toBe(201);
      expect(s.body.companyCode).toBe('luckyshop');
      expect(s.headers['set-cookie'].join(';')).toContain('qra_rt=');
      const today = ppToday();
      const [y, m, d] = today.split('-').map(Number);
      const twoMonths = new Date(Date.UTC(y, m - 1 + 2, 1));
      twoMonths.setUTCDate(Math.min(d, new Date(Date.UTC(twoMonths.getUTCFullYear(), twoMonths.getUTCMonth() + 1, 0)).getUTCDate()));
      expect(s.body.trialEndsAt).toBe(shift(twoMonths.toISOString().slice(0, 10), -1));
      expect(s.body.user.company.billing).toMatchObject({ state: 'trial', readOnly: false });
      expect((await signup({})).body.code).toBe('EMAIL_TAKEN');
      const owner = s.body.accessToken;
      // the owner can sign in again with email or phone
      expect((await login(http, { login: '015222333', password: 'Lucky1234' })).token).toBeTruthy();

      // plan 1-5 staff: the 6th active employee is refused
      for (let i = 1; i <= 5; i++) expect((await post('/api/employees', owner, { employeeCode: `L${i}`, name: `Lucky ${i}`, password: PASSWORD })).status).toBe(201);
      const sixth = await post('/api/employees', owner, { employeeCode: 'L6', name: 'Lucky 6', password: PASSWORD });
      expect(sixth.body.code).toBe('STAFF_LIMIT');
      // during the trial the plan can be changed freely
      const bill = (await post('/api/billing/plan', owner, { tierId: t10 })).body;
      expect(bill.tier.maxStaff).toBe(10);
      expect((await post('/api/employees', owner, { employeeCode: 'L6', name: 'Lucky 6', password: PASSWORD })).status).toBe(201);
      expect((await post('/api/billing/plan', owner, { tierId: t5 })).body.code).toBe('PLAN_TOO_SMALL');

      // invoice: monthly 15, starting the day after the trial
      const inv = await post('/api/billing/invoices', owner, { tierId: t10, cycle: 'monthly' });
      expect(inv.status).toBe(201);
      expect(inv.body).toMatchObject({ amount: 15, months: 1, status: 'unpaid', periodStart: shift(s.body.trialEndsAt, 1) });
      const yearly = (await post('/api/billing/invoices', owner, { tierId: t10, cycle: 'yearly' })).body;
      expect(yearly).toMatchObject({ amount: 150, months: 12 });
      expect((await post(`/api/billing/invoices/${yearly.id}/payway`, owner, { policyVersion: '1.0' })).body.code).toBe('PAYWAY_OFF');

      // every payment needs the current Cancellation & Refund Policy accepted
      const overview0 = (await get('/api/billing', owner)).body;
      expect(overview0.refundPolicyVersion).toBe('1.0');
      const noPolicy = await (http() as any).post(`/api/billing/invoices/${yearly.id}/transfer`).set(auth(owner)).field('bank', 'aba').attach('file', PNG, 'receipt.png');
      expect(noPolicy.body).toMatchObject({ code: 'POLICY_NOT_ACCEPTED', details: { version: '1.0' } });
      const oldPolicy = await (http() as any).post(`/api/billing/invoices/${yearly.id}/transfer`).set(auth(owner)).field('bank', 'aba').field('policyVersion', '0.9').attach('file', PNG, 'receipt.png');
      expect(oldPolicy.body.code).toBe('POLICY_NOT_ACCEPTED');

      // bank transfer with a receipt; the super admin approves
      const overview = (await get('/api/billing', owner)).body;
      expect(overview.invoices.filter((i: any) => i.status === 'unpaid')).toHaveLength(1);
      expect(overview.payment.banks[0]).toMatchObject({ bank: 'aba', accountNumber: '000 111 222' });
      expect((await (http() as any).post(`/api/billing/invoices/${yearly.id}/transfer`).set(auth(owner)).field('bank', 'aba').field('policyVersion', '1.0').attach('file', Buffer.from('not an image'), 'x.png')).body.code).toBe('BAD_FILE_TYPE');
      const tr = await (http() as any).post(`/api/billing/invoices/${yearly.id}/transfer`).set(auth(owner)).field('bank', 'aba').field('note', 'Paid from ABA app').field('policyVersion', '1.0').attach('file', PNG, 'receipt.png');
      expect(tr.status).toBe(200);
      const accepted = (await get('/api/platform/invoices?status=submitted', root)).body.find((i: any) => i.id === yearly.id);
      expect(accepted).toMatchObject({ policyVersion: '1.0', policyAcceptedBy: expect.any(String) });
      expect(accepted.policyAcceptedAt).toBeTruthy();
      const rc = await get(`/api/billing/invoices/${yearly.id}/receipt`, root);
      expect(rc.headers['content-type']).toBe('image/png');
      expect((await get(`/api/billing/invoices/${yearly.id}/receipt`, admin)).status).toBe(404);
      const toCheck = (await get('/api/platform/invoices?status=submitted', root)).body;
      expect(toCheck.map((i: any) => i.id)).toContain(yearly.id);
      expect((await post(`/api/platform/invoices/${yearly.id}/approve`, root, { note: 'Checked ABA statement' })).status).toBe(200);
      const after = (await get('/api/billing', owner)).body;
      expect(after.status.state).toBe('active');
      expect(after.paidUntil).toBe(shift(twoMonths.toISOString().slice(0, 10).replace(/^(\d{4})/, (y0) => String(Number(y0) + 1)), -1));
      expect(after.invoices.find((i: any) => i.id === yearly.id)).toMatchObject({ status: 'paid', method: 'bank_transfer' });

      // trial and paid period over: 7 grace days, then read-only (view, export and pay still work)
      const subs = (await get('/api/platform/subscriptions', root)).body;
      const lucky = subs.find((c: any) => c.code === 'luckyshop');
      expect(lucky).toMatchObject({ source: 'website', staffCount: 6, exempt: false });
      expect(subs.find((c: any) => c.code === 'acme').billing.state).toBe('exempt');
      await put(`/api/platform/companies/${lucky.id}/billing`, root, { trialEndsAt: shift(today, -40), paidUntil: shift(today, -3) });
      expect((await get('/api/billing', owner)).body.status.state).toBe('grace');
      expect((await post('/api/branches', owner, { name: 'Shop', code: 'S1', latitude: 11.5, longitude: 104.9 })).status).toBe(201);
      await put(`/api/platform/companies/${lucky.id}/billing`, root, { paidUntil: shift(today, -8) });
      const blocked = await post('/api/branches', owner, { name: 'Shop 2', code: 'S2', latitude: 11.5, longitude: 104.9 });
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('SUBSCRIPTION_EXPIRED');
      expect((await get('/api/employees', owner)).status).toBe(200);
      expect((await get('/api/auth/me', owner)).body.company.billing).toMatchObject({ state: 'expired', readOnly: true });
      const renew = await post('/api/billing/invoices', owner, { tierId: t10, cycle: 'monthly' });
      expect(renew.status).toBe(201);
      expect(renew.body.periodStart).toBe(today);

      // ABA PayWay: signed checkout form, then the pushback is confirmed with PayWay before the plan is extended
      await put('/api/platform/settings', root, { paywayEnabled: true, paywaySandbox: true, paywayMerchantId: 'mysoft', paywayApiKey: 'secret-key-123' });
      const set = (await get('/api/platform/settings', root)).body;
      expect(set).toMatchObject({ paywayReady: true, paywayApiKeySet: true });
      expect(JSON.stringify(set)).not.toContain('secret-key-123');
      expect((await post(`/api/billing/invoices/${renew.body.id}/payway`, owner)).body.code).toBe('POLICY_NOT_ACCEPTED');
      const form = (await post(`/api/billing/invoices/${renew.body.id}/payway`, owner, { policyVersion: '1.0' })).body;
      expect(form.action).toBe('https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase');
      expect(form.fields).toMatchObject({ merchant_id: 'mysoft', amount: '15.00', currency: 'USD', type: 'purchase' });
      const order = ['req_time', 'merchant_id', 'tran_id', 'amount', 'items', 'shipping', 'firstname', 'lastname', 'email', 'phone', 'type', 'payment_option', 'return_url', 'cancel_url', 'continue_success_url', 'return_deeplink', 'currency', 'custom_fields', 'return_params', 'payout', 'lifetime', 'additional_params', 'google_pay_token', 'skip_success_page'];
      const crypto = await import('crypto');
      expect(form.fields.hash).toBe(crypto.createHmac('sha512', 'secret-key-123').update(order.map((k) => form.fields[k] ?? '').join('')).digest('base64'));
      expect(Buffer.from(form.fields.return_url, 'base64').toString()).toMatch(/\/api\/public\/payway\/callback$/);

      const { BillingService } = await import('../src/modules/billing/billing.service');
      const billing = app.get(BillingService);
      let paywayAnswer: any = { data: { payment_status_code: 0, payment_status: 'APPROVED', payment_amount: 10, payment_currency: 'USD', status: { code: '00', message: 'Success!' } } };
      const calls: any[] = [];
      billing.paywayFetch = (async (url: string, init: any) => { calls.push({ url, body: JSON.parse(init.body) }); return { json: async () => paywayAnswer } as any; }) as any;
      // too little money: not paid
      expect((await (http() as any).post('/api/public/payway/callback').send({ tran_id: form.fields.tran_id, status: 0 })).body.ok).toBe(false);
      expect(calls[0].url).toBe('https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/check-transaction-2');
      expect(calls[0].body.hash).toBe(crypto.createHmac('sha512', 'secret-key-123').update(calls[0].body.req_time + 'mysoft' + form.fields.tran_id).digest('base64'));
      paywayAnswer = { data: { ...paywayAnswer.data, payment_amount: 15 } };
      expect((await (http() as any).post('/api/public/payway/callback').send({ tran_id: form.fields.tran_id })).body.ok).toBe(true);
      const paid = (await get('/api/billing', owner)).body;
      expect(paid.status.state).toBe('active');
      expect(paid.invoices.find((i: any) => i.id === renew.body.id)).toMatchObject({ status: 'paid', method: 'payway', policyVersion: '1.0' });
      // writes work again; the 6-10 staff plan allows 1 branch
      const second = await post('/api/branches', owner, { name: 'Shop 2', code: 'S2', latitude: 11.5, longitude: 104.9 });
      expect(second.body).toMatchObject({ code: 'BRANCH_LIMIT', details: { limit: 1, used: 1 } });
      expect((await get('/api/branches/allowance', owner)).body).toEqual({ used: 1, limit: 1, source: 'plan' });
      expect((await get('/api/billing', owner)).body).toMatchObject({ branchCount: 1, branchLimit: 1, tier: { maxBranches: 1 } });
      expect((await (http() as any).get('/api/public/plans')).body.tiers.map((t: any) => t.maxBranches)).toEqual([1, 1, 2, 2, 10, 10, null, null, null, null, null]);
      // the super admin allows this company 3 branches, then unlimited, then back to the plan
      const luckyId = lucky.id;
      expect((await put(`/api/platform/companies/${luckyId}/billing`, root, { branchLimitCustom: true, branchLimit: 3 })).body).toMatchObject({ branchLimit: 3, branchLimitCustom: true });
      const s2 = await post('/api/branches', owner, { name: 'Shop 2', code: 'S2', latitude: 11.5, longitude: 104.9 });
      expect(s2.status).toBe(201);
      expect((await post('/api/branches', owner, { name: 'Shop 3', code: 'S3', latitude: 11.5, longitude: 104.9 })).status).toBe(201);
      expect((await post('/api/branches', owner, { name: 'Shop 4', code: 'S4', latitude: 11.5, longitude: 104.9 })).body.code).toBe('BRANCH_LIMIT');
      expect((await put(`/api/platform/companies/${luckyId}/billing`, root, { branchLimitCustom: true, branchLimit: null })).body.branchLimit).toBeNull();
      expect((await post('/api/branches', owner, { name: 'Shop 4', code: 'S4', latitude: 11.5, longitude: 104.9, status: 'inactive' })).status).toBe(201);
      await put(`/api/platform/companies/${luckyId}/billing`, root, { branchLimitCustom: false });
      // back on the plan with 3 active branches: re-activating a 4th is refused
      const s4 = (await get('/api/branches', owner)).body.find((b: any) => b.code === 'S4');
      expect((await put(`/api/branches/${s4.id}`, owner, { status: 'active' })).body.code).toBe('BRANCH_LIMIT');

      // a smaller plan must still fit the active branches
      expect((await post('/api/billing/invoices', owner, { tierId: tiers[2].id, cycle: 'monthly' })).body.code).toBe('PLAN_TOO_FEW_BRANCHES');
      for (const b of (await get('/api/branches', owner)).body.filter((x: any) => x.code === 'S2' || x.code === 'S3')) await put(`/api/branches/${b.id}`, owner, { status: 'inactive' });

      // upgrade during a paid period: difference for the months left
      const up = (await post('/api/billing/invoices', owner, { tierId: tiers[2].id, cycle: 'monthly' })).body;
      expect(up).toMatchObject({ kind: 'upgrade', months: 1, amount: tiers[2].monthlyPrice - 15 });
      expect((await post('/api/billing/plan', owner, { tierId: tiers[2].id })).body.code).toBe('PLAN_PAID');
      expect(await count(`SELECT count(*) n FROM audit_logs WHERE module = 'invoices' AND action = 'paid'`)).toBe(2);
    });
  });

  describe('Telegram Mini App', () => {
    it('links once, then signs in with Telegram; bot /start links from the browser; staff get messages and reminders', async () => {
      const { signInitData } = await import('../src/common/telegram-init-data');
      const { TelegramService } = await import('../src/modules/core/telegram.service');
      const { TelegramAppService } = await import('../src/modules/telegram/telegram.module');
      const tg = app.get(TelegramService);
      const TOKEN = '7000001:TEST-bot-token';
      const initData = (userId: number, lang = 'km', token = TOKEN) => {
        const fields = { query_id: 'AAE', user: JSON.stringify({ id: userId, first_name: 'Test', username: `u${userId}`, language_code: lang }), auth_date: String(Math.floor(Date.now() / 1000)) };
        return new URLSearchParams({ ...fields, hash: signInitData(fields, token) }).toString();
      };
      const root = (await login(http, { login: 'root@test.local', password: PASSWORD })).token;
      expect((await post('/api/auth/telegram', '', { initData: initData(777) })).body.code).toBe('TELEGRAM_NOT_SET');
      expect((await put('/api/platform/settings', root, { telegramBotToken: TOKEN })).status).toBe(200);
      // the bot set-up needs the real https address
      expect((await post('/api/platform/telegram/setup', root)).body.code).toBe('NEEDS_HTTPS');
      await pool.query(`UPDATE platform_settings SET telegram_bot_username = 'mysoft_test_bot', telegram_webhook_secret = 'hook-secret-1234'`);

      // not linked yet -> sign in with the password once, then link
      const tgLogin = () => (http() as any).post('/api/auth/telegram').send({ initData: initData(777) });
      expect((await tgLogin()).body.code).toBe('TELEGRAM_NOT_LINKED');
      expect((await (http() as any).post('/api/auth/telegram').send({ initData: initData(777, 'km', '1:other-bot') })).body.code).toBe('TELEGRAM_INVALID');
      const e1 = emp.E1;
      tg.sent.length = 0;
      const linked = await post('/api/auth/telegram/link', e1.token, { initData: initData(777) });
      expect(linked.body).toMatchObject({ linked: true, username: 'u777', notify: true, botUsername: 'mysoft_test_bot' });
      await new Promise((r) => setTimeout(r, 50));
      expect(tg.sent.find((m) => m.body.chat_id === 777)?.body.text).toContain('Telegram បានភ្ជាប់');
      const s = await tgLogin();
      expect(s.status).toBe(200);
      expect(s.body.user.employee.code).toBe('E1');
      expect((await get('/api/attendance/today', s.body.accessToken)).status).toBe(200);

      // messages: leave decision in the staff member's Telegram language, with a button that opens the app
      tg.sent.length = 0;
      const day = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
      const lv = await post('/api/leave', e1.token, { leaveType: 'annual', startDate: day, endDate: day, reason: 'Family' });
      expect(lv.status).toBe(201);
      expect((await post(`/api/leave/${lv.body.id}/approve`, admin, { note: 'Enjoy' })).status).toBe(200);
      await new Promise((r) => setTimeout(r, 100));
      const msg = tg.sent.find((m) => m.body.chat_id === 777);
      expect(msg?.body.text.split('\n')[0]).toBe('✅ ច្បាប់របស់អ្នកត្រូវបានអនុម័ត');
      expect(msg?.body.text).toContain('📋 ប្រភេទ៖ ច្បាប់ប្រចាំឆ្នាំ');
      expect(msg?.body.text).toMatch(/⏱️ រយៈពេល៖ 1 ថ្ងៃ/);
      expect(msg?.body.text).toContain('💬 កំណត់សម្គាល់៖ Enjoy');
      expect(msg?.body.reply_markup.inline_keyboard[0][0].web_app.url).toMatch(/\/app\/leave$/);

      // notifications off -> nothing more is sent
      await put('/api/auth/telegram/notify', e1.token, { notify: false });
      tg.sent.length = 0;
      const lv2 = (await post('/api/leave', e1.token, { leaveType: 'sick', startDate: shiftDays(day, 2), endDate: shiftDays(day, 2), reason: 'Flu' })).body;
      await post(`/api/leave/${lv2.id}/reject`, admin, { note: 'No' });
      await new Promise((r) => setTimeout(r, 100));
      expect(tg.sent.filter((m) => m.body.chat_id === 777)).toHaveLength(0);
      await put('/api/auth/telegram/notify', e1.token, { notify: true });

      // from the browser app: a one-time t.me link; pressing Start in the bot connects the account
      const link = (await post('/api/auth/telegram/connect-link', emp.E2.token)).body.url as string;
      expect(link).toMatch(/^https:\/\/t\.me\/mysoft_test_bot\?start=[A-Za-z0-9_-]+$/);
      const code = link.split('start=')[1];
      const hook = (secret: string, text: string, from = 888) => (http() as any).post('/api/public/telegram/webhook').set('x-telegram-bot-api-secret-token', secret)
        .send({ update_id: 1, message: { message_id: 1, from: { id: from, language_code: 'en', username: 'dara' }, chat: { id: from, type: 'private' }, text } });
      expect((await hook('wrong', `/start ${code}`)).status).toBe(401);
      tg.sent.length = 0;
      expect((await hook('hook-secret-1234', `/start ${code}`)).status).toBe(200);
      expect((await get('/api/auth/telegram/status', emp.E2.token)).body).toMatchObject({ linked: true, username: 'dara' });
      await new Promise((r) => setTimeout(r, 50));
      expect(tg.sent.find((m) => m.body.chat_id === 888)?.body.text).toContain('Telegram is now connected');
      await hook('hook-secret-1234', `/start ${code}`, 889); // used once only
      expect(tg.sent.find((m) => m.body.chat_id === 889)?.body.text).toContain('expired');
      await hook('hook-secret-1234', '/start', 890);
      expect(tg.sent.find((m) => m.body.chat_id === 890)?.body.reply_markup.inline_keyboard[0][0].web_app.url).toMatch(/\/app$/);

      // forgot to check out: one reminder an hour after the end of work
      const sched = (await post('/api/schedules', admin, { name: 'Shop 8-5', startTime: '08:00', endTime: '17:00', lateAfterMinutes: 15, graceMinutes: 5, workDays: [1, 2, 3, 4, 5, 6, 7] })).body;
      const r1 = await addEmployee('TG1', { scheduleId: sched.id });
      await pool.query('UPDATE users SET telegram_user_id = 999 WHERE employee_id = $1', [r1.id]);
      const key = (await post('/api/integrations/keys', admin, { name: 'TG test' })).body.key;
      const inAt = new Date(Date.now() - 60_000).toISOString();
      expect((await (http() as any).post('/api/integrations/punches').set('x-api-key', key).send({ punches: [{ employeeCode: 'TG1', time: inAt, type: 'check_in', externalId: 'tg1-in' }] })).body.created).toBe(1);
      const pp = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
      const reminders = app.get(TelegramAppService);
      tg.sent.length = 0;
      expect(await reminders.sendCheckoutReminders(new Date(`${pp}T17:30:00+07:00`))).toEqual({ sent: 0 });
      expect(await reminders.sendCheckoutReminders(new Date(`${pp}T18:05:00+07:00`))).toEqual({ sent: 1 });
      expect(await reminders.sendCheckoutReminders(new Date(`${pp}T18:15:00+07:00`))).toEqual({ sent: 0 });
      await new Promise((r) => setTimeout(r, 100));
      expect(tg.sent.find((m) => m.body.chat_id === 999)?.body.text).toContain("haven't checked out");
      expect(await count(`SELECT count(*) n FROM audit_logs WHERE module = 'telegram' AND action = 'link'`)).toBe(2);
    });
  });

  describe('Telegram admin bot', () => {
    it('admins only; alerts for requests, refused scans, morning summary and absentees, filtered for managers', async () => {
      const { signInitData } = await import('../src/common/telegram-init-data');
      const { TelegramService } = await import('../src/modules/core/telegram.service');
      const { TelegramAppService } = await import('../src/modules/telegram/telegram.module');
      const tg = app.get(TelegramService);
      const ADMIN_TOKEN = '7000002:TEST-admin-bot';
      const initData = (userId: number, token = ADMIN_TOKEN) => {
        const fields = { query_id: 'AAF', user: JSON.stringify({ id: userId, first_name: 'Boss', username: `b${userId}`, language_code: 'en' }), auth_date: String(Math.floor(Date.now() / 1000)) };
        return new URLSearchParams({ ...fields, hash: signInitData(fields, token) }).toString();
      };
      const root = (await login(http, { login: 'root@test.local', password: PASSWORD })).token;
      expect((await put('/api/platform/settings', root, { telegramAdminBotToken: ADMIN_TOKEN, telegramBotToken: '7000001:TEST-bot-token' })).status).toBe(200);
      expect((await get('/api/platform/settings', root)).body).toMatchObject({ telegramAdminBotTokenSet: true });
      await pool.query(`UPDATE platform_settings SET telegram_bot_username = 'mysoft_test_bot', telegram_admin_bot_username = 'mysoft_admin_bot', telegram_admin_webhook_secret = 'admin-secret-1234'`);
      const tgLogin = (id: number) => (http() as any).post('/api/auth/telegram').send({ initData: initData(id), bot: 'admin' });

      // staff cannot use the admin bot
      const e1 = emp.E1;
      expect((await post('/api/auth/telegram/link', e1.token, { initData: initData(4001), bot: 'admin' })).body.code).toBe('TELEGRAM_ADMIN_ONLY');
      await pool.query('UPDATE users SET telegram_user_id = 4001 WHERE employee_id = $1', [e1.id]);
      expect((await tgLogin(4001)).body.code).toBe('TELEGRAM_ADMIN_ONLY');
      await pool.query('UPDATE users SET telegram_user_id = NULL WHERE employee_id = $1', [e1.id]);

      // the admin links once, then Telegram signs them in
      expect((await tgLogin(5001)).body.code).toBe('TELEGRAM_NOT_LINKED');
      const st = await post('/api/auth/telegram/link', admin, { initData: initData(5001), bot: 'admin' });
      expect(st.body).toMatchObject({ linked: true, adminAvailable: true, adminBotUsername: 'mysoft_admin_bot', adminNotify: true });
      expect(st.body.adminAlerts.sort()).toEqual(['late_absent', 'rejected', 'requests', 'summary']);
      const s = await tgLogin(5001);
      expect(s.status).toBe(200);
      expect(s.body.user.role).toBe('company_admin');

      // a manager of an empty department gets nothing about others
      const dep = (await post('/api/departments', admin, { name: 'TG Dept' })).body;
      const mgr = (await post('/api/employees', admin, { employeeCode: 'TGMGR', name: 'TG Manager', email: 'tgmgr@acme.test', role: 'manager', departmentIds: [dep.id] })).body;
      await pool.query('UPDATE users SET telegram_user_id = 5002 WHERE employee_id = $1', [mgr.employee.id]);

      const wait = () => new Promise((r) => setTimeout(r, 120));
      const toChat = (chat: number) => tg.sent.filter((m) => m.bot === 'admin' && m.body.chat_id === chat);

      // new leave request -> admin, with a button to the approvals page
      tg.sent.length = 0;
      const day = shiftDays(new Date().toISOString().slice(0, 10), 40);
      expect((await post('/api/leave', emp.E2.token, { leaveType: 'special', startDate: day, endDate: day, reason: 'Wedding' })).status).toBe(201);
      await wait();
      // one line each: name, type, date, duration, reason
      const text = toChat(5001)[0].body.text as string;
      expect(text.split('\n')[0]).toBe('🌴 New leave request');
      expect(text).toContain('👤 Name: Employee E2 (E2)');
      expect(text).toContain('📋 Type: Special leave');
      expect(text).toContain('📅 Date: ');
      expect(text).toMatch(/⏱️ Duration: 1 day \([\d.]+ h\)/);
      expect(text).toContain('📝 Reason: Wedding');
      expect(toChat(5001)[0].body.reply_markup.inline_keyboard[0][0].web_app.url).toMatch(/\/manage\/approvals$/);
      expect(toChat(5002)).toHaveLength(0);

      // refused scan -> one alert, then quiet for 15 minutes
      tg.sent.length = 0;
      const bad = { qrToken: 'not-a-real-qr-token-123', latitude: 11.5, longitude: 104.9, accuracy: 10 };
      expect((await post('/api/attendance/scan', emp.E2.token, bad)).body.code).toBe('INVALID_QR');
      await post('/api/attendance/scan', emp.E2.token, bad);
      await wait();
      expect(toChat(5001).filter((m) => m.body.text.includes('Scan refused'))).toHaveLength(1);

      // the admin turns refused-scan alerts off
      await put('/api/auth/telegram/admin-alerts', admin, { alerts: ['requests', 'summary', 'late_absent'] });
      tg.sent.length = 0;
      await post('/api/attendance/scan', e1.token, bad);
      await wait();
      expect(toChat(5001)).toHaveLength(0);

      // daily: absent list + morning summary, once per day
      expect((await put('/api/auth/telegram/summary-time', admin, { time: '07:30' })).status).toBe(200);
      expect((await get('/api/auth/telegram/summary-time', admin)).body.time).toBe('07:30');
      const daily = app.get(TelegramAppService);
      const pp = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
      tg.sent.length = 0;
      const first = await daily.sendDailyAlerts(new Date(`${pp}T23:00:00+07:00`));
      expect(first.summary).toBe(1);
      await wait();
      const texts = toChat(5001).map((m) => m.body.text as string);
      expect(texts.some((t) => t.startsWith('📊 Attendance'))).toBe(true);
      expect(toChat(5002)).toHaveLength(0);
      expect(await daily.sendDailyAlerts(new Date(`${pp}T23:10:00+07:00`))).toEqual({ summary: 0, absent: 0 });

      // admin bot /start
      tg.sent.length = 0;
      await (http() as any).post('/api/public/telegram/admin-webhook').set('x-telegram-bot-api-secret-token', 'admin-secret-1234')
        .send({ update_id: 2, message: { message_id: 2, from: { id: 5003, language_code: 'km' }, chat: { id: 5003, type: 'private' }, text: '/start' } });
      expect(tg.sent[0]).toMatchObject({ bot: 'admin' });
      expect(tg.sent[0].body.reply_markup.inline_keyboard[0][0].web_app.url).toMatch(/\/manage$/);
      expect((await (http() as any).post('/api/public/telegram/admin-webhook').set('x-telegram-bot-api-secret-token', 'hook-secret-1234').send({})).status).toBe(401);
    });
  });

  describe('website visitor counter', () => {
    const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
    const PHONE = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36';
    const visit = (ua: string, body: Record<string, unknown>) => (http() as any).post('/api/public/visit').set('User-Agent', ua).send(body);

    it('counts page views anonymously, skips bots and quick repeats; only the super admin sees the numbers', async () => {
      expect((await visit(DESKTOP, { visitorId: 'visitor-one-123', path: '/', lang: 'en', referrer: 'https://m.facebook.com/somepost' })).body).toEqual({ counted: true });
      expect((await visit(DESKTOP, { visitorId: 'visitor-one-123', path: '/' })).body).toEqual({ counted: false }); // refresh
      expect((await visit(DESKTOP, { visitorId: 'visitor-one-123', path: '/signup', lang: 'en' })).body).toEqual({ counted: true });
      expect((await visit(PHONE, { visitorId: 'visitor-two-456', path: '/', lang: 'km', referrer: 'https://google.com/' })).body).toEqual({ counted: true });
      expect((await visit('Googlebot/2.1 (+http://www.google.com/bot.html)', { visitorId: 'crawler-000001', path: '/' })).body).toEqual({ counted: false });
      expect((await visit(DESKTOP, { visitorId: 'x', path: '/' })).status).toBe(400);
      expect((await visit(DESKTOP, { visitorId: 'visitor-one-123', path: 'https://evil.example/' })).status).toBe(400);
      expect(await count(`SELECT count(*) AS n FROM site_visits WHERE visitor LIKE 'visitor%'`)).toBe(0); // ids are stored only as keyed hashes

      const root = (await login(http, { login: 'root@test.local', password: PASSWORD })).token;
      const s = (await get('/api/platform/visitors?days=7', root)).body;
      expect(s).toMatchObject({ days: 7, online: 2, today: { views: 3, visitors: 2 }, week: { views: 3, visitors: 2 } });
      expect(s.daily).toHaveLength(7);
      expect(s.daily[6]).toMatchObject({ views: 3, visitors: 2 });
      expect(s.pages).toEqual(expect.arrayContaining([{ name: '/', views: 2, visitors: 2 }, { name: '/signup', views: 1, visitors: 1 }]));
      expect(s.referrers.map((r: any) => r.name)).toEqual(expect.arrayContaining(['facebook.com', 'google.com', '']));
      expect(s.devices).toEqual(expect.arrayContaining([{ name: 'desktop', views: 2, visitors: 1 }, { name: 'mobile', views: 1, visitors: 1 }]));
      expect((await get('/api/platform/visitors', admin)).status).toBe(403);
    });
  });

  describe('small decimal radius', () => {
    it('accepts 0.5 m to 5000 m with up to 2 decimals and applies it', async () => {
      const make = (radius: unknown, code: string) => post('/api/branches', admin, { name: `Tiny ${code}`, code, latitude: 11.6, longitude: 104.9, radius });
      expect((await make(0.4, 'T1')).status).toBe(400);
      expect((await make(1.234, 'T2')).status).toBe(400);
      expect((await make(5000.5, 'T3')).status).toBe(400);
      const tiny = await make(0.5, 'T4');
      expect(tiny.status).toBe(201);
      expect(tiny.body.radius).toBe(0.5);
      expect((await put(`/api/branches/${tiny.body.id}`, admin, { radius: 2.25 })).body.radius).toBe(2.25);
      expect((await put('/api/settings/attendance-rules', admin, { geofenceRadius: 12.5 })).body.geofenceRadius).toBe(12.5);
      await put('/api/settings/attendance-rules', admin, { geofenceRadius: 100 });

      // 2.25 m: 1.5 m away is inside, 3 m away is outside
      const q = (await post('/api/qr', admin, { branchId: tiny.body.id })).body;
      const e = await addEmployee('TINY1');
      await e.phone.register(http, e.token);
      const far = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken: q.token, ...north(11.6, 104.9, 3), accuracy: 5 }));
      expect(far.body.code).toBe('OUTSIDE_GEOFENCE');
      expect(far.body.details.radius).toBe(2.25);
      const near = await post('/api/attendance/scan', e.token, await e.phone.scanBody(http, e.token, { qrToken: q.token, ...north(11.6, 104.9, 1.5), accuracy: 5 }));
      expect(near.status).toBe(200);
    });
  });

  describe('check-in / check-out buttons (no QR)', () => {
    /** A signed button request: the phone signs "BUTTON" where a scan signs the QR token. */
    async function buttonBody(e: { token: string; phone: FakePhone }, p: { type: string; latitude?: number; longitude?: number; accuracy?: number; confirmEarly?: boolean }) {
      const body: any = await e.phone.scanBody(http, e.token, { qrToken: 'BUTTON', ...p });
      delete body.qrToken;
      return body;
    }

    it('is refused while the company setting is off', async () => {
      const e = await addEmployee('BTN1');
      await e.phone.register(http, e.token);
      const res = await post('/api/attendance/punch', e.token, await buttonBody(e, { type: 'check_in', ...BR, accuracy: 8 }));
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('BUTTON_CHECKIN_DISABLED');
    });

    it('when on: records at the branch the phone is in, with GPS and phone checks', async () => {
      expect((await put('/api/settings/attendance-rules', admin, { allowButtonCheckin: true })).body.allowButtonCheckin).toBe(true);
      const e = emp.BTN1;
      const today = (await get('/api/attendance/today', e.token)).body;
      expect(today.rules.allowButtonCheckin).toBe(true);

      const outside = await post('/api/attendance/punch', e.token, await buttonBody(e, { type: 'check_in', ...north(BR.latitude, BR.longitude, 400), accuracy: 8 }));
      expect(outside.status).toBe(403);
      expect(outside.body.code).toBe('OUTSIDE_GEOFENCE');
      expect(outside.body.details.branch).toBe('CAM Phnom Penh');

      const ok = await post('/api/attendance/punch', e.token, await buttonBody(e, { type: 'check_in', ...north(BR.latitude, BR.longitude, 30), accuracy: 8 }));
      expect(ok.status).toBe(200);
      expect(ok.body.type).toBe('check_in');
      expect(ok.body.branchName).toBe('CAM Phnom Penh');
      const rec = (await pool.query(`SELECT source, qr_code_id, branch_id FROM attendance WHERE id = $1`, [ok.body.record.id])).rows[0];
      expect(rec).toMatchObject({ source: 'button', qr_code_id: null, branch_id: branch.id });

      // tampering with the signed location still fails
      const forged = await buttonBody(e, { type: 'check_out', ...north(BR.latitude, BR.longitude, 900), accuracy: 8 });
      forged.latitude = BR.latitude;
      expect((await post('/api/attendance/punch', e.token, forged)).body.code).toBe('BAD_DEVICE_SIGNATURE');

      // early check-out asks for confirmation, then records
      await pool.query(`UPDATE attendance SET scan_time = scan_time - interval '10 minutes' WHERE employee_id = $1`, [e.id]);
      const early = await post('/api/attendance/punch', e.token, await buttonBody(e, { type: 'check_out', ...BR, accuracy: 8 }));
      expect(early.body.code).toBe('CONFIRM_EARLY_CHECKOUT');
      const out = await post('/api/attendance/punch', e.token, await buttonBody(e, { type: 'check_out', ...BR, accuracy: 8, confirmEarly: true }));
      expect(out.status).toBe(200);
      expect(out.body.type).toBe('check_out');
    });

    it('picks the nearest branch the phone is inside', async () => {
      const e = await addEmployee('BTN2');
      await e.phone.register(http, e.token);
      const res = await post('/api/attendance/punch', e.token, await buttonBody(e, { type: 'check_in', latitude: 13.3634, longitude: 103.8565, accuracy: 8 }));
      expect(res.status).toBe(200);
      expect(res.body.branchName).toBe('Siem Reap');
    });

    it('check-in and check-out times of the work schedule: closed outside them, open again when cleared', async () => {
      const base = { name: 'Timed', startTime: '00:00', endTime: '23:59', lateAfterMinutes: 0, graceMinutes: 0, workDays: [1, 2, 3, 4, 5, 6, 7] };
      const sched = (await post('/api/schedules', admin, base)).body;
      const save = (p: Record<string, unknown>) => put(`/api/schedules/${sched.id}`, admin, p);
      const e = await addEmployee('TIME1', { scheduleId: sched.id });
      await e.phone.register(http, e.token);
      const punch = async (type: string) => post('/api/attendance/punch', e.token, await buttonBody(e, { type, ...BR, accuracy: 8, confirmEarly: true }));
      expect((await get('/api/attendance/today', e.token)).body.punchTimes).toBeNull();

      // nobody could check in or out at the normal time: refused
      expect((await save({ checkInFrom: '00:01' })).body.code).toBe('BAD_SCHEDULE');
      expect((await save({ checkOutTo: '23:58' })).body.code).toBe('BAD_SCHEDULE');
      expect((await save({ checkInTo: '9am' })).status).toBe(400);

      const closed = await save({ checkInTo: '00:00', checkOutFrom: '23:59' });
      expect(closed.body).toMatchObject({ checkInFrom: null, checkInTo: '00:00', checkOutFrom: '23:59', checkOutTo: null });
      const today = (await get('/api/attendance/today', e.token)).body;
      expect(today.punchTimes).toEqual({ checkInFrom: null, checkInTo: '00:00', checkOutFrom: '23:59', checkOutTo: null });
      const [h, m] = today.time.split(':').map(Number);
      expect(Math.floor(today.minutes)).toBe(h * 60 + m);
      const late = await punch('check_in');
      expect(late.status).toBe(409);
      expect(late.body).toMatchObject({ code: 'CHECK_IN_CLOSED', message: 'Check-in closed at 00:00.' });
      expect((await pool.query(`SELECT 1 FROM attendance WHERE employee_id = $1`, [e.id])).rowCount).toBe(0);

      expect((await save({ checkInTo: null })).body.checkInTo).toBeNull();
      expect((await punch('check_in')).status).toBe(200);
      await pool.query(`UPDATE attendance SET scan_time = scan_time - interval '10 minutes' WHERE employee_id = $1`, [e.id]);
      expect((await punch('check_out')).body).toMatchObject({ code: 'CHECK_OUT_NOT_OPEN', message: 'Check-out opens at 23:59.' });
      await save({ checkOutFrom: null });
      await put('/api/settings/attendance-rules', admin, { oneCheckOut: true });
      // a machine check-out does not close the day on the phone
      const machine = await pool.query(
        `INSERT INTO attendance (company_id, employee_id, attendance_type, scan_time, work_date, source, status)
         SELECT company_id, employee_id, 'check_out', scan_time + interval '5 minutes', work_date, 'zkteco', 'on_time' FROM attendance WHERE employee_id = $1 RETURNING id`,
        [e.id],
      );
      expect(machine.rowCount).toBe(1);
      expect((await get('/api/attendance/today', e.token)).body.checkedOut).toBeNull();

      // one check-out a day: the next one is refused until HR voids the first
      const first = await punch('check_out');
      expect(first.status).toBe(200);
      await pool.query(`UPDATE attendance SET scan_time = scan_time - interval '2 minutes' WHERE id = $1`, [first.body.record.id]);
      const done = (await get('/api/attendance/today', e.token)).body;
      expect(done.checkedOut).toMatch(/^\d\d:\d\d$/);
      const again = await punch('check_out');
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({ code: 'ALREADY_CHECKED_OUT', message: `You already checked out today at ${done.checkedOut}.` });
      expect((await pool.query(`SELECT 1 FROM attendance WHERE employee_id = $1 AND attendance_type = 'check_out' AND source = 'button'`, [e.id])).rowCount).toBe(1);
      expect((await post(`/api/attendance/${first.body.record.id}/void`, admin, { reason: 'Pressed by mistake' })).status).toBeLessThan(300);
      expect((await get('/api/attendance/today', e.token)).body.checkedOut).toBeNull();
      expect((await punch('check_out')).status).toBe(200);
      // off again: a later check-out replaces the earlier one
      await put('/api/settings/attendance-rules', admin, { oneCheckOut: false, allowButtonCheckin: false });
      expect((await get('/api/attendance/today', e.token)).body.checkedOut).toBeNull();
    });
  });

  describe('sign in with a phone number', () => {
    it('people with a role: any way of typing the phone; duplicates refused', async () => {
      const created = await post('/api/employees', admin, { employeeCode: 'SAO', name: 'Sao', phone: '012 777 888', role: 'hr' });
      expect(created.status).toBe(201);
      for (const typed of ['012 777 888', '+855 12 777 888', '85512777888']) {
        const res = await (http() as any).post('/api/auth/login').send({ login: typed, password: created.body.login.temporaryPassword });
        expect(res.status).toBe(200);
        expect(res.body.user.name).toBe('Sao');
      }
      expect((await post('/api/employees', admin, { employeeCode: 'OTHER', name: 'Other', phone: '+85512777888', role: 'manager' })).body.code).toBe('DUPLICATE');
      const wrong = await (http() as any).post('/api/auth/login').send({ login: '012 777 888', password: 'nope' });
      expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
    });

    it('employees: company code + phone number instead of the employee ID', async () => {
      await post('/api/employees', admin, { employeeCode: 'PH1', name: 'Phone Person', phone: '097 555 4444', password: PASSWORD });
      const res = await (http() as any).post('/api/auth/login').send({ companyCode: 'acme', login: '+855 97 555 4444', password: PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body.user.employee.code).toBe('PH1');
      // changing the phone on the employee record moves the sign-in with it
      const id = res.body.user.employee.id;
      await put(`/api/employees/${id}`, admin, { phone: '010 101 010' });
      expect((await (http() as any).post('/api/auth/login').send({ companyCode: 'acme', login: '097 555 4444', password: PASSWORD })).status).toBe(401);
      expect((await (http() as any).post('/api/auth/login').send({ companyCode: 'acme', login: '010101010', password: PASSWORD })).status).toBe(200);
    });
  });

  describe('phone registered once (device cookie)', () => {
    /** Registers a key the way a browser would, sending and keeping cookies like that browser. */
    async function registerWithJar(e: { token: string }, phone: FakePhone, jar: string[]) {
      const { challenge } = (await get('/api/attendance/challenge', e.token)).body;
      const { registerMessage } = await import('../src/modules/devices/challenge.service');
      const res = await (http() as any)
        .post('/api/devices/register')
        .set(auth(e.token))
        .set('Cookie', jar.join('; '))
        .send({ publicKey: phone.jwk, deviceName: 'iPhone', platform: 'iOS', challenge, signature: phone.sign(registerMessage(challenge)) });
      for (const c of (res.headers['set-cookie'] as unknown as string[]) ?? []) {
        const pair = c.split(';')[0];
        const name = pair.split('=')[0];
        const i = jar.findIndex((x) => x.startsWith(`${name}=`));
        if (i >= 0) jar.splice(i, 1);
        jar.push(pair);
      }
      return res;
    }

    it('same browser that lost its key stays registered without approval; another browser still needs approval', async () => {
      const e = await addEmployee('DEV1');
      const jar: string[] = [];
      const first = await registerWithJar(e, new FakePhone(), jar);
      expect(first.body.device.status).toBe('active');
      expect(jar.some((c) => c.startsWith('qra_dev_'))).toBe(true);
      expect(first.body.deviceToken).toBeUndefined(); // the token is only ever in the httpOnly cookie

      // The browser forgot its key (iPhone Chrome, cleared storage...) but still has the cookie.
      const newKey = new FakePhone();
      const again = await registerWithJar(e, newKey, jar);
      expect(again.body.device.status).toBe('active');
      expect(await count(`SELECT count(*) n FROM devices WHERE employee_id = $1`, [e.id])).toBe(1);
      expect(await count(`SELECT count(*) n FROM audit_logs WHERE module = 'devices' AND action = 'rekey'`)).toBe(1);
      const scan = await post('/api/attendance/check-in', e.token, await newKey.scanBody(http, e.token, { qrToken, ...BR, accuracy: 8 }));
      expect(scan.status).toBe(200);

      // A different browser/app on the phone (no cookie) is a new device and waits for approval, with a clear reason.
      const other = await registerWithJar(e, new FakePhone(), []);
      expect(other.body.device.status).toBe('pending');
      expect(other.body.message).toMatch(/another phone or browser/);
    });
  });

  describe('admin side', () => {
    it('approving a pending phone makes it the only active one', async () => {
      const pending = (await get('/api/devices?status=pending', admin)).body;
      expect(pending.length).toBeGreaterThan(0);
      const res = await post(`/api/devices/${pending[0].id}/approve`, admin);
      expect(res.body.status).toBe('active');
      expect(await count(`SELECT count(*) n FROM devices WHERE employee_id = $1 AND status = 'active'`, [pending[0].employeeId])).toBe(1);
    });

    it('reset device lets the employee register a new phone', async () => {
      await post(`/api/employees/${emp.E2.id}/reset-device`, admin);
      const fresh = new FakePhone();
      const r = await fresh.register(http, emp.E2.token);
      expect(r.body.device.status).toBe('active');
    });

    it('corrections: employee requests, HR approves, record and audit log are written', async () => {
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      // lunch-out / lunch-in can only be fixed when the company uses lunch scans
      const lunchOn = (await get('/api/attendance/today', emp.E3.token)).body.rules.allowLunchScan;
      if (!lunchOn) {
        expect((await post('/api/corrections', emp.E3.token, { workDate: yesterday, attendanceType: 'lunch_out', time: '12:00', reason: 'Forgot to scan' })).body.code).toBe('LUNCH_SCAN_OFF');
      }
      const req = await post('/api/corrections', emp.E3.token, { workDate: yesterday, attendanceType: 'check_in', time: '08:03', reason: 'Forgot to scan' });
      expect(req.status).toBe(201);
      expect(req.body.status).toBe('pending');
      const ok = await post(`/api/corrections/${req.body.id}/approve`, admin, { note: 'OK' });
      expect(ok.body.status).toBe('approved');
      expect(await count(`SELECT count(*) n FROM attendance WHERE employee_id = $1 AND source = 'correction' AND work_date = $2`, [emp.E3.id, yesterday])).toBe(1);
      expect(await count(`SELECT count(*) n FROM audit_logs WHERE module = 'attendance_corrections' AND record_id = $1`, [req.body.id])).toBe(2);
      expect(await count(`SELECT count(*) n FROM audit_logs WHERE module = 'attendance' AND action = 'correct'`)).toBe(1);
    });

    it('manager sees only their departments', async () => {
      const dep = (await post('/api/departments', admin, { name: 'Sales' })).body;
      await put(`/api/employees/${emp.E1.id}`, admin, { departmentId: dep.id });
      const created = (await post('/api/employees', admin, { employeeCode: 'MIKE', name: 'Mike', email: 'mike@acme.test', role: 'manager', departmentIds: [dep.id] })).body.login;
      const m = await login(http, { login: 'mike@acme.test', password: created.temporaryPassword });
      await put('/api/auth/password', m.token, { currentPassword: created.temporaryPassword, newPassword: 'Manager123' });
      const list = (await get('/api/employees', m.token)).body;
      expect(list.items.map((e: any) => e.employeeCode)).toEqual(['E1']);
      expect((await get(`/api/employees/${emp.E2.id}`, m.token)).status).toBe(404);
      expect((await post('/api/employees', m.token, { employeeCode: 'X', name: 'X' })).status).toBe(403);
    });

    it('one account per person: roles on employees, and joining old staff accounts', async () => {
      const dep = (await post('/api/departments', admin, { name: 'Roles Dept' })).body;
      // an employee ID needs the company code: other companies may use the same ID
      const signIn = (loginName: string, password: string) =>
        (http() as any).post('/api/auth/login').send({ login: loginName, password, ...(/^[A-Z]+\d$/.test(loginName) ? { companyCode: 'acme' } : {}) });
      expect((await (http() as any).post('/api/auth/login').send({ login: 'E1', password: 'Changed123' })).status).toBe(401);
      const person = await addEmployee('ROLE1', { email: 'role1@acme.test', phone: '011 900 001' });
      expect((await get('/api/employees', person.token)).status).toBe(403);

      // HR cannot give roles; the Company admin can, and the new role works at once
      const hrEmp = await addEmployee('ROLEHR');
      expect((await put(`/api/employees/${hrEmp.id}`, admin, { role: 'hr' })).body.role).toBe('hr');
      expect((await get('/api/employees', hrEmp.token)).status).toBe(200);
      expect((await put(`/api/employees/${person.id}`, hrEmp.token, { role: 'hr' })).body.code).toBe('SUPER_ADMIN_ONLY');
      expect((await post('/api/employees', hrEmp.token, { employeeCode: 'ROLEX', name: 'X', role: 'company_admin' })).body.code).toBe('SUPER_ADMIN_ONLY');
      expect((await get('/api/employees?status=all&search=ROLEX', admin)).body.total).toBe(0); // nothing half-made
      expect((await put(`/api/employees/${hrEmp.id}`, hrEmp.token, { role: 'company_admin' })).body.code).toBe('SUPER_ADMIN_ONLY');
      expect((await get('/api/employees/old-accounts', hrEmp.token)).status).toBe(403);
      // HR still edits ordinary data, with or without the unchanged role
      expect((await put(`/api/employees/${person.id}`, hrEmp.token, { name: 'Role One', role: 'employee' })).status).toBe(200);

      // manager: the chosen departments, plus their own record in the staff app
      await put(`/api/employees/${emp.E2.id}`, admin, { departmentId: dep.id });
      const m = await put(`/api/employees/${person.id}`, admin, { role: 'manager', departmentIds: [dep.id] });
      expect(m.body).toMatchObject({ role: 'manager', departmentIds: [dep.id] });
      expect((await get('/api/employees', person.token)).body.items.map((e: any) => e.employeeCode)).toEqual(['E2']);
      expect((await get('/api/attendance/history', person.token)).status).toBe(200);
      // signs in with the employee ID, email or phone; the list can be filtered by role
      for (const name of ['ROLE1', 'role1@acme.test', '011900001']) expect((await signIn(name, 'Changed123')).status).toBe(200);
      expect((await get('/api/employees?role=manager&search=ROLE1', admin)).body.items[0].role).toBe('manager');

      // a Company admin: HR cannot reset, disable or change the sign-in; nobody changes or disables themself
      await put(`/api/employees/${person.id}`, admin, { role: 'company_admin' });
      for (const body of [{ status: 'inactive' }, { phone: '011 900 009' }, { email: 'x@acme.test' }]) {
        expect((await put(`/api/employees/${person.id}`, hrEmp.token, body)).body.code).toBe('SUPER_ADMIN_ONLY');
      }
      expect((await post(`/api/employees/${person.id}/reset-password`, hrEmp.token)).body.code).toBe('SUPER_ADMIN_ONLY');
      expect((await put(`/api/employees/${person.id}`, person.token, { role: 'employee' })).body.code).toBe('SELF_CHANGE');
      expect((await put(`/api/employees/${person.id}`, person.token, { status: 'inactive' })).body.code).toBe('SELF_CHANGE');
      // nobody corrects their own attendance
      const fix = { workDate: new Date().toISOString().slice(0, 10), attendanceType: 'check_in', time: '00:00', reason: 'own' };
      expect((await post('/api/corrections/manual', hrEmp.token, { ...fix, employeeId: hrEmp.id })).body.code).toBe('OWN_REQUEST');

      // disabled = no staff app and no admin pages; enabled again = the role is back
      const hrCount = () => count(`SELECT count(*) n FROM users WHERE employee_id = $1 AND status = 'active' AND role = 'hr'`, [hrEmp.id]);
      await put(`/api/employees/${hrEmp.id}`, admin, { status: 'inactive' });
      expect((await get('/api/employees', hrEmp.token)).status).toBe(401);
      expect(await hrCount()).toBe(0);
      await put(`/api/employees/${hrEmp.id}`, admin, { status: 'active' });
      expect(await hrCount()).toBe(1);

      // an old separate account is joined to the employee and turned off
      const company = (await pool.query(`SELECT company_id, password_hash FROM users WHERE email = 'ann@acme.test'`)).rows[0];
      const old = async (name: string, role: string, email: string | null, phone: string | null, norm: string | null) => (await pool.query(
        `INSERT INTO users (company_id, username, email, phone, phone_norm, name, role, password_hash) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [company.company_id, email ?? norm, email, phone, norm, name, role, company.password_hash])).rows[0].id as string;
      const oldMgr = await old('Old Manager', 'manager', 'oldmgr@acme.test', '011 900 777', '85511900777');
      await pool.query('INSERT INTO manager_departments (user_id, department_id) VALUES ($1, $2)', [oldMgr, dep.id]);
      const accounts = (await get('/api/employees/old-accounts', admin)).body;
      expect(accounts.find((a: any) => a.email === 'ann@acme.test')).toMatchObject({ owner: true, self: true });
      const ann = accounts.find((a: any) => a.owner).id;
      const target = await addEmployee('JOIN1', { name: ' old   MANAGER' });
      const req = await post('/api/corrections', target.token, { workDate: shiftDays(new Date().toISOString().slice(0, 10), -1), attendanceType: 'check_out', time: '17:00', reason: 'Forgot to scan' });
      expect(req.status).toBe(201);
      const employeeLogin = (await pool.query('SELECT id FROM users WHERE employee_id = $1', [target.id])).rows[0].id;
      const employeeSession = await signIn('JOIN1', 'Changed123');
      // the employee with the same name is suggested
      expect((await get('/api/employees/old-accounts', admin)).body.find((a: any) => a.id === oldMgr)).toMatchObject({ owner: false, self: false, role: 'manager', match: { employeeId: target.id, employeeCode: 'JOIN1' } });
      expect((await post(`/api/employees/${target.id}/join-account`, person.token, { userId: ann })).body.code).toBe('OWNER_ACCOUNT');
      expect((await post(`/api/employees/${target.id}/join-account`, hrEmp.token, { userId: oldMgr })).status).toBe(403);
      expect((await post(`/api/employees/${hrEmp.id}/join-account`, admin, { userId: oldMgr })).body.code).toBe('ALREADY_STAFF');
      expect((await post(`/api/employees/${target.id}/join-account`, admin, { userId: oldMgr })).status).toBe(200);
      expect((await get(`/api/employees/${target.id}`, admin)).body).toMatchObject({ role: 'manager', departmentIds: [dep.id], email: 'oldmgr@acme.test', phone: '011 900 777' });
      // one account: the old account's password with the employee ID, email or phone; the employee's log-in is gone, its history moved
      for (const name of ['JOIN1', 'oldmgr@acme.test', '011 900 777']) expect((await signIn(name, 'AdminPass123')).body.user.employee.code).toBe('JOIN1');
      expect((await signIn('JOIN1', 'Changed123')).status).toBe(401);
      expect(await count('SELECT count(*) n FROM users WHERE id = $1', [employeeLogin])).toBe(0);
      expect(await count('SELECT count(*) n FROM attendance_corrections WHERE requested_by = $1', [oldMgr])).toBe(1);
      // a session of the employee's log-in does not become a manager session
      expect((await get('/api/employees', target.token)).status).toBe(401);
      const cookie = (employeeSession.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
      expect((await (http() as any).post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
      // editing other details keeps the sign-in email and phone
      expect((await put(`/api/employees/${target.id}`, admin, { name: 'Old Manager' })).status).toBe(200);
      expect((await signIn('oldmgr@acme.test', 'AdminPass123')).status).toBe(200);
      expect((await post(`/api/employees/${target.id}/join-account`, admin, { userId: oldMgr })).status).toBe(404);
      expect((await get('/api/employees/old-accounts', admin)).body.some((a: any) => a.id === oldMgr)).toBe(false);
      // the owner's password can be reset by another Company admin (not by HR), and works at once
      expect((await post(`/api/employees/old-accounts/${ann}/reset-password`, hrEmp.token)).status).toBe(403);
      const unlocked = await old('Locked out', 'hr', 'lockedout@acme.test', null, null);
      const fresh = await post(`/api/employees/old-accounts/${unlocked}/reset-password`, admin);
      expect(fresh.status).toBe(200);
      const again = await signIn('lockedout@acme.test', fresh.body.temporaryPassword);
      expect(again.body.user.mustChangePassword).toBe(true);
      // turned off without joining
      const unused = await old('Unused', 'company_admin', 'unused@acme.test', null, null);
      expect((await put(`/api/employees/old-accounts/${unused}`, admin, { status: 'disabled' })).status).toBe(200);
      expect((await signIn('unused@acme.test', 'AdminPass123')).body.code).toBe('ACCOUNT_DISABLED');
      expect((await put(`/api/employees/old-accounts/${ann}`, person.token, { status: 'disabled' })).body.code).toBe('OWNER_ACCOUNT');

      // one Company admin always stays (the owner account is taken out of the way only for this check)
      await pool.query(`UPDATE users SET role = 'hr' WHERE id = $1`, [ann]);
      const rootToken = (await login(http, { login: 'root@test.local', password: PASSWORD })).token;
      const byRoot = (body: unknown) => (http() as any).put(`/api/employees/${person.id}`).set(auth(rootToken)).set('x-company-id', company.company_id).send(body);
      expect((await byRoot({ role: 'employee' })).body.code).toBe('LAST_ADMIN');
      expect((await byRoot({ status: 'inactive' })).body.code).toBe('LAST_ADMIN');
      await pool.query(`UPDATE users SET role = 'company_admin' WHERE id = $1`, [ann]);
      expect(await count(`SELECT count(*) n FROM audit_logs WHERE action IN ('change_role', 'join_account')`)).toBeGreaterThanOrEqual(5);
      await put(`/api/employees/${person.id}`, admin, { role: 'employee' });
      expect((await get('/api/employees', person.token)).status).toBe(403);
    });

    it('dashboard, live view and reports', async () => {
      const d = (await get('/api/dashboard', admin)).body;
      expect(d.counts.totalEmployees).toBeGreaterThanOrEqual(5);
      expect(d.counts.present).toBeGreaterThanOrEqual(3);
      const live = (await get('/api/attendance/live', admin)).body;
      expect(live.rows.find((r: any) => r.employeeCode === 'E1').checkOut).toBeTruthy();
      for (const t of ['daily', 'monthly', 'late', 'absent', 'overtime', 'early-leave', 'exceptions', 'department', 'branch', 'leave']) {
        const r = await get(`/api/reports/${t}`, admin);
        expect(r.status).toBe(200);
        expect(Array.isArray(r.body.rows)).toBe(true);
      }
      for (const f of ['csv', 'xlsx', 'pdf']) {
        const r = await get(`/api/reports/export?type=daily&format=${f}`, admin).buffer(true);
        expect(r.status).toBe(200);
        expect(Number(r.headers['content-length'] ?? r.body.length)).toBeGreaterThan(100);
      }
    });

    it('QR print data includes an SVG and the company name', async () => {
      const p = (await get(`/api/qr/${qrId}/print`, admin)).body;
      expect(p.svg).toContain('<svg');
      expect(p.companyName).toBe('Acme Co');
      const resolve = (await (http() as any).get(`/api/qr/resolve/${qrToken}`)).body;
      expect(resolve).toMatchObject({ valid: true, branchName: 'CAM Phnom Penh' });
    });

    it('leave: request, approve, shows in the leave report', async () => {
      const next = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10); // well past the 2-working-day notice
      const l = await post('/api/leave', emp.E2.token, { leaveType: 'annual', startDate: next, endDate: next, reason: 'Trip' });
      expect(l.status).toBe(201);
      expect((await post(`/api/leave/${l.body.id}/approve`, admin)).body.status).toBe('approved');
      expect((await post('/api/leave', emp.E2.token, { leaveType: 'sick', startDate: next, endDate: next })).body.code).toBe('LEAVE_OVERLAP');
    });

    it('yearly leave allowance in hours: requests cut the hours, over the limit is refused or saved as unpaid', async () => {
      expect((await put('/api/leave/policy', emp.E1.token, { yearStart: 'calendar', prorateNewStaff: true, allowances: [] })).status).toBe(403);
      expect((await put('/api/leave/policy', admin, { yearStart: 'calendar', prorateNewStaff: true, allowances: [{ leaveType: 'maternity', daysPerYear: 1, whenUsedUp: 'block' }] })).status).toBe(400);
      const policy = {
        yearStart: 'calendar', prorateNewStaff: true,
        allowances: [
          { leaveType: 'sick', daysPerYear: 1, whenUsedUp: 'block', carryOverMaxHours: 0 },
          // a quarter day per year + all of last year's (unused) quarter day carried over = half a day
          { leaveType: 'special', daysPerYear: 0.25, whenUsedUp: 'unpaid', carryOverMaxHours: null },
        ],
      };
      expect((await put('/api/leave/policy', admin, policy)).body.allowances).toHaveLength(2);
      const al = await addEmployee('AL1', { hiredOn: '2020-01-01' });
      const bal = async (date: string) => (await get(`/api/leave/balance?date=${date}`, al.token)).body;
      const b0 = await bal('2027-06-01');
      const perDay = b0.hoursPerDay;
      expect(b0).toMatchObject({ from: '2027-01-01', to: '2027-12-31' });
      expect(b0.types.find((t: any) => t.leaveType === 'sick')).toMatchObject({ totalHours: perDay, leftHours: perDay });
      const other = b0.types.find((t: any) => t.leaveType === 'special');
      expect(other.carriedHours).toBeCloseTo(perDay / 4, 1);
      expect(other.totalHours).toBeCloseTo(perDay / 2, 1);
      // half a day of sick leave: half the hours are held while pending
      const half = await post('/api/leave', al.token, { leaveType: 'sick', startDate: '2027-06-01', endDate: '2027-06-01', halfDay: true });
      expect(half.status).toBe(201);
      expect((await bal('2027-06-01')).types.find((t: any) => t.leaveType === 'sick')).toMatchObject({ pendingHours: perDay / 2, leftHours: perDay / 2 });
      // a full day no longer fits: refused
      const over = await post('/api/leave', al.token, { leaveType: 'sick', startDate: '2027-06-02', endDate: '2027-06-02' });
      expect(over.body.code).toBe('LEAVE_BALANCE');
      // cancelling gives the hours back
      await post(`/api/leave/${half.body.id}/cancel`, al.token);
      expect((await bal('2027-06-01')).types.find((t: any) => t.leaveType === 'sick').leftHours).toBe(perDay);
      // special (set to "save as unpaid"): over the allowance is saved as unpaid leave
      const unpaid = await post('/api/leave', al.token, { leaveType: 'special', startDate: '2027-06-03', endDate: '2027-06-03' });
      expect(unpaid.body).toMatchObject({ leaveType: 'unpaid', requestedType: 'special' });
      // "other" and "unpaid" can no longer be requested
      expect((await post('/api/leave', al.token, { leaveType: 'other', startDate: '2027-06-04', endDate: '2027-06-04' })).status).toBe(400);
      expect((await post('/api/leave', al.token, { leaveType: 'unpaid', startDate: '2027-06-04', endDate: '2027-06-04' })).status).toBe(400);
      expect((await put('/api/leave/policy', admin, { ...policy, allowances: [{ leaveType: 'other', daysPerYear: 1, whenUsedUp: 'block' }] })).status).toBe(400);
      // staff see an employee's balance; other employees can't
      expect((await get(`/api/leave/balance?employeeId=${al.id}&date=2027-06-01`, admin)).body.types).toHaveLength(2);
      expect((await get(`/api/leave/balance?employeeId=${al.id}`, emp.E1.token)).status).toBe(403);
      // lowering the allowance after a request: approving it is refused
      const ok = await post('/api/leave', al.token, { leaveType: 'sick', startDate: '2027-06-07', endDate: '2027-06-07' });
      expect(ok.status).toBe(201);
      await put('/api/leave/policy', admin, { ...policy, allowances: [{ ...policy.allowances[0], daysPerYear: 0.5 }] });
      expect((await post(`/api/leave/${ok.body.id}/approve`, admin)).body.code).toBe('LEAVE_BALANCE');
      await put('/api/leave/policy', admin, { yearStart: 'calendar', prorateNewStaff: true, allowances: [] });
      expect((await post(`/api/leave/${ok.body.id}/approve`, admin)).body.status).toBe('approved');
    });

    it('leave balance: annual, sick and special each have their own balance; sick certificate; maternity / paternity by gender', async () => {
      await put('/api/leave/policy', admin, {
        yearStart: 'calendar', prorateNewStaff: true,
        allowances: [
          { leaveType: 'annual', daysPerYear: 18, whenUsedUp: 'block', carryOverMaxHours: 0 },
          { leaveType: 'sick', daysPerYear: 7, whenUsedUp: 'block', carryOverMaxHours: 0 },
          { leaveType: 'special', daysPerYear: 7, whenUsedUp: 'block', carryOverMaxHours: 0 },
        ],
      });
      const w = await addEmployee('LB1', { hiredOn: '2020-01-01', gender: 'woman' });
      const m = await addEmployee('LB2', { hiredOn: '2020-01-01', gender: 'man' });
      expect((await get(`/api/employees/${w.id}`, admin)).body.gender).toBe('woman');
      const bal = async (t: string, date = '2027-03-01') => (await get(`/api/leave/balance?date=${date}`, t)).body;
      const b0 = await bal(w.token);
      const perDay = b0.hoursPerDay;
      expect(b0.gender).toBe('woman');
      expect(b0.fixed).toEqual([{ leaveType: 'maternity', days: 90, takenDays: 0 }]);
      expect((await bal(m.token)).fixed).toEqual([{ leaveType: 'paternity', days: 7, takenDays: 0 }]);
      expect(b0.types.map((t: any) => t.leaveType)).toEqual(['annual', 'sick', 'special']);

      // special leave cuts its own balance, not annual leave
      const sp = await post('/api/leave', w.token, { leaveType: 'special', startDate: '2027-03-01', endDate: '2027-03-02' });
      expect(sp.body.leaveType).toBe('special');
      // every request comes with its hours: 2 days x the work-day hours
      expect(sp.body.leaveHours).toBe(2 * perDay);
      expect((await get('/api/leave', w.token)).body.find((l: any) => l.id === sp.body.id).leaveHours).toBe(2 * perDay);
      const b1 = await bal(w.token);
      expect(b1.types[0]).toMatchObject({ pendingHours: 0, leftHours: 18 * perDay });
      expect(b1.types[2]).toMatchObject({ pendingHours: 2 * perDay, leftHours: 5 * perDay });
      // TOTAL = annual 18 + sick 7 + special 7 = 32 days; 2 days used (waiting); 30 days remain
      expect(b1.total).toMatchObject({ totalHours: 32 * perDay, usedHours: 0, pendingHours: 2 * perDay, leftHours: 30 * perDay });

      // personal leave: its own type and balance (no limit until the company sets one)
      const pl = await post('/api/leave', w.token, { leaveType: 'personal', startDate: '2027-03-03', endDate: '2027-03-03' });
      expect(pl.body.leaveType).toBe('personal');
      expect((await bal(w.token)).types.map((t: any) => t.leaveType)).toEqual(['annual', 'sick', 'special']);
      await put('/api/leave/policy', admin, {
        yearStart: 'calendar', prorateNewStaff: true,
        allowances: [
          { leaveType: 'annual', daysPerYear: 18, whenUsedUp: 'block', carryOverMaxHours: 0 },
          { leaveType: 'sick', daysPerYear: 7, whenUsedUp: 'block', carryOverMaxHours: 0 },
          { leaveType: 'special', daysPerYear: 7, whenUsedUp: 'block', carryOverMaxHours: 0 },
          { leaveType: 'personal', daysPerYear: 3, whenUsedUp: 'block', carryOverMaxHours: 0 },
        ],
      });
      const b2 = await bal(w.token);
      expect(b2.types.map((t: any) => t.leaveType)).toEqual(['annual', 'sick', 'special', 'personal']);
      expect(b2.types[3].totalHours).toBeCloseTo(3 * perDay, 1);
      expect(b2.types[3].pendingHours).toBeCloseTo(perDay, 1);
      expect(b2.types[3].leftHours).toBeCloseTo(2 * perDay, 1);
      expect(b2.total.totalHours).toBeCloseTo(35 * perDay, 1);
      expect((await post('/api/leave', w.token, { leaveType: 'personal', startDate: '2027-03-08', endDate: '2027-03-10' })).body.code).toBe('LEAVE_BALANCE');
      await post(`/api/leave/${pl.body.id}/cancel`, w.token);
      await put('/api/leave/policy', admin, {
        yearStart: 'calendar', prorateNewStaff: true,
        allowances: [
          { leaveType: 'annual', daysPerYear: 18, whenUsedUp: 'block', carryOverMaxHours: 0 },
          { leaveType: 'sick', daysPerYear: 7, whenUsedUp: 'block', carryOverMaxHours: 0 },
          { leaveType: 'special', daysPerYear: 7, whenUsedUp: 'block', carryOverMaxHours: 0 },
        ],
      });
      // 6 more days don't fit in the 5 days left
      expect((await post('/api/leave', w.token, { leaveType: 'special', startDate: '2027-03-08', endDate: '2027-03-15' })).body.code).toBe('LEAVE_BALANCE');

      // maternity is for women, paternity for men
      expect((await post('/api/leave', m.token, { leaveType: 'maternity', startDate: '2027-05-03', endDate: '2027-05-03' })).body.code).toBe('BAD_LEAVE_TYPE');
      const pat = await post('/api/leave', m.token, { leaveType: 'paternity', startDate: '2027-05-03', endDate: '2027-05-03' });
      expect(pat.body.endDate).toBe('2027-05-09');
      expect((await bal(m.token, '2027-06-01')).fixed[0]).toMatchObject({ leaveType: 'paternity', takenDays: 7 });

      // sick leave of 2 days or more: needs a certificate; without one HR still decides
      const sick = (await post('/api/leave', w.token, { leaveType: 'sick', startDate: '2027-04-05', endDate: '2027-04-06' })).body;
      expect(sick).toMatchObject({ needsCertificate: true, certificateUrl: null });
      expect((await post('/api/leave', w.token, { leaveType: 'sick', startDate: '2027-04-08', endDate: '2027-04-08' })).body.needsCertificate).toBe(false);
      const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a9690000000049454e44ae426082', 'hex');
      const up = await (http() as any).post(`/api/leave/${sick.id}/certificate`).set(auth(w.token)).attach('file', png, { filename: 'cert.png', contentType: 'image/png' });
      expect(up.status).toBe(200);
      expect(up.body.certificateUrl).toMatch(/^\/uploads\/certificate-[\w-]+\.png$/);
      // not for other people's requests, nor for other leave types
      expect((await (http() as any).post(`/api/leave/${sick.id}/certificate`).set(auth(m.token)).attach('file', png, { filename: 'c.png', contentType: 'image/png' })).status).toBe(404);
      expect((await (http() as any).post(`/api/leave/${sp.body.id}/certificate`).set(auth(w.token)).attach('file', png, { filename: 'c.png', contentType: 'image/png' })).body.code).toBe('NOT_SICK_LEAVE');

      // admin: every employee's balance; not for employees
      const all = (await get('/api/leave/balances?date=2027-03-01', admin)).body;
      expect(all.employees.find((e: any) => e.employeeId === w.id)).toMatchObject({ gender: 'woman', name: 'Employee LB1' });
      expect((await get('/api/leave/balances', w.token)).status).toBe(403);
      await put('/api/leave/policy', admin, { yearStart: 'calendar', prorateNewStaff: true, allowances: [] });
    });

    it('option 2: one yearly total that annual, sick, special and personal leave all cut; monthly limits stay per type', async () => {
      expect((await put('/api/leave/policy', admin, { mode: 'total', yearStart: 'calendar', prorateNewStaff: true, allowances: [] })).body.code).toBe('TOTAL_REQUIRED');
      const saved = (await put('/api/leave/policy', admin, {
        mode: 'total', yearStart: 'calendar', prorateNewStaff: true,
        total: { daysPerYear: 3, whenUsedUp: 'block', carryOverMaxHours: 0 },
        allowances: [
          { leaveType: 'annual', daysPerYear: 18, whenUsedUp: 'block', carryOverMaxHours: 0, maxDaysPerMonth: 1 },
          { leaveType: 'personal', daysPerYear: null, whenUsedUp: 'block', carryOverMaxHours: 0, maxDaysPerMonth: 2 },
        ],
      })).body;
      expect(saved).toMatchObject({ mode: 'total', total: { daysPerYear: 3, whenUsedUp: 'block' } });
      expect(saved.allowances.find((x: any) => x.leaveType === 'personal').daysPerYear).toBeNull();
      const t1 = await addEmployee('TT1', { hiredOn: '2020-01-01' });
      const bal = async () => (await get('/api/leave/balance?date=2027-05-03', t1.token)).body;
      const b0 = await bal();
      const perDay = b0.hoursPerDay;
      expect(b0.mode).toBe('total');
      expect(b0.types.map((x: any) => x.leaveType)).toEqual(['annual', 'sick', 'special', 'personal']);
      expect(b0.total.totalHours).toBeCloseTo(3 * perDay, 1);
      // annual 1 day + sick 1 day cut the same total
      expect((await post('/api/leave', t1.token, { leaveType: 'annual', startDate: '2027-05-03', endDate: '2027-05-03' })).status).toBe(201);
      expect((await post('/api/leave', t1.token, { leaveType: 'sick', startDate: '2027-05-04', endDate: '2027-05-04' })).status).toBe(201);
      const b1 = await bal();
      expect(b1.total.leftHours).toBeCloseTo(perDay, 1);
      expect(b1.types[0].usedHours + b1.types[0].pendingHours).toBeCloseTo(perDay, 1);
      expect(b1.types[1].usedHours + b1.types[1].pendingHours).toBeCloseTo(perDay, 1);
      // the annual monthly limit (1 day) still applies; special leave would go over the total
      expect((await post('/api/leave', t1.token, { leaveType: 'annual', startDate: '2027-05-05', endDate: '2027-05-05' })).body.code).toBe('MONTHLY_LIMIT');
      expect((await post('/api/leave', t1.token, { leaveType: 'special', startDate: '2027-05-05', endDate: '2027-05-06' })).body.code).toBe('LEAVE_BALANCE');
      expect((await post('/api/leave', t1.token, { leaveType: 'personal', startDate: '2027-05-05', endDate: '2027-05-05' })).status).toBe(201);
      expect((await bal()).total.leftHours).toBeCloseTo(0, 1);
      // back to option 1: the days per type were kept
      const back = (await put('/api/leave/policy', admin, { mode: 'per_type', yearStart: 'calendar', prorateNewStaff: true, allowances: saved.allowances })).body;
      expect(back).toMatchObject({ mode: 'per_type', total: { daysPerYear: 3 } });
      expect((await bal()).types.map((x: any) => x.leaveType)).toEqual(['annual']);
      await put('/api/leave/policy', admin, { yearStart: 'calendar', prorateNewStaff: true, allowances: [] });
    });

    it('monthly limit per leave type: at most N days a month (approved + waiting), a request across two months counts in each', async () => {
      await put('/api/leave/policy', admin, {
        yearStart: 'calendar', prorateNewStaff: true,
        allowances: [{ leaveType: 'sick', daysPerYear: 30, whenUsedUp: 'block', carryOverMaxHours: 0, maxDaysPerMonth: 2 }],
      });
      expect((await get('/api/leave/policy', admin)).body.allowances[0].maxDaysPerMonth).toBe(2);
      expect((await put('/api/leave/policy', admin, { yearStart: 'calendar', prorateNewStaff: true, allowances: [{ leaveType: 'sick', daysPerYear: 30, whenUsedUp: 'block', maxDaysPerMonth: 40 }] })).status).toBe(400);
      const ml = await addEmployee('ML1', { hiredOn: '2020-01-01' });
      // Monday 2027-06-07 and Tuesday 2027-06-08: 2 days in June = the limit
      expect((await post('/api/leave', ml.token, { leaveType: 'sick', startDate: '2027-06-07', endDate: '2027-06-08' })).status).toBe(201);
      const b = (await get('/api/leave/balance?date=2027-06-15', ml.token)).body;
      expect(b.month).toBe('2027-06');
      expect(b.types[0]).toMatchObject({ maxDaysPerMonth: 2, monthUsedDays: 2 });
      // a third day in June is refused, even a half day
      const third = await post('/api/leave', ml.token, { leaveType: 'sick', startDate: '2027-06-14', endDate: '2027-06-14', halfDay: true });
      expect(third.body).toMatchObject({ code: 'MONTHLY_LIMIT', details: { month: '2027-06', takenDays: 2, needDays: 0.5 } });
      // Wed 30 June - Fri 2 July: 1 day in June (over) -> refused; 1 July - 2 July only: fine
      expect((await post('/api/leave', ml.token, { leaveType: 'sick', startDate: '2027-06-30', endDate: '2027-07-02' })).body.code).toBe('MONTHLY_LIMIT');
      expect((await post('/api/leave', ml.token, { leaveType: 'sick', startDate: '2027-07-01', endDate: '2027-07-02' })).status).toBe(201);
      await put('/api/leave/policy', admin, { yearStart: 'calendar', prorateNewStaff: true, allowances: [] });
    });

    it('department minimum staff at work: annual / special leave below it is refused; sick leave is not', async () => {
      const dep = (await post('/api/departments', admin, { name: 'Min Staff Dept' })).body;
      expect((await put(`/api/leave/min-staff/${dep.id}`, emp.E1.token, { minStaffAtWork: 2 })).status).toBe(403);
      expect((await put(`/api/leave/min-staff/${dep.id}`, admin, { minStaffAtWork: 2 })).body.minStaffAtWork).toBe(2);
      expect((await get('/api/departments', admin)).body.find((d: any) => d.id === dep.id).minStaffAtWork).toBe(2);
      const a1 = await addEmployee('MS1', { departmentId: dep.id });
      const a2 = await addEmployee('MS2', { departmentId: dep.id });
      await addEmployee('MS3', { departmentId: dep.id });
      // 3 staff, at least 2 at work: one person off on Mon 2027-08-02 is fine
      expect((await post('/api/leave', a1.token, { leaveType: 'annual', startDate: '2027-08-02', endDate: '2027-08-03' })).status).toBe(201);
      const st = (await get('/api/leave/staffing?start=2027-08-02&end=2027-08-04', a2.token)).body;
      expect(st).toMatchObject({ department: 'Min Staff Dept', minStaffAtWork: 2, total: 3 });
      expect(st.days.map((d: any) => [d.date, d.alreadyAway, d.ok])).toEqual([['2027-08-02', 1, false], ['2027-08-03', 1, false], ['2027-08-04', 0, true]]);
      // a second person on the same day: refused for annual / special, allowed for sick
      const refused = await post('/api/leave', a2.token, { leaveType: 'special', startDate: '2027-08-03', endDate: '2027-08-04' });
      expect(refused.body).toMatchObject({ code: 'DEPT_MIN_STAFF', details: { date: '2027-08-03', alreadyAway: 1, total: 3 } });
      expect((await post('/api/leave', a2.token, { leaveType: 'annual', startDate: '2027-08-04', endDate: '2027-08-04' })).status).toBe(201);
      expect((await post('/api/leave', a2.token, { leaveType: 'sick', startDate: '2027-08-02', endDate: '2027-08-02' })).status).toBe(201);
      // no rule: no limit
      await put(`/api/leave/min-staff/${dep.id}`, admin, { minStaffAtWork: null });
      expect((await get('/api/leave/staffing?start=2027-08-02&end=2027-08-02', a2.token)).body).toEqual({});
    });

    it('top-level positions: their leave goes to the special approvers, not the department approver', async () => {
      const dep = (await post('/api/departments', admin, { name: 'Ops Top' })).body;
      const director = (await post('/api/positions', admin, { name: 'Director Top' })).body;
      const clerk = (await post('/api/positions', admin, { name: 'Clerk Top' })).body;
      expect((await put(`/api/leave/position-levels/${director.id}`, emp.E1.token, { level: 'top' })).status).toBe(403);
      expect((await put(`/api/leave/position-levels/${director.id}`, admin, { level: 'boss' })).status).toBe(400);
      expect((await put(`/api/leave/position-levels/${director.id}`, admin, { level: 'top' })).body.level).toBe('top');
      expect((await get('/api/positions', admin)).body.find((p: any) => p.id === director.id).level).toBe('top');

      const deptApprover = await addEmployee('TL1', { departmentId: dep.id, positionId: clerk.id });
      const head = await addEmployee('TL2', { departmentId: dep.id, positionId: director.id });
      const worker = await addEmployee('TL3', { departmentId: dep.id, positionId: clerk.id });
      const ceo = await addEmployee('TL4', { positionId: director.id });
      const ceo2 = await addEmployee('TL5', { positionId: director.id });
      await put(`/api/leave/approvers/${dep.id}`, admin, { employeeIds: [deptApprover.id] });
      expect((await put('/api/leave/top-approvers', worker.token, { employeeIds: [ceo.id] })).status).toBe(403);
      expect((await put('/api/leave/top-approvers', admin, { employeeIds: [ceo.id, ceo2.id] })).body.map((a: any) => a.id).sort()).toEqual([ceo.id, ceo2.id].sort());

      const ask = (t: string, d: string) => post('/api/leave', t, { leaveType: 'annual', startDate: d, endDate: d });
      const headLeave = (await ask(head.token, '2027-04-05')).body;
      const workerLeave = (await ask(worker.token, '2027-04-06')).body;
      const ceoLeave = (await ask(ceo.token, '2027-04-07')).body;

      // department approver: only the staff-level worker
      expect((await get('/api/leave/approvals', deptApprover.token)).body.map((l: any) => l.id)).toEqual([workerLeave.id]);
      expect((await post(`/api/leave/approvals/${headLeave.id}/approve`, deptApprover.token)).status).toBe(404);
      // approvers may read the balance of people whose leave they decide, not of others
      expect((await get(`/api/leave/balance?employeeId=${worker.id}`, deptApprover.token)).status).toBe(200);
      expect((await get(`/api/leave/balance?employeeId=${head.id}`, deptApprover.token)).status).toBe(403);
      expect((await get(`/api/leave/balance?employeeId=${worker.id}`, ceo.token)).status).toBe(403);
      // top-level approver: the head of department, and the other top approver's leave, not staff-level people
      const ceoSees = (await get('/api/leave/approvals', ceo.token)).body;
      expect(ceoSees.map((l: any) => l.id)).toEqual([headLeave.id]);
      expect(ceoSees[0]).toMatchObject({ topLevel: true, position: 'Director Top', department: 'Ops Top' });
      expect((await get('/api/leave/approvals/summary', ceo.token)).body).toMatchObject({ isApprover: true, topLevel: true, pending: 1, departments: [] });
      expect((await post(`/api/leave/approvals/${workerLeave.id}/approve`, ceo.token)).status).toBe(404);
      expect((await post(`/api/leave/approvals/${ceoLeave.id}/approve`, ceo.token)).body.code).toBe('OWN_REQUEST');
      expect((await get('/api/leave/approvals', ceo2.token)).body.map((l: any) => l.id).sort()).toEqual([headLeave.id, ceoLeave.id].sort());

      expect((await post(`/api/leave/approvals/${headLeave.id}/approve`, ceo.token)).body.status).toBe('approved');
      expect((await post(`/api/leave/approvals/${ceoLeave.id}/approve`, ceo2.token)).body.status).toBe('approved');
      expect((await post(`/api/leave/approvals/${workerLeave.id}/approve`, deptApprover.token)).body.status).toBe('approved');

      // back to Staff level: the head's next request goes to the department approver again
      await put(`/api/leave/position-levels/${director.id}`, admin, { level: 'staff' });
      const next = (await ask(head.token, '2027-04-12')).body;
      expect((await get('/api/leave/approvals', deptApprover.token)).body.map((l: any) => l.id)).toEqual([next.id]);
      expect((await get('/api/leave/approvals', ceo.token)).body).toEqual([]);
      await put('/api/leave/top-approvers', admin, { employeeIds: [] });
      expect((await get('/api/leave/approvals/summary', ceo.token)).body.isApprover).toBe(false);
    });

    it('Log in with Telegram button: connected accounts sign in; unknown, forged or old data are refused', async () => {
      const { signTelegramLogin } = await import('../src/common/telegram-login-widget');
      const TOKEN = '7000001:TEST-bot-token'; // set as the staff bot token by the Telegram Mini App test
      expect((await (http() as any).get('/api/auth/telegram/login-config')).body.botUsername).toBeTruthy();
      const e = await addEmployee('TGW1');
      await pool.query('UPDATE users SET telegram_user_id = 4242 WHERE employee_id = $1', [e.id]);
      const widget = (id: number, ageSeconds = 30, token = TOKEN) => {
        const f = { id, first_name: 'Dara', username: 'dara_tg', auth_date: Math.floor(Date.now() / 1000) - ageSeconds };
        return { ...f, hash: signTelegramLogin(f, token) };
      };
      const ok = await (http() as any).post('/api/auth/telegram/widget').send(widget(4242));
      expect(ok.status).toBe(200);
      expect(ok.body.user.employee.id).toBe(e.id);
      expect(String(ok.headers['set-cookie'])).toContain('qra_rt');
      expect((await get('/api/attendance/today', ok.body.accessToken)).status).toBe(200);
      // the same confirmation cannot sign in twice
      const once = widget(4242, 10);
      expect((await (http() as any).post('/api/auth/telegram/widget').send(once)).status).toBe(200);
      expect((await (http() as any).post('/api/auth/telegram/widget').send(once)).body.code).toBe('TELEGRAM_USED');
      expect((await (http() as any).post('/api/auth/telegram/widget').send(widget(5151))).body.code).toBe('TELEGRAM_NOT_LINKED');
      expect((await (http() as any).post('/api/auth/telegram/widget').send(widget(4242, 30, '1:other'))).body.code).toBe('TELEGRAM_INVALID');
      expect((await (http() as any).post('/api/auth/telegram/widget').send(widget(4242, 7200))).body.code).toBe('TELEGRAM_INVALID');
      expect((await (http() as any).post('/api/auth/telegram/widget').send({ ...widget(4242), extra: 1 })).status).toBe(400);
      // HR sees who connected Telegram
      const row = (await get('/api/employees?search=TGW1', admin)).body.items[0];
      expect(row.telegram).toEqual({ username: 'dara_tg' });
      // a disabled account cannot sign in with Telegram either
      await pool.query(`UPDATE users SET status = 'disabled' WHERE employee_id = $1`, [e.id]);
      expect((await (http() as any).post('/api/auth/telegram/widget').send(widget(4242, 50))).body.code).toBe('ACCOUNT_DISABLED');
    });

    it('leave rules: annual 2 working days ahead, maternity 90 / paternity 7 days, leave by hours', async () => {
      const mom = await addEmployee('LR1');
      const dad = await addEmployee('LR2');
      const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
      // off unless the company chooses it
      expect((await get('/api/leave/rules', mom.token)).body).toMatchObject({ annualNoticeWorkdays: 0, annualEarliest: null, annualWholeDays: false });
      const half = await post('/api/leave', dad.token, { leaveType: 'annual', startDate: shiftDays(today, -7), endDate: shiftDays(today, -7), halfDay: true });
      expect(half.status === 201 || half.body.code === 'NO_WORKING_DAYS').toBe(true);
      await put('/api/settings/attendance-rules', admin, { annualNoticeDays: 2, annualWholeDays: true });
      const rules = (await get('/api/leave/rules', mom.token)).body;
      // today + 2 days, Saturday and Sunday not counted (Friday -> Tuesday, Thursday -> Monday, Monday -> Wednesday)
      const weekday = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
      let earliest = today;
      for (let n = 0; n < 2; ) { earliest = shiftDays(earliest, 1); if (weekday(earliest) <= 5) n++; }
      expect(rules).toMatchObject({ annualNoticeWorkdays: 2, annualEarliest: earliest, maternityDays: 90, paternityDays: 7 });
      expect(weekday(rules.annualEarliest)).toBeLessThanOrEqual(5);

      const tooSoon = await post('/api/leave', mom.token, { leaveType: 'annual', startDate: shiftDays(earliest, -1), endDate: shiftDays(earliest, -1) });
      expect(tooSoon.body).toMatchObject({ code: 'ANNUAL_NOTICE', details: { earliest } });
      // annual leave is whole days only
      expect((await post('/api/leave', mom.token, { leaveType: 'annual', startDate: earliest, endDate: earliest, halfDay: true })).body.code).toBe('BAD_RANGE');
      expect((await post('/api/leave', mom.token, { leaveType: 'annual', startDate: earliest, endDate: earliest, startTime: '09:00', endTime: '10:00' })).body.code).toBe('BAD_RANGE');
      expect((await post('/api/leave', mom.token, { leaveType: 'annual', startDate: earliest, endDate: earliest })).body.status).toBe('pending');
      // HR entering it for someone is not limited
      expect((await post('/api/leave', admin, { employeeId: dad.id, leaveType: 'annual', startDate: today, endDate: today })).status).toBe(201);

      // maternity 90 / paternity 7 calendar days: the end date follows from the start date
      const m = (await post('/api/leave', mom.token, { leaveType: 'maternity', startDate: '2027-06-01', endDate: '2027-06-01' })).body;
      expect(m).toMatchObject({ leaveType: 'maternity', startDate: '2027-06-01', endDate: '2027-08-29', days: 90 });
      const pat = (await post('/api/leave', dad.token, { leaveType: 'paternity', startDate: '2027-06-01', endDate: '2027-07-30' })).body;
      expect(pat).toMatchObject({ leaveType: 'paternity', endDate: '2027-06-07', days: 7 });
      expect((await post('/api/leave', dad.token, { leaveType: 'paternity', startDate: '2027-07-01', endDate: '2027-07-01', startTime: '09:00', endTime: '10:00' })).body.code).toBe('BAD_RANGE');

      // leave by hours: one day, a time range; two by-hours leaves on one day only if they do not overlap
      const h = (await post('/api/leave', dad.token, { leaveType: 'special', startDate: '2027-09-06', endDate: '2027-09-09', startTime: '09:00', endTime: '11:00' })).body;
      expect(h).toMatchObject({ startDate: '2027-09-06', endDate: '2027-09-06', startTime: '09:00', endTime: '11:00', hours: 2 });
      expect(h.days).toBeGreaterThan(0);
      expect(h.days).toBeLessThan(1);
      expect((await post('/api/leave', dad.token, { leaveType: 'special', startDate: '2027-09-06', endDate: '2027-09-06', startTime: '10:00', endTime: '12:00' })).body.code).toBe('LEAVE_OVERLAP');
      expect((await post('/api/leave', dad.token, { leaveType: 'special', startDate: '2027-09-06', endDate: '2027-09-06', startTime: '14:00', endTime: '15:30' })).body.hours).toBe(1.5);
      expect((await post('/api/leave', dad.token, { leaveType: 'sick', startDate: '2027-09-06', endDate: '2027-09-06' })).body.code).toBe('LEAVE_OVERLAP');
      expect((await post('/api/leave', dad.token, { leaveType: 'special', startDate: '2027-09-07', endDate: '2027-09-07', startTime: '11:00', endTime: '10:00' })).body.code).toBe('BAD_TIME');
      expect((await post('/api/leave', dad.token, { leaveType: 'special', startDate: '2027-09-07', endDate: '2027-09-07', startTime: '9:00', endTime: '10:00' })).status).toBe(400);

      await put('/api/settings/attendance-rules', admin, { annualNoticeDays: 0, annualWholeDays: false });

      // once approved, the day shows the hours (not a full leave day)
      const todayHours = (await post('/api/leave', mom.token, { leaveType: 'special', startDate: today, endDate: today, startTime: '09:00', endTime: '11:00' })).body;
      expect((await post(`/api/leave/${todayHours.id}/approve`, admin)).body.status).toBe('approved');
      const day = (await get(`/api/attendance/history?employeeId=${mom.id}&from=${today}&to=${today}`, admin)).body.days[0];
      expect(day).toMatchObject({ leaveHours: 2, leaveType: 'special' });
      expect(day.status).not.toBe('leave');
      expect(day.flags).toContain('hourly_leave');
    });

    it('Manager-level positions approve staff of their own department; their own leave goes to the top-level approvers', async () => {
      const tech = (await post('/api/departments', admin, { name: 'Tech Mgr' })).body;
      const sales = (await post('/api/departments', admin, { name: 'Sales Mgr' })).body;
      const chiefPos = (await post('/api/positions', admin, { name: 'Chief Mgr' })).body;
      const officerPos = (await post('/api/positions', admin, { name: 'Officer Mgr' })).body;
      const ceoPos = (await post('/api/positions', admin, { name: 'CEO Mgr' })).body;
      expect((await put(`/api/leave/position-levels/${chiefPos.id}`, admin, { level: 'manager' })).body.level).toBe('manager');
      await put(`/api/leave/position-levels/${ceoPos.id}`, admin, { level: 'top' });

      const chief = await addEmployee('MG1', { departmentId: tech.id, positionId: chiefPos.id });
      const officer = await addEmployee('MG2', { departmentId: tech.id, positionId: officerPos.id });
      const salesOfficer = await addEmployee('MG3', { departmentId: sales.id, positionId: officerPos.id });
      const salesChief = await addEmployee('MG4', { departmentId: sales.id, positionId: chiefPos.id });
      const ceo = await addEmployee('MG5', { positionId: ceoPos.id });
      await put('/api/leave/top-approvers', admin, { employeeIds: [ceo.id] });
      expect((await get('/api/leave/department-managers', admin)).body[tech.id].map((m: any) => m.id)).toEqual([chief.id]);

      // managers still scan like staff (not "no scan")
      expect((await get('/api/attendance/today', chief.token)).body.noScan).toBe(false);
      expect((await get('/api/leave/approvals/summary', chief.token)).body).toMatchObject({ isApprover: true, departments: ['Tech Mgr'], topLevel: false });

      const ask = (t: string, d: string) => post('/api/leave', t, { leaveType: 'annual', startDate: d, endDate: d });
      const officerLeave = (await ask(officer.token, '2027-05-03')).body;
      const salesLeave = (await ask(salesOfficer.token, '2027-05-04')).body;
      const chiefLeave = (await ask(chief.token, '2027-05-05')).body;

      // the Tech chief sees only Tech staff; not Sales, not their own
      expect((await get('/api/leave/approvals', chief.token)).body.map((l: any) => l.id)).toEqual([officerLeave.id]);
      expect((await post(`/api/leave/approvals/${salesLeave.id}/approve`, chief.token)).status).toBe(404);
      expect((await post(`/api/leave/approvals/${chiefLeave.id}/approve`, chief.token)).status).toBe(404);
      // another department's manager cannot decide it either; the CEO gets the manager's leave
      expect((await post(`/api/leave/approvals/${chiefLeave.id}/approve`, salesChief.token)).status).toBe(404);
      const ceoList = (await get('/api/leave/approvals', ceo.token)).body;
      expect(ceoList.map((l: any) => l.id)).toEqual([chiefLeave.id]);
      expect(ceoList[0].level).toBe('manager');

      expect((await post(`/api/leave/approvals/${officerLeave.id}/approve`, chief.token)).body.status).toBe('approved');
      expect((await post(`/api/leave/approvals/${salesLeave.id}/approve`, salesChief.token)).body.status).toBe('approved');
      expect((await post(`/api/leave/approvals/${chiefLeave.id}/approve`, ceo.token)).body.status).toBe('approved');

      // back to Staff: no Approvals button any more
      await put(`/api/leave/position-levels/${chiefPos.id}`, admin, { level: 'staff' });
      expect((await get('/api/leave/approvals/summary', chief.token)).body.isApprover).toBe(false);
      await put('/api/leave/top-approvers', admin, { employeeIds: [] });
    });

    it('top management (Top-level position) does not need to scan: present, never late or absent', async () => {
      const ceoPos = (await post('/api/positions', admin, { name: 'CEO NoScan' })).body;
      await put(`/api/leave/position-levels/${ceoPos.id}`, admin, { level: 'top' });
      const boss = await addEmployee('NS1', { positionId: ceoPos.id });
      const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
      const yesterday = shiftDays(today, -1);

      // never scanned: present (no scan), not absent
      const live = (await get(`/api/attendance/live?date=${yesterday}`, admin)).body;
      const row = live.rows.find((r: any) => r.employeeId === boss.id || r.employee?.id === boss.id || r.id === boss.id);
      expect(row).toBeTruthy();
      expect(row.status ?? row.summary?.status).toBe('present');
      expect(JSON.stringify(row)).toContain('no_scan');
      expect((await get('/api/attendance/today', boss.token)).body.noScan).toBe(true);

      // a fingerprint punch late in the day: kept, but never late
      const key = (await post('/api/integrations/keys', admin, { name: 'NS bridge' })).body.key;
      const punch = await (http() as any).post('/api/integrations/punches').set('x-api-key', key)
        .send({ punches: [{ employeeCode: 'NS1', time: `${yesterday}T23:00:00+07:00`, externalId: 'NS1:late', type: 'check_in' }] });
      expect(punch.body.results[0]).toMatchObject({ result: 'created', status: 'on_time' });
      const hist = (await get(`/api/attendance/history?employeeId=${boss.id}&from=${yesterday}&to=${yesterday}`, admin)).body;
      expect(hist.days[0]).toMatchObject({ status: 'present', lateMinutes: 0, flags: ['no_scan'] });
      expect(hist.days[0].records[0]).toMatchObject({ status: 'on_time', source: 'zkteco' });
      expect(hist.totals).toMatchObject({ present: 1, late: 0, absent: 0 });

      // back to Staff level: the same day without a scan would be absent again
      await put(`/api/leave/position-levels/${ceoPos.id}`, admin, { level: 'staff' });
      expect((await get('/api/attendance/today', boss.token)).body.noScan).toBe(false);
    });

    it('employee photo: upload (only real images), shown in the profile, then removed', async () => {
      const id = emp.E1.id;
      const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a9690000000049454e44ae426082', 'hex');
      const up = await (http() as any).post(`/api/employees/${id}/photo`).set(auth(admin)).attach('file', png, { filename: 'face.png', contentType: 'image/png' });
      expect(up.status).toBe(201);
      expect(up.body.profilePhoto).toMatch(/^\/uploads\/photo-[\w-]+\.png$/);
      expect((await get(`/api/employees/${id}`, admin)).body.profilePhoto).toBe(up.body.profilePhoto);
      expect((await get('/api/auth/me', emp.E1.token)).body.employee.photo).toBe(up.body.profilePhoto);
      const fake = await (http() as any).post(`/api/employees/${id}/photo`).set(auth(admin)).attach('file', Buffer.from('not an image'), { filename: 'x.png', contentType: 'image/png' });
      expect(fake.body.code).toBe('BAD_FILE_TYPE');
      expect((await (http() as any).delete(`/api/employees/${id}/photo`).set(auth(emp.E1.token))).status).toBe(403);
      expect((await (http() as any).delete(`/api/employees/${id}/photo`).set(auth(admin))).body).toEqual({ profilePhoto: null });
      expect((await get(`/api/employees/${id}`, admin)).body.profilePhoto).toBeNull();
    });

    it('department leave approvers approve their department in the staff app (not their own, not other departments)', async () => {
      const ops = (await post('/api/departments', admin, { name: 'Ops Approve' })).body;
      const tech = (await post('/api/departments', admin, { name: 'Tech Approve' })).body;
      const boss = await addEmployee('AP1', { departmentId: ops.id });
      const staff = await addEmployee('AP2', { departmentId: ops.id });
      const other = await addEmployee('AP3', { departmentId: tech.id });

      // only admins / HR assign approvers
      expect((await put(`/api/leave/approvers/${ops.id}`, staff.token, { employeeIds: [staff.id] })).status).toBe(403);
      const set = await put(`/api/leave/approvers/${ops.id}`, admin, { employeeIds: [boss.id] });
      expect(set.status).toBe(200);
      expect(set.body.map((a: any) => a.id)).toEqual([boss.id]);
      expect((await get('/api/leave/approvers', admin)).body[ops.id].map((a: any) => a.id)).toEqual([boss.id]);
      expect((await get('/api/leave/approvals/summary', staff.token)).body).toMatchObject({ isApprover: false, pending: 0 });

      const leave = (t: string, start: string) => post('/api/leave', t, { leaveType: 'annual', startDate: start, endDate: start, reason: 'test' });
      const mine = (await leave(staff.token, '2027-03-01')).body;
      const otherDept = (await leave(other.token, '2027-03-02')).body;
      const own = (await leave(boss.token, '2027-03-03')).body;
      expect(mine.status).toBe('pending');

      const sum = (await get('/api/leave/approvals/summary', boss.token)).body;
      expect(sum).toMatchObject({ isApprover: true, pending: 1, departments: ['Ops Approve'] });
      const pending = (await get('/api/leave/approvals', boss.token)).body;
      expect(pending.map((l: any) => l.id)).toEqual([mine.id]); // not the other department, not their own

      expect((await post(`/api/leave/approvals/${otherDept.id}/approve`, boss.token)).status).toBe(404);
      expect((await post(`/api/leave/approvals/${own.id}/approve`, boss.token)).body.code).toBe('OWN_REQUEST');
      expect((await post(`/api/leave/approvals/${mine.id}/approve`, staff.token)).body.code).toBe('NOT_APPROVER');

      const ok = await post(`/api/leave/approvals/${mine.id}/approve`, boss.token, { note: 'Enjoy' });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ status: 'approved', reviewNote: 'Enjoy', approvedBy: 'Employee AP1' });
      expect((await post(`/api/leave/approvals/${mine.id}/reject`, boss.token)).body.code).toBe('ALREADY_REVIEWED');
      expect((await get('/api/leave/approvals?status=done', boss.token)).body.map((l: any) => l.id)).toEqual([mine.id]);
      expect((await get('/api/leave', staff.token)).body.find((l: any) => l.id === mine.id).status).toBe('approved');

      // HR / admins can still decide any request
      expect((await post(`/api/leave/${otherDept.id}/approve`, admin)).body.status).toBe('approved');
      expect((await post(`/api/leave/${own.id}/reject`, admin, { note: 'Busy month' })).body.status).toBe('rejected');

      // removing the approver hides the Approvals button again
      expect((await put(`/api/leave/approvers/${ops.id}`, admin, { employeeIds: [] })).body).toEqual([]);
      expect((await get('/api/leave/approvals/summary', boss.token)).body.isApprover).toBe(false);
      expect((await put(`/api/leave/approvers/${ops.id}`, admin, { employeeIds: ['00000000-0000-4000-8000-000000000000'] })).body.code).toBe('BAD_EMPLOYEE');
    });

    it('integrations: ZKTeco punches land in the same table, idempotently', async () => {
      const key = (await post('/api/integrations/keys', admin, { name: 'ZK bridge' })).body.key;
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const body = { punches: [
        { employeeCode: 'E4', time: `${yesterday}T08:01:00+07:00`, externalId: 'ZK1:1', method: 'fingerprint' },
        { employeeCode: 'E4', time: `${yesterday}T17:02:00+07:00`, externalId: 'ZK1:2', method: 'face' },
        { employeeCode: 'NOPE', time: `${yesterday}T08:00:00+07:00`, externalId: 'ZK1:3' },
      ] };
      const r1 = await (http() as any).post('/api/integrations/punches').set('x-api-key', key).send(body);
      expect(r1.body.created).toBe(2);
      expect(r1.body.results.map((r: any) => r.type ?? r.result)).toEqual(['check_in', 'check_out', 'unknown_employee']);
      const r2 = await (http() as any).post('/api/integrations/punches').set('x-api-key', key).send(body);
      expect(r2.body.created).toBe(0);
      expect((await (http() as any).post('/api/integrations/punches').set('x-api-key', 'qra_wrong').send(body)).status).toBe(401);
    });

    it('integrations: fingerprint ID 16 matches employee 016 (leading zeros), but not when two employees could match', async () => {
      const key = (await post('/api/integrations/keys', admin, { name: 'ZK zeros' })).body.key;
      expect((await post('/api/employees', admin, { employeeCode: '016', name: 'Zero Lead', password: PASSWORD })).status).toBe(201);
      const day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
      const send = (code: string, id: string) => (http() as any).post('/api/integrations/punches').set('x-api-key', key)
        .send({ punches: [{ employeeCode: code, time: `${day}T08:00:00+07:00`, externalId: id }] });
      expect((await send('16', 'Z:16')).body.results[0].result).toBe('created');
      expect((await send('0016', 'Z:0016')).body.results[0].result).toBe('created');
      expect((await pool.query(`SELECT count(*)::int AS n FROM attendance a JOIN employees e ON e.id = a.employee_id WHERE e.employee_code = '016' AND a.source = 'zkteco'`)).rows[0].n).toBe(2);
      // "16" and "016" both exist: the exact one wins; "0016" is ambiguous and is not guessed.
      expect((await post('/api/employees', admin, { employeeCode: '16', name: 'Exact Sixteen', password: PASSWORD })).status).toBe(201);
      expect((await send('16', 'Z:16b')).body.results[0].result).toBe('created');
      expect((await pool.query(`SELECT count(*)::int AS n FROM attendance a JOIN employees e ON e.id = a.employee_id WHERE e.employee_code = '16'`)).rows[0].n).toBe(1);
      expect((await send('0016', 'Z:0016b')).body.results[0].result).toBe('unknown_employee');
    });

    it('integrations: API key permissions; a "read" key reads data but never changes it', async () => {
      const keyGet = (url: string, key: string) => (http() as any).get(url).set('x-api-key', key);
      const sendOnly = (await post('/api/integrations/keys', admin, { name: 'Bridge (send only)' })).body;
      expect(sendOnly.scopes).toEqual(['punches']);
      const reader = (await post('/api/integrations/keys', admin, { name: 'ERP (read)', scopes: ['read'] })).body;
      expect(reader.scopes).toEqual(['read']);
      expect((await post('/api/integrations/keys', admin, { name: 'x', scopes: ['delete'] })).status).toBe(400);
      expect((await get('/api/integrations/keys', admin)).body.find((k: any) => k.id === reader.id).scopes).toEqual(['read']);

      // read endpoints
      const list = await keyGet('/api/employees', reader.key);
      expect(list.status).toBe(200);
      expect(list.body.items.length).toBeGreaterThan(0);
      expect((await keyGet(`/api/employees/${emp.E1.id}`, reader.key)).status).toBe(200);
      const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
      expect((await keyGet(`/api/attendance/live?date=${today}`, reader.key)).body.counts.total).toBeGreaterThan(0);
      expect((await keyGet('/api/attendance/records', reader.key)).status).toBe(200);
      for (const url of ['/api/branches', '/api/departments', '/api/positions', '/api/schedules', '/api/holidays', '/api/leave', '/api/corrections', '/api/overtime', '/api/companies/current', `/api/reports/daily?date=${today}`]) {
        expect([url, (await keyGet(url, reader.key)).status]).toEqual([url, 200]);
      }
      const csv = await keyGet(`/api/reports/export?type=daily&date=${today}&format=csv`, reader.key);
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toContain('text/csv');

      // never anything else: other endpoints, writes, wrong permission, revoked
      expect((await keyGet('/api/employees/old-accounts', reader.key)).status).toBe(401);
      expect((await keyGet('/api/settings/attendance-rules', reader.key)).status).toBe(401);
      expect((await keyGet('/api/payroll/runs', reader.key)).status).toBe(401);
      expect((await (http() as any).post('/api/employees').set('x-api-key', reader.key).send({ employeeCode: 'HACK', name: 'x' })).status).toBe(401);
      expect((await (http() as any).post('/api/integrations/punches').set('x-api-key', reader.key).send({ punches: [{ employeeCode: 'E1', time: new Date().toISOString(), externalId: 'r1' }] })).body.code).toBe('API_KEY_SCOPE');
      expect((await keyGet('/api/employees', sendOnly.key)).status).toBe(401);
      await post(`/api/integrations/keys/${reader.id}/revoke`, admin);
      expect((await keyGet('/api/employees', reader.key)).status).toBe(401);
    });

    it('audit log records admin changes', async () => {
      const res = (await get('/api/audit-logs?module=attendance_rules', admin)).body;
      expect(res.total).toBeGreaterThan(0);
    });
  });

  describe('Telegram groups', () => {
    it('admin connects a group through the bot; it gets check-ins, check-outs, leave and fix-scan requests as chosen', async () => {
      const { TelegramService } = await import('../src/modules/core/telegram.service');
      const tg = app.get(TelegramService);
      const root = (await login(http, { login: 'root@test.local', password: PASSWORD })).token;
      await put('/api/platform/settings', root, { telegramAdminBotToken: '7000002:TEST-admin-token', telegramBotToken: '7000001:TEST-bot-token' });
      await pool.query(`UPDATE platform_settings SET telegram_admin_bot_username = 'mysoft_admin_bot', telegram_admin_webhook_secret = 'admin-secret-1234', telegram_admin_setup_at = now()`);
      tg.forgetToken();
      const sentTo = (chat: number) => tg.sent.filter((m) => Number(m.body.chat_id) === chat);
      const settle = () => new Promise((r) => setTimeout(r, 80));

      expect((await get('/api/telegram-groups', admin)).body).toMatchObject({ available: true, botUsername: 'mysoft_admin_bot', groups: [] });
      expect((await get('/api/telegram-groups', emp.E1.token)).status).toBe(403);
      const link = (await post('/api/telegram-groups/connect-link', admin)).body;
      expect(link.url).toMatch(/^https:\/\/t\.me\/mysoft_admin_bot\?startgroup=[A-Za-z0-9_-]{8,}$/);
      const code = link.url.split('startgroup=')[1];
      const hook = (update: any, secret = 'admin-secret-1234') => (http() as any).post('/api/public/telegram/admin-webhook').set('x-telegram-bot-api-secret-token', secret).send(update);
      const groupMsg = (text: string, chatId = -100555) => ({ update_id: 1, message: { message_id: 5, date: 0, chat: { id: chatId, type: 'supergroup', title: 'Acme attendance' }, from: { id: 900, first_name: 'Ann' }, text } });

      // Telegram adds the bot to the chosen group and posts /start <code> there
      tg.sent.length = 0;
      expect((await hook(groupMsg(`/start@mysoft_admin_bot ${code}`))).status).toBe(200);
      let groups = (await get('/api/telegram-groups', admin)).body.groups;
      expect(groups).toEqual([expect.objectContaining({ title: 'Acme attendance', active: true, lang: 'km', branchId: null, events: ['check_in', 'check_out', 'leave', 'correction'] })]);
      expect(sentTo(-100555)[0].body.text).toContain('Acme Co');
      // a code works once; other chatter in the group is ignored
      tg.sent.length = 0;
      await hook(groupMsg(`/connect ${code}`, -100777));
      expect(sentTo(-100777)[0].body.text).toContain('expired');
      expect((await hook(groupMsg('hello everyone'))).status).toBe(200);
      expect((await pool.query('SELECT count(*)::int AS n FROM telegram_groups')).rows[0].n).toBe(1);

      // leave and fix-scan requests from staff are posted, with a button to review them
      tg.sent.length = 0;
      const d = shiftDays(new Date().toISOString().slice(0, 10), 45);
      expect((await post('/api/leave', emp.E1.token, { leaveType: 'annual', startDate: d, endDate: d, reason: 'Trip' })).status).toBe(201);
      const yday = shiftDays(new Date().toISOString().slice(0, 10), -3);
      expect((await post('/api/corrections', emp.E2.token, { workDate: yday, attendanceType: 'check_out', time: '17:05', reason: 'Phone died' })).status).toBe(201);
      await settle();
      const posted = sentTo(-100555).map((m) => m.body);
      expect(posted.find((b) => b.text.includes('សំណើច្បាប់'))?.reply_markup.inline_keyboard[0][0].url).toMatch(/\/admin\/leave$/);
      expect(posted.find((b) => b.text.includes('សំណើកែតម្រូវ'))?.text).toContain('Phone died');

      // English, check-ins only, this branch only: a button check-in is posted, a check-out is not
      const g = groups[0];
      expect((await put(`/api/telegram-groups/${g.id}`, admin, { events: [] })).body.code).toBe('NO_EVENTS');
      await put(`/api/telegram-groups/${g.id}`, admin, { lang: 'en', events: ['check_in'], branchId: branch.id });
      await put('/api/settings/attendance-rules', admin, { allowButtonCheckin: true });
      const e = await addEmployee('GRP1');
      await e.phone.register(http, e.token);
      const button = async (type: string) => {
        const body: any = await e.phone.scanBody(http, e.token, { qrToken: 'BUTTON', type, ...BR, accuracy: 8, confirmEarly: true });
        delete body.qrToken;
        return post('/api/attendance/punch', e.token, body);
      };
      tg.sent.length = 0;
      expect((await button('check_in')).status).toBe(200);
      await settle();
      expect(sentTo(-100555).map((m) => m.body.text)).toEqual([expect.stringMatching(/^🟢 Employee GRP1 \(GRP1\) · Checked in .*\n📍 CAM Phnom Penh/)]);
      await pool.query(`UPDATE attendance SET scan_time = scan_time - interval '10 minutes' WHERE employee_id = $1`, [e.id]);
      tg.sent.length = 0;
      expect((await button('check_out')).status).toBe(200);
      await settle();
      expect(sentTo(-100555)).toHaveLength(0);
      await put('/api/settings/attendance-rules', admin, { allowButtonCheckin: false });

      // Topics: a group admin sends a command inside a topic; staff leave, manager leave and check-ins each go there
      const inTopic = (text: string, thread: number | null, fromId = 900, topicName?: string, extra: object = {}) => {
        const u: any = groupMsg(text);
        u.message.chat.is_forum = true;
        u.message.from.id = fromId;
        if (thread) Object.assign(u.message, { is_topic_message: true, message_thread_id: thread, ...(topicName ? { reply_to_message: { forum_topic_created: { name: topicName } } } : {}) });
        Object.assign(u.message, extra);
        return u;
      };
      const topicsNow = async () => (await get('/api/telegram-groups', admin)).body.groups[0];
      const realTransport = tg.transport;
      const deadThreads = new Map<number, string>();
      tg.transport = async (method, body: any, bot) => {
        if (method === 'getChatMember') return { ok: true, result: { status: body.user_id === 900 ? 'administrator' : 'member' } };
        if (deadThreads.has(body.message_thread_id)) return { ok: false, description: deadThreads.get(body.message_thread_id) };
        return realTransport(method, body, bot);
      };
      await put(`/api/telegram-groups/${g.id}`, admin, { events: ['leave'], branchId: null });
      tg.sent.length = 0;
      await hook(inTopic('/leave_staff@mysoft_admin_bot', 11, 901, 'A')); // not a group admin
      expect(sentTo(-100555)[0].body).toMatchObject({ message_thread_id: 11, text: expect.stringContaining('Only admins') });
      await hook(inTopic('/leave_staff@another_bot', 11, 900, 'A')); // another bot's command
      await hook(inTopic('/leave_staff now', 11, 900, 'A')); // not a command of ours
      expect((await topicsNow()).topics.every((x: any) => x.general || !x.gets.length)).toBe(true);
      tg.sent.length = 0;
      await hook(inTopic('/leave_staff@mysoft_admin_bot', 11, 900, 'Leave A'));
      await hook(inTopic('/leave_manager', 12, 1087968824, undefined, { sender_chat: { id: -100555 } })); // anonymous admin
      await hook(inTopic('/attendance', null)); // General
      expect(sentTo(-100555).map((m) => m.body.message_thread_id ?? null)).toEqual([11, 12, null]);
      const shape = async () => (await topicsNow()).topics.map((x: any) => [x.name, x.gets]);
      const topicId = async (name: string | null) => (await topicsNow()).topics.find((x: any) => x.name === name).id;
      expect((await topicsNow()).events).toEqual(['check_in', 'check_out', 'leave']);
      expect(await shape()).toEqual([['General', ['check_in', 'check_out']], ['A', ['leave_staff']], [null, ['leave_manager']]]);

      const chiefPos = (await post('/api/positions', admin, { name: 'Chief Topic' })).body;
      const bossPos = (await post('/api/positions', admin, { name: 'Boss Topic' })).body;
      await put(`/api/leave/position-levels/${chiefPos.id}`, admin, { level: 'manager' });
      await put(`/api/leave/position-levels/${bossPos.id}`, admin, { level: 'top' });
      const chief = await addEmployee('TOPIC1', { positionId: chiefPos.id });
      const boss = await addEmployee('TOPIC2', { positionId: bossPos.id });
      const clerk = await addEmployee('TOPIC3');
      let day = 70;
      const leaveOf = async (who: { token: string }) => {
        tg.sent.length = 0;
        const on = shiftDays(new Date().toISOString().slice(0, 10), day++);
        expect((await post('/api/leave', who.token, { leaveType: 'sick', startDate: on, endDate: on, reason: 'Topic' })).status).toBe(201);
        await settle();
        return sentTo(-100555).map((m) => m.body.message_thread_id ?? null);
      };
      expect(await leaveOf(clerk)).toEqual([11]);
      expect(await leaveOf(chief)).toEqual([12]);
      expect(await leaveOf(boss)).toEqual([12]);

      // scans from a fingerprint machine are posted in General when fresh; old ones are only saved
      const { key } = (await post('/api/integrations/keys', admin, { name: 'Topic bridge' })).body;
      const machine = (id: string, time: Date) => (http() as any).post('/api/integrations/punches').set('x-api-key', key)
        .send({ punches: [{ employeeCode: 'TOPIC3', time: time.toISOString(), type: 'check_in', externalId: id }] });
      tg.sent.length = 0;
      expect((await machine('topic-old', new Date(Date.now() - 3 * 86400_000))).body.created).toBe(1);
      await settle();
      expect(sentTo(-100555)).toHaveLength(0);
      const fresh = (await machine('topic-new', new Date())).body;
      expect(Object.keys(fresh.results[0]).sort()).toEqual(['externalId', 'result', 'status', 'type']);
      await settle();
      expect(sentTo(-100555).map((m) => [m.body.message_thread_id ?? null, m.body.text.split(' (')[0]])).toEqual([[null, '🟢 Employee TOPIC3']]);
      tg.sent.length = 0;
      await machine('topic-new', new Date()); // the same scan again
      await settle();
      expect(sentTo(-100555)).toHaveLength(0);

      // a test per topic; a closed topic falls back to General, a deleted one is forgotten; "Use General" on the page
      expect((await post(`/api/telegram-groups/${g.id}/test`, admin, { topicId: await topicId(null) })).body).toEqual({ ok: true });
      expect(sentTo(-100555)[0].body).toMatchObject({ message_thread_id: 12, text: expect.stringContaining('managers') });
      deadThreads.set(11, 'Bad Request: TOPIC_CLOSED');
      expect(await leaveOf(clerk)).toEqual([null]);
      expect((await post(`/api/telegram-groups/${g.id}/test`, admin, { topicId: await topicId('A') })).body.code).toBe('TOPIC_UNUSABLE');
      expect((await shape())[1]).toEqual(['A', ['leave_staff']]);
      deadThreads.set(11, 'Bad Request: message thread not found');
      expect(await leaveOf(clerk)).toEqual([null]);
      expect((await topicsNow()).active).toBe(true);
      expect(await shape()).toEqual([['General', ['check_in', 'check_out', 'leave_staff']], [null, ['leave_manager']]]);

      // Names follow Telegram; renaming, adding and removing here is done in Telegram too
      deadThreads.clear();
      const base = `/api/telegram-groups/${g.id}/topics`;
      await hook(inTopic('', 12, 900, undefined, { forum_topic_edited: { name: 'Leave B' } }));
      await hook(inTopic('', 12, 900, undefined, { forum_topic_edited: { icon_custom_emoji_id: '1' } }));
      await hook(inTopic('hi', 12, 901, 'Old name'));
      await hook(inTopic('', 20, 900, undefined, { forum_topic_created: { name: 'News' } }));
      await hook(inTopic('', null, 900, undefined, { forum_topic_edited: { name: 'Main' } }));
      expect(await shape()).toEqual([['Main', ['check_in', 'check_out', 'leave_staff']], ['Leave B', ['leave_manager']], ['News', []]]);
      const answers: Record<string, any> = { createForumTopic: { ok: true, result: { message_thread_id: 30 } } };
      const calls: any[] = [];
      const topicTransport = tg.transport;
      tg.transport = async (method, body: any, bot) => {
        if (!/ForumTopic/.test(method)) return topicTransport(method, body, bot);
        calls.push([method, body.message_thread_id ?? null, body.name ?? null]);
        return answers[method] ?? { ok: true, result: true };
      };
      expect((await put(`${base}/${await topicId('Main')}`, admin, { name: 'General' })).status).toBe(200);
      expect((await put(`${base}/${await topicId('Leave B')}`, admin, { name: '  Managers  ' })).status).toBe(200);
      expect((await post(base, admin, { name: 'Fix scans', gets: ['correction', 'leave_staff'] })).status).toBe(201);
      expect(calls).toEqual([['editGeneralForumTopic', null, 'General'], ['editForumTopic', 12, 'Managers'], ['createForumTopic', null, 'Fix scans']]);
      expect(await shape()).toEqual([['General', ['check_in', 'check_out']], ['Managers', ['leave_manager']], ['News', []], ['Fix scans', ['leave_staff', 'correction']]]);
      expect((await topicsNow()).events).toEqual(['check_in', 'check_out', 'leave', 'correction']);
      expect(await leaveOf(clerk)).toEqual([30]);
      await put(`${base}/${await topicId('News')}`, admin, { take: 'leave_staff' });
      expect(await leaveOf(clerk)).toEqual([20]);
      tg.sent.length = 0;
      expect((await post('/api/corrections', clerk.token, { workDate: shiftDays(new Date().toISOString().slice(0, 10), -2), attendanceType: 'check_out', time: '17:05', reason: 'Topic fix' })).status).toBe(201);
      await settle();
      expect(sentTo(-100555).map((m) => m.body.message_thread_id)).toEqual([30]);
      expect((await post(base, admin, { name: ' ' })).status).toBe(400);
      expect((await post(base, emp.E1.token, { name: 'X' })).status).toBe(403);
      // without the right in Telegram nothing changes here
      for (const m of ['createForumTopic', 'editForumTopic', 'closeForumTopic']) answers[m] = { ok: false, description: 'Bad Request: not enough rights to manage topics' };
      const before = await shape();
      expect((await post(base, admin, { name: 'No' })).body.code).toBe('TOPIC_RIGHTS');
      expect((await put(`${base}/${await topicId('News')}`, admin, { name: 'No' })).body.code).toBe('TOPIC_RIGHTS');
      expect((await (http() as any).delete(`${base}/${await topicId('News')}`).set(auth(admin))).body.code).toBe('TOPIC_RIGHTS');
      expect(await shape()).toEqual(before);
      delete answers.closeForumTopic;
      expect((await (http() as any).delete(`${base}/${await topicId('News')}`).set(auth(admin))).status).toBe(200);
      expect((await (http() as any).delete(`${base}/${await topicId('General')}`).set(auth(admin))).body.code).toBe('GENERAL_TOPIC');
      await hook(inTopic('', 20, 900, undefined, { forum_topic_closed: {} }));
      expect(await leaveOf(clerk)).toEqual([null]);
      expect((await shape()).map((x: any) => x[0])).toEqual(['General', 'Managers', 'Fix scans']);
      // "/topic" only lists a topic
      await hook(inTopic('/topic@mysoft_admin_bot', 40, 900, 'Listed'));
      expect((await shape()).at(-1)).toEqual(['Listed', []]);
      // a topic deleted in Telegram
      answers.editForumTopic = { ok: false, description: 'Bad Request: TOPIC_ID_INVALID' };
      expect((await put(`${base}/${await topicId('Listed')}`, admin, { name: 'Z' })).body.code).toBe('TOPIC_GONE');
      expect((await shape()).map((x: any) => x[0])).not.toContain('Listed');
      tg.transport = topicTransport;
      tg.transport = realTransport;

      // test message; group upgraded to a supergroup is followed; the bot removed from the group switches it off
      tg.sent.length = 0;
      expect((await post(`/api/telegram-groups/${g.id}/test`, admin)).body).toEqual({ ok: true });
      expect(sentTo(-100555)[0].body.text).toContain('Test message');
      await hook({ update_id: 2, message: { message_id: 6, date: 0, chat: { id: -100555, type: 'group', title: 'Acme attendance' }, migrate_to_chat_id: -100999 } });
      await hook({ update_id: 3, my_chat_member: { chat: { id: -100999, type: 'supergroup' }, from: { id: 900 }, date: 0, old_chat_member: { status: 'member' }, new_chat_member: { status: 'kicked', user: { id: 1 } } } });
      groups = (await get('/api/telegram-groups', admin)).body.groups;
      expect(groups[0]).toMatchObject({ active: false, statusNote: 'The bot was removed from the group' });
      // removing it makes the bot leave the group
      tg.sent.length = 0;
      expect((await (http() as any).delete(`/api/telegram-groups/${g.id}`).set(auth(admin))).body.groups).toEqual([]);
      expect(Number(tg.sent.find((m) => m.method === 'leaveChat')?.body.chat_id)).toBe(-100999);
      expect((await hook({}, 'wrong-secret-12345678')).status).toBe(401);
    });
  });
});
