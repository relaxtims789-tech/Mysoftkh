import { checkPunchTime, evaluatePunch, isEarlyCheckout, punchTimesFor, PunchRules, resolveScanType, Schedule, TodayPunch, validateScanType } from './punch-rules';
import { timeToMinutes } from './time';

const schedule: Schedule = {
  startTime: '08:00', endTime: '17:00', lunchStart: '12:00', lunchEnd: '13:00',
  lateAfterMinutes: 15, graceMinutes: 5, workDays: [1, 2, 3, 4, 5],
};
const rules: PunchRules = { allowLunchScan: true, allowOvertime: true, overtimeMinMinutes: 30 };
const at = (t: string) => timeToMinutes(t);
const punch = (type: TodayPunch['type'], t: string): TodayPunch => ({ type, minutes: at(t), time: new Date(`2026-10-06T${t}:00+07:00`) });
const fmt = (d: Date) => d.toISOString();

describe('evaluatePunch: check-in (spec example: start 08:00, late after 08:15)', () => {
  it.each([
    ['07:55', 'on_time', 0],
    ['08:03', 'on_time', 0],
    ['08:15', 'on_time', 0],
    ['08:16', 'late', 16],
    ['09:30', 'late', 90],
  ])('%s -> %s', (time, status, late) => {
    const r = evaluatePunch('check_in', at(time), schedule, rules, true);
    expect(r.status).toBe(status);
    expect(r.lateMinutes).toBe(late);
  });

  it('08:15:59 is still on time (whole minutes)', () => {
    expect(evaluatePunch('check_in', at('08:15') + 59 / 60, schedule, rules, true).status).toBe('on_time');
  });

  it('a non-working day is an off-day scan', () => {
    expect(evaluatePunch('check_in', at('09:00'), schedule, rules, false).status).toBe('off_day');
  });

  it('no schedule: always on time', () => {
    expect(evaluatePunch('check_in', at('11:00'), null, rules, true)).toEqual({ status: 'on_time', lateMinutes: 0, earlyMinutes: 0, overtimeMinutes: 0 });
  });
});

describe('evaluatePunch: check-out', () => {
  it('within grace is on time', () => {
    expect(evaluatePunch('check_out', at('16:55'), schedule, rules, true).status).toBe('on_time');
  });
  it('before end - grace is early leave', () => {
    const r = evaluatePunch('check_out', at('16:30'), schedule, rules, true);
    expect(r).toMatchObject({ status: 'early_leave', earlyMinutes: 30 });
  });
  it('overtime counts only after the minimum', () => {
    expect(evaluatePunch('check_out', at('17:20'), schedule, rules, true).status).toBe('on_time');
    expect(evaluatePunch('check_out', at('17:45'), schedule, rules, true)).toMatchObject({ status: 'overtime', overtimeMinutes: 45 });
  });
  it('no overtime when the company does not allow it', () => {
    expect(evaluatePunch('check_out', at('19:00'), schedule, { ...rules, allowOvertime: false }, true).status).toBe('on_time');
  });
});

describe('evaluatePunch: lunch', () => {
  it('lunch-in after lunch end + grace is late', () => {
    expect(evaluatePunch('lunch_in', at('13:04'), schedule, rules, true).status).toBe('on_time');
    expect(evaluatePunch('lunch_in', at('13:10'), schedule, rules, true)).toMatchObject({ status: 'late', lateMinutes: 10 });
  });
});

describe('resolveScanType', () => {
  it('first scan of the day is check-in', () => {
    expect(resolveScanType([], at('07:50'), schedule, rules)).toBe('check_in');
  });
  it('around lunch it is lunch-out, then lunch-in', () => {
    const cin = punch('check_in', '07:55');
    expect(resolveScanType([cin], at('12:02'), schedule, rules)).toBe('lunch_out');
    expect(resolveScanType([cin, punch('lunch_out', '12:02')], at('12:58'), schedule, rules)).toBe('lunch_in');
  });
  it('lunch scans off -> check-out', () => {
    expect(resolveScanType([punch('check_in', '07:55')], at('12:02'), schedule, { ...rules, allowLunchScan: false })).toBe('check_out');
  });
  it('in the afternoon it is check-out', () => {
    expect(resolveScanType([punch('check_in', '07:55'), punch('lunch_out', '12:00'), punch('lunch_in', '13:00')], at('17:02'), schedule, rules)).toBe('check_out');
  });
  it('after lunch-out with no lunch-in, a scan after work is check-out', () => {
    expect(resolveScanType([punch('check_in', '07:55'), punch('lunch_out', '12:00')], at('17:10'), schedule, rules)).toBe('check_out');
  });
});

