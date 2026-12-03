import { DayContext, DayPunch, summarizeDay } from './daily-summary';
import { evaluatePunch, PunchRules, Schedule } from './punch-rules';
import { timeToMinutes } from './time';

const schedule: Schedule = {
  startTime: '08:00', endTime: '17:00', lunchStart: '12:00', lunchEnd: '13:00',
  lateAfterMinutes: 15, graceMinutes: 5, workDays: [1, 2, 3, 4, 5],
};
const rules: PunchRules = { allowLunchScan: true, allowOvertime: true, overtimeMinMinutes: 30 };
const ctx = (over: Partial<DayContext> = {}): DayContext => ({
  date: '2026-10-05', when: 'past', schedule, weekday: 1, holiday: null, leave: null, rules, ...over,
});
let n = 0;
function p(type: DayPunch['type'], t: string, working = true): DayPunch {
  const e = evaluatePunch(type, timeToMinutes(t), schedule, rules, working);
  return { id: String(++n), type, time: new Date(`2026-10-05T${t}:00+07:00`), minutes: timeToMinutes(t), ...e };
}

describe('summarizeDay', () => {
  it('on time, full day with scheduled lunch deducted', () => {
    const s = summarizeDay(ctx(), [p('check_in', '07:55'), p('check_out', '17:05')]);
    expect(s.status).toBe('present');
    expect(s.workedMinutes).toBe(9 * 60 + 10 - 60);
    expect(s.flags).toEqual([]);
  });

  it('late with early leave', () => {
    const s = summarizeDay(ctx(), [p('check_in', '08:20'), p('check_out', '16:00')]);
    expect(s.status).toBe('late');
    expect(s.lateMinutes).toBe(20);
    expect(s.earlyMinutes).toBe(60);
    expect(s.flags).toContain('early_leave');
  });

  it('uses actual lunch scans when present', () => {
    const s = summarizeDay(ctx(), [p('check_in', '08:00'), p('lunch_out', '12:00'), p('lunch_in', '12:30'), p('check_out', '17:00')]);
    expect(s.workedMinutes).toBe(9 * 60 - 30);
  });

  it('last check-out counts; overtime from it', () => {
    const s = summarizeDay(ctx(), [p('check_in', '08:00'), p('check_out', '17:00'), p('check_out', '18:30')]);
    expect(s.overtimeMinutes).toBe(90);
    expect(s.flags).toContain('overtime');
  });

  it('missing check-out on a past day', () => {
    expect(summarizeDay(ctx(), [p('check_in', '08:00')]).flags).toContain('missing_check_out');
  });

  it('no scans: absent / not yet / leave / holiday / day off', () => {
    expect(summarizeDay(ctx(), []).status).toBe('absent');
    expect(summarizeDay(ctx({ when: 'today', nowMinutes: timeToMinutes('08:10') }), []).status).toBe('not_yet');
    expect(summarizeDay(ctx({ when: 'today', nowMinutes: timeToMinutes('08:16') }), []).status).toBe('absent');
    expect(summarizeDay(ctx({ leave: { type: 'sick' } }), []).status).toBe('leave');
    expect(summarizeDay(ctx({ holiday: 'Water Festival' }), []).status).toBe('holiday');
    expect(summarizeDay(ctx({ weekday: 7 }), []).status).toBe('day_off');
    expect(summarizeDay(ctx({ when: 'future' }), []).status).toBe('upcoming');
  });

  it('leave over a weekend is not counted as leave on the days off', () => {
    expect(summarizeDay(ctx({ weekday: 7, leave: { type: 'annual' } }), []).status).toBe('day_off');
    expect(summarizeDay(ctx({ holiday: 'Independence Day', leave: { type: 'annual' } }), []).status).toBe('holiday');
  });

  it('work on a day off is all overtime', () => {
    const s = summarizeDay(ctx({ weekday: 6 }), [p('check_in', '09:00', false), p('check_out', '12:00', false)]);
    expect(s.status).toBe('present');
    expect(s.overtimeMinutes).toBe(180);
    expect(s.lateMinutes).toBe(0);
  });
});

describe('summarizeDay for top management (noScan)', () => {
  it('is present on a working day without any scan, never absent', () => {
    const d = summarizeDay(ctx({ noScan: true, when: 'past' }), []);
    expect(d).toMatchObject({ status: 'present', lateMinutes: 0, earlyMinutes: 0, overtimeMinutes: 0, flags: ['no_scan'] });
  });
  it('is never late, early or on overtime when they do scan', () => {
    const d = summarizeDay(ctx({ noScan: true, when: 'past' }), [p('check_in', '09:40'), p('check_out', '20:30')]);
    expect(d).toMatchObject({ status: 'present', lateMinutes: 0, earlyMinutes: 0, overtimeMinutes: 0 });
    expect(d.checkIn).not.toBeNull();
    expect(d.flags).not.toContain('missing_check_out');
  });
  it('keeps leave, holidays, days off and future days', () => {
    expect(summarizeDay(ctx({ noScan: true, leave: { type: 'annual' } }), []).status).toBe('leave');
    expect(summarizeDay(ctx({ noScan: true, holiday: 'Khmer New Year' }), []).status).toBe('holiday');
    expect(summarizeDay(ctx({ noScan: true, weekday: 7 }), []).status).toBe('day_off');
    expect(summarizeDay(ctx({ noScan: true, when: 'future' }), []).status).toBe('upcoming');
  });
  it('is present from the start of today (not "not yet in")', () => {
    expect(summarizeDay(ctx({ noScan: true, when: 'today', nowMinutes: 6 * 60 }), []).status).toBe('present');
  });
});

describe('summarizeDay with leave by hours', () => {
  const morning = { type: 'personal', start: timeToMinutes('08:00'), end: timeToMinutes('10:00'), hours: 2 };
  const afternoon = { type: 'unpaid', start: timeToMinutes('15:00'), end: timeToMinutes('17:00'), hours: 2 };
  it('leave covering the start: late is counted from the end of the leave', () => {
    expect(summarizeDay(ctx({ partialLeave: morning }), [p('check_in', '10:05'), p('check_out', '17:00')])).toMatchObject({ status: 'present', lateMinutes: 0, leaveHours: 2, leaveDayFraction: 0.25, leaveType: 'personal' });
    const late = summarizeDay(ctx({ partialLeave: morning }), [p('check_in', '10:40'), p('check_out', '17:00')]);
    expect(late).toMatchObject({ status: 'late', lateMinutes: 40 });
    expect(late.flags).toContain('hourly_leave');
  });
  it('leave covering the end: early leave is counted to the start of the leave', () => {
    expect(summarizeDay(ctx({ partialLeave: afternoon }), [p('check_in', '08:00'), p('check_out', '15:00')])).toMatchObject({ earlyMinutes: 0 });
    expect(summarizeDay(ctx({ partialLeave: afternoon }), [p('check_in', '08:00'), p('check_out', '14:00')])).toMatchObject({ earlyMinutes: 60 });
  });
  it('still absent without any scan (it is not a full day off)', () => {
    expect(summarizeDay(ctx({ partialLeave: morning }), []).status).toBe('absent');
  });
  it('not yet in until the end of a morning leave plus the late margin', () => {
    expect(summarizeDay(ctx({ partialLeave: morning, when: 'today', nowMinutes: timeToMinutes('10:10') }), []).status).toBe('not_yet');
    expect(summarizeDay(ctx({ partialLeave: morning, when: 'today', nowMinutes: timeToMinutes('10:20') }), []).status).toBe('absent');
  });
});
