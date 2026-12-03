import { Allowance, allowanceHours, balanceTotal, computeBalance, monthOf, monthsIn, fixedLeave, LeavePolicy, LeaveRow, leaveYear, requestHours } from './leave-balance';

const annual: Allowance = { leaveType: 'annual', daysPerYear: 18, whenUsedUp: 'block', carryOverMaxHours: 24 };
const sick: Allowance = { leaveType: 'sick', daysPerYear: 7, whenUsedUp: 'unpaid', carryOverMaxHours: 0 };
const policy: LeavePolicy = { yearStart: 'calendar', prorateNewStaff: true, allowances: [annual, sick] };
const row = (leaveType: string, startDate: string, days: number, hours: number | null = null, status = 'approved'): LeaveRow => ({ leaveType, status, startDate, days, hours });

describe('leave year', () => {
  it('calendar year, or from hire-date anniversary to the day before the next', () => {
    expect(leaveYear('2026-11-30', 'calendar', '2020-05-10')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(leaveYear('2026-11-30', 'hire_date', '2020-05-10')).toEqual({ from: '2026-05-10', to: '2027-05-09' });
    expect(leaveYear('2026-03-01', 'hire_date', '2020-05-10')).toEqual({ from: '2025-05-10', to: '2026-05-09' });
    expect(leaveYear('2026-03-01', 'hire_date', null)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(leaveYear('2027-03-01', 'hire_date', '2024-02-29')).toEqual({ from: '2027-02-28', to: '2028-02-28' });
  });
});

describe('allowance hours', () => {
  const year = { from: '2026-01-01', to: '2026-12-31' };
  it('full allowance = days x work-day hours', () => {
    expect(allowanceHours(annual, 8, year, 'calendar', true, '2020-01-01')).toBe(144);
    expect(allowanceHours(annual, 7.5, year, 'calendar', true, null)).toBe(135);
  });
  it('pro-rated by the months left when hired during a calendar year (hire month counts)', () => {
    expect(allowanceHours(annual, 8, year, 'calendar', true, '2026-10-15')).toBe(36); // 3 of 12 months
    expect(allowanceHours(annual, 8, year, 'calendar', false, '2026-10-15')).toBe(144);
    expect(allowanceHours(annual, 8, year, 'hire_date', true, '2026-10-15')).toBe(144);
    expect(allowanceHours(annual, 8, year, 'calendar', true, '2027-01-02')).toBe(0);
  });
});

describe('special leave', () => {
  it('has its own balance: it does not cut annual leave', () => {
    const special: Allowance = { leaveType: 'special', daysPerYear: 7, whenUsedUp: 'block', carryOverMaxHours: 0 };
    const b = computeBalance({ ...policy, allowances: [annual, sick, special] }, 8, '2020-01-01', '2026-06-01', [
      row('annual', '2026-03-02', 10),
      row('special', '2026-04-06', 2),
      row('special', '2026-05-04', 1, null, 'pending'),
    ]);
    expect(b.items.map((i) => i.leaveType)).toEqual(['annual', 'sick', 'special']);
    expect(b.items[0]).toMatchObject({ usedHours: 80, pendingHours: 0, leftHours: 88 }); // 144 h + 24 h carried - 80 h
    expect(b.items[2]).toMatchObject({ totalHours: 56, usedHours: 16, pendingHours: 8, leftHours: 32 });
  });
  it('no balance set: no limit, not listed', () => {
    const b = computeBalance(policy, 8, null, '2026-06-01', [row('special', '2026-04-06', 30)]);
    expect(b.items.map((i) => i.leaveType)).toEqual(['annual', 'sick']);
  });
});

describe('months', () => {
  it('splits a period by calendar month', () => {
    expect(monthOf('2027-02-10')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(monthsIn('2027-01-28', '2027-03-02')).toEqual([
      { from: '2027-01-28', to: '2027-01-31' }, { from: '2027-02-01', to: '2027-02-28' }, { from: '2027-03-01', to: '2027-03-02' },
    ]);
    expect(monthsIn('2027-05-03', '2027-05-03')).toEqual([{ from: '2027-05-03', to: '2027-05-03' }]);
  });
});

describe('option 2: one yearly total', () => {
  const totalPolicy: LeavePolicy = {
    ...policy, mode: 'total', total: { daysPerYear: 30, whenUsedUp: 'unpaid', carryOverMaxHours: 0 },
    allowances: [{ leaveType: 'annual', daysPerYear: 18, whenUsedUp: 'block', carryOverMaxHours: 0, maxDaysPerMonth: 2 }],
  };
  it('every annual, sick, special and personal leave cuts the one total', () => {
    const b = computeBalance(totalPolicy, 8, '2020-01-01', '2026-06-01', [
      row('annual', '2026-03-02', 5), row('sick', '2026-04-01', 0.5), row('special', '2026-05-04', 1, null, 'pending'), row('personal', '2026-05-05', 1),
      row('maternity', '2026-02-02', 10),
    ]);
    expect(b.pool).toMatchObject({ totalHours: 240, usedHours: 52, pendingHours: 8, leftHours: 180, whenUsedUp: 'unpaid' });
    expect(b.items.map((i) => [i.leaveType, i.usedHours, i.pendingHours, i.leftHours, i.shared])).toEqual([
      ['annual', 40, 0, 180, true], ['sick', 4, 0, 180, true], ['special', 0, 8, 180, true], ['personal', 8, 0, 180, true],
    ]);
    // each type keeps its own max days per month
    expect(b.items[0].maxDaysPerMonth).toBe(2);
    expect(b.items[1].maxDaysPerMonth).toBeNull();
  });
  it('option 1 ignores types without days per year (monthly limit only)', () => {
    const b = computeBalance({ ...policy, allowances: [annual, { leaveType: 'personal', daysPerYear: null, whenUsedUp: 'block', carryOverMaxHours: 0, maxDaysPerMonth: 2 }] }, 8, null, '2026-06-01', []);
    expect(b.items.map((i) => i.leaveType)).toEqual(['annual']);
    expect(b.pool).toBeNull();
  });
});

describe('total', () => {
  it('adds up the yearly balance, used and remain of annual + sick + special', () => {
    const special: Allowance = { leaveType: 'special', daysPerYear: 7, whenUsedUp: 'block', carryOverMaxHours: 0 };
    const b = computeBalance({ ...policy, allowances: [{ ...annual, carryOverMaxHours: 0 }, sick, special] }, 8, '2020-01-01', '2026-06-01', [
      row('annual', '2026-03-02', 5), row('sick', '2026-04-01', 3), row('special', '2026-05-04', 2, null, 'pending'),
    ]);
    expect(balanceTotal(b.items)).toEqual({ totalHours: 256, usedHours: 64, pendingHours: 16, leftHours: 176 }); // 32 d, 10 d used, 22 d left
  });
});

describe('maternity / paternity', () => {
  const year = { from: '2026-01-01', to: '2026-12-31' };
  it('women 90 days, men 7 days, both when the gender is not set', () => {
    const rows = [{ ...row('maternity', '2026-03-02', 64), endDate: '2026-05-30' }];
    expect(fixedLeave('woman', year, rows)).toEqual([{ leaveType: 'maternity', days: 90, takenDays: 90 }]);
    expect(fixedLeave('man', year, [])).toEqual([{ leaveType: 'paternity', days: 7, takenDays: 0 }]);
    expect(fixedLeave(null, year, []).map((f) => f.leaveType)).toEqual(['maternity', 'paternity']);
  });
});

describe('balance', () => {
  it('full days, half days and hours all cut hours; pending is held', () => {
    expect(requestHours({ days: 0.5, hours: null }, 8)).toBe(4);
    expect(requestHours({ days: 0.25, hours: 2 }, 8)).toBe(2);
    const b = computeBalance(policy, 8, '2020-01-01', '2026-11-30', [
      row('annual', '2026-03-02', 3),
      row('annual', '2026-12-21', 2, null, 'pending'),
      row('sick', '2026-04-01', 0.25, 2),
      row('sick', '2026-04-02', 0.5),
      row('special', '2026-04-03', 1),
    ]);
    expect(b.items.find((i) => i.leaveType === 'annual')).toMatchObject({ allowanceHours: 144, usedHours: 24, pendingHours: 16 });
    expect(b.items.find((i) => i.leaveType === 'sick')).toMatchObject({ totalHours: 56, usedHours: 6, leftHours: 50, carriedHours: 0 });
    expect(b.items.map((i) => i.leaveType)).toEqual(['annual', 'sick']);
  });
  it('carries unused hours of last year, up to the limit, only for staff who worked last year', () => {
    const rows = [row('annual', '2025-06-01', 16)]; // 128 h of 144 used: 16 h unused
    expect(computeBalance(policy, 8, '2020-01-01', '2026-11-30', rows).items[0]).toMatchObject({ carriedHours: 16, totalHours: 160, leftHours: 160 });
    expect(computeBalance(policy, 8, '2020-01-01', '2026-11-30', []).items[0]).toMatchObject({ carriedHours: 24, totalHours: 168 });
    const all = { ...policy, allowances: [{ ...annual, carryOverMaxHours: null }] };
    expect(computeBalance(all, 8, '2020-01-01', '2026-11-30', []).items[0]).toMatchObject({ carriedHours: 144 });
    expect(computeBalance(policy, 8, '2026-02-01', '2026-11-30', []).items[0]).toMatchObject({ carriedHours: 0, allowanceHours: 132 });
    // Hired in October last year: last year's pro-rated 36 h, 24 h carried at most.
    expect(computeBalance(policy, 8, '2025-10-01', '2026-11-30', [row('annual', '2025-11-03', 2)]).items[0]).toMatchObject({ carriedHours: 20 });
  });
  it('nothing is carried from a leave year that ended before the allowance was set up', () => {
    const started = { ...policy, startedOn: '2026-11-30' };
    expect(computeBalance(started, 8, '2020-01-01', '2026-12-01', []).items[0]).toMatchObject({ carriedHours: 0, totalHours: 144 });
    expect(computeBalance(started, 8, '2020-01-01', '2027-01-04', []).items[0]).toMatchObject({ carriedHours: 24 });
  });
  it('a request belongs to the leave year of its start date', () => {
    const b = computeBalance(policy, 8, '2020-01-01', '2027-01-04', [row('annual', '2026-12-30', 4)]);
    expect(b.period).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect(b.items[0]).toMatchObject({ usedHours: 0, carriedHours: 24 });
  });
});