describe('validateScanType', () => {
  it('rejects a second check-in', () => {
    expect(validateScanType('check_in', [punch('check_in', '07:55')], rules, fmt)?.code).toBe('ALREADY_CHECKED_IN');
  });
  it('rejects lunch scans when disabled', () => {
    expect(validateScanType('lunch_out', [punch('check_in', '07:55')], { ...rules, allowLunchScan: false }, fmt)?.code).toBe('LUNCH_SCAN_DISABLED');
  });
  it('rejects lunch-in without lunch-out', () => {
    expect(validateScanType('lunch_in', [punch('check_in', '07:55')], rules, fmt)?.code).toBe('LUNCH_NOT_STARTED');
  });
  it('one check-out a day on the phone; check-outs from fingerprint machines do not block it', () => {
    const out = punch('check_out', '17:00');
    const once = { ...rules, oneCheckOut: true };
    // off (as before): a later check-out replaces the earlier one
    expect(validateScanType('check_out', [punch('check_in', '07:55'), out], rules, fmt)).toBeNull();
    for (const source of [undefined, 'qr', 'button', 'manual', 'correction']) {
      expect(validateScanType('check_out', [punch('check_in', '07:55'), { ...out, source }], once, fmt)?.code).toBe('ALREADY_CHECKED_OUT');
    }
    for (const source of ['zkteco', 'face', 'import']) {
      expect(validateScanType('check_out', [punch('check_in', '07:55'), { ...out, source }], once, fmt)).toBeNull();
    }
  });
});

describe('isEarlyCheckout', () => {
  it('flags check-out before end - grace on working days only', () => {
    expect(isEarlyCheckout(at('08:05'), schedule, true)).toBe(true);
    expect(isEarlyCheckout(at('16:56'), schedule, true)).toBe(false);
    expect(isEarlyCheckout(at('08:05'), schedule, false)).toBe(false);
  });
});

describe('check-in and check-out times', () => {
  const limited: Schedule = { ...schedule, checkInFrom: '07:00:00', checkInTo: '10:00:00', checkOutFrom: '16:00:00', checkOutTo: '20:00:00' };
  const code = (type: TodayPunch['type'], t: string, s: Schedule | null = limited, working = true, onLeave = false) =>
    checkPunchTime(type, at(t), punchTimesFor(s, working, onLeave))?.code ?? null;

  it('refuses before it opens and after it closes; both ends are allowed', () => {
    expect(code('check_in', '06:59')).toBe('CHECK_IN_NOT_OPEN');
    expect(code('check_in', '07:00')).toBeNull();
    expect(code('check_in', '10:00')).toBeNull();
    expect(code('check_in', '10:01')).toBe('CHECK_IN_CLOSED');
    expect(code('check_out', '15:59')).toBe('CHECK_OUT_NOT_OPEN');
    expect(code('check_out', '20:00')).toBeNull();
    expect(code('check_out', '20:01')).toBe('CHECK_OUT_CLOSED');
    expect(checkPunchTime('check_out', at('20:01'), punchTimesFor(limited, true, false))?.message).toBe('Check-out closed at 20:00.');
  });
  it('no limit: no schedule, no times, days off, lunch', () => {
    expect(code('check_in', '03:00', null)).toBeNull();
    expect(code('check_in', '03:00', schedule)).toBeNull();
    expect(code('check_in', '03:00', limited, false)).toBeNull();
    expect(code('lunch_out', '22:00')).toBeNull();
  });
  it('with leave that day: may come later and leave earlier', () => {
    expect(code('check_in', '13:00', limited, true, true)).toBeNull();
    expect(code('check_out', '11:00', limited, true, true)).toBeNull();
    expect(code('check_in', '06:00', limited, true, true)).toBe('CHECK_IN_NOT_OPEN');
    expect(code('check_out', '21:00', limited, true, true)).toBe('CHECK_OUT_CLOSED');
  });
  it('check-out does not open before check-in does', () => {
    expect(code('check_out', '06:00', { ...schedule, checkInFrom: '07:00' })).toBe('CHECK_OUT_NOT_OPEN');
    expect(code('check_out', '07:00', { ...schedule, checkInFrom: '07:00' })).toBeNull();
  });
});
