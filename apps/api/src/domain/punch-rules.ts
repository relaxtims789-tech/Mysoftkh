import { timeToMinutes } from './time';

/** Pure attendance rules: what a scan means and how it is judged. No I/O, fully unit-tested. */

export const ATTENDANCE_TYPES = ['check_in', 'lunch_out', 'lunch_in', 'check_out'] as const;
export type AttendanceType = (typeof ATTENDANCE_TYPES)[number];

export type PunchStatus = 'on_time' | 'late' | 'early_leave' | 'overtime' | 'off_day';

export interface Schedule {
  startTime: string; // HH:MM[:SS]
  endTime: string;
  lunchStart: string | null;
  lunchEnd: string | null;
  /** Check-in after start + this is late (e.g. 15 -> late after 08:15). */
  lateAfterMinutes: number;
  /** Tolerance for early check-out and late return from lunch. */
  graceMinutes: number;
  /** ISO weekdays 1..7 */
  workDays: number[];
  /** When staff may check in and check out on working days (HH:MM[:SS]); empty = no limit. */
  checkInFrom?: string | null;
  checkInTo?: string | null;
  checkOutFrom?: string | null;
  checkOutTo?: string | null;
}

export interface PunchRules {
  allowLunchScan: boolean;
  allowOvertime: boolean;
  /** Overtime only counts when check-out is at least this many minutes after the end time. */
  overtimeMinMinutes: number;
  /** Staff check out once a day on the phone. Off: a later check-out replaces the earlier one. */
  oneCheckOut?: boolean;
}

export interface PunchEvaluation {
  status: PunchStatus;
  lateMinutes: number;
  earlyMinutes: number;
  overtimeMinutes: number;
}

export const TYPE_LABELS: Record<AttendanceType, string> = {
  check_in: 'Check-in',
  lunch_out: 'Lunch-out',
  lunch_in: 'Lunch-in',
  check_out: 'Check-out',
};

export function hasLunch(s: Schedule): boolean {
  return !!(s.lunchStart && s.lunchEnd);
}

/**
 * Judges one scan against the schedule. Times are compared in whole minutes, so with start 08:00 and
 * late-after 15: 07:55 and 08:03 are on time, 08:15:59 is on time, 08:16 is late (16 minutes).
 */
export function evaluatePunch(
  type: AttendanceType,
  localMinutes: number,
  schedule: Schedule | null,
  rules: PunchRules,
  isWorkingDay: boolean,
): PunchEvaluation {
  const none: PunchEvaluation = { status: 'on_time', lateMinutes: 0, earlyMinutes: 0, overtimeMinutes: 0 };
  if (!schedule) return none;
  if (!isWorkingDay) return { ...none, status: 'off_day' };
  const m = Math.floor(localMinutes);
  const start = timeToMinutes(schedule.startTime);
  const end = timeToMinutes(schedule.endTime);

  switch (type) {
    case 'check_in':
      return m > start + schedule.lateAfterMinutes ? { ...none, status: 'late', lateMinutes: m - start } : none;
    case 'lunch_in': {
      if (!hasLunch(schedule)) return none;
      const lunchEnd = timeToMinutes(schedule.lunchEnd!);
      return m > lunchEnd + schedule.graceMinutes ? { ...none, status: 'late', lateMinutes: m - lunchEnd } : none;
    }
    case 'check_out':
      if (m < end - schedule.graceMinutes) return { ...none, status: 'early_leave', earlyMinutes: end - m };
      if (rules.allowOvertime && m - end >= Math.max(1, rules.overtimeMinMinutes)) {
        return { ...none, status: 'overtime', overtimeMinutes: m - end };
      }
      return none;
    default:
      return none;
  }
}

export interface TodayPunch {
  type: AttendanceType;
  minutes: number;
  time: Date;
  /** qr, button, manual, correction, or a machine (zkteco, face, import). */
  source?: string;
}

/** Machines call every later punch of the day a check-out, so theirs do not count as "already checked out". */
const MACHINE_SOURCES = ['zkteco', 'face', 'import'];

/** The check-out that closes the day on the phone (made there or by HR), if any. */
export function finalCheckOut(today: TodayPunch[]): TodayPunch | undefined {
  return today.filter((p) => p.type === 'check_out' && !MACHINE_SOURCES.includes(p.source ?? '')).pop();
}

/**
 * The next scan type when the employee just scans the QR (no explicit choice):
 * nothing yet -> check-in; around lunch -> lunch-out / lunch-in (when lunch scans are on); otherwise check-out.
 */
export function resolveScanType(today: TodayPunch[], localMinutes: number, schedule: Schedule | null, rules: PunchRules): AttendanceType {
  const has = (t: AttendanceType) => today.some((p) => p.type === t);
  if (!has('check_in') && !has('check_out')) return 'check_in';
  if (rules.allowLunchScan && schedule && hasLunch(schedule) && !has('check_out')) {
    const lunchStart = timeToMinutes(schedule.lunchStart!);
    const lunchEnd = timeToMinutes(schedule.lunchEnd!);
    const end = timeToMinutes(schedule.endTime);
    if (!has('lunch_out') && localMinutes >= lunchStart - 30 && localMinutes < lunchEnd) return 'lunch_out';
    if (has('lunch_out') && !has('lunch_in') && localMinutes < end - schedule.graceMinutes) return 'lunch_in';
  }
  return 'check_out';
}

export interface RuleViolation {
  code: string;
  message: string;
}

/** Checks an explicit (or resolved) scan type against what was already recorded today. */
export function validateScanType(type: AttendanceType, today: TodayPunch[], rules: PunchRules, fmt: (d: Date) => string): RuleViolation | null {
  const first = (t: AttendanceType) => today.find((p) => p.type === t);
  const checkIn = first('check_in');
  const checkOut = first('check_out');
  switch (type) {
    case 'check_in':
      if (checkIn) return { code: 'ALREADY_CHECKED_IN', message: `You already checked in today at ${fmt(checkIn.time)}.` };
      return null;
    case 'lunch_out':
    case 'lunch_in': {
      if (!rules.allowLunchScan) return { code: 'LUNCH_SCAN_DISABLED', message: 'Lunch scans are not used by your company.' };
      if (!checkIn) return { code: 'NOT_CHECKED_IN', message: 'Please check in first.' };
      if (checkOut) return { code: 'ALREADY_CHECKED_OUT', message: `You already checked out today at ${fmt(checkOut.time)}.` };
      const existing = first(type);
      if (existing) return { code: 'ALREADY_RECORDED', message: `${TYPE_LABELS[type]} was already recorded at ${fmt(existing.time)}.` };
      if (type === 'lunch_in' && !first('lunch_out')) return { code: 'LUNCH_NOT_STARTED', message: 'Lunch-out was not recorded.' };
      return null;
    }
    case 'check_out': {
      const done = rules.oneCheckOut ? finalCheckOut(today) : undefined;
      return done ? { code: 'ALREADY_CHECKED_OUT', message: `You already checked out today at ${fmt(done.time)}.` } : null;
    }
  }
}

/** The check-in and check-out times that apply today (HH:MM); null = no limit. */
export interface PunchTimes {
  checkInFrom: string | null;
  checkInTo: string | null;
  checkOutFrom: string | null;
  checkOutTo: string | null;
}

/**
 * Limits for one day. Days off and holidays have none. With approved leave that day, coming later and leaving earlier
 * is allowed, so only "opens" for check-in and "closes" for check-out stay. Check-out never opens before check-in does.
 */
export function punchTimesFor(schedule: Schedule | null, isWorkingDay: boolean, onLeave: boolean): PunchTimes | null {
  if (!schedule || !isWorkingDay) return null;
  const hm = (v: string | null | undefined) => (v ? v.slice(0, 5) : null);
  const times: PunchTimes = {
    checkInFrom: hm(schedule.checkInFrom),
    checkInTo: onLeave ? null : hm(schedule.checkInTo),
    checkOutFrom: (onLeave ? null : hm(schedule.checkOutFrom)) ?? hm(schedule.checkInFrom),
    checkOutTo: hm(schedule.checkOutTo),
  };
  return Object.values(times).some(Boolean) ? times : null;
}

/** Is the check-in or check-out time open? Whole minutes: with 07:00 - 20:00, 07:00 and 20:00 are still allowed. */
export function checkPunchTime(type: AttendanceType, localMinutes: number, times: PunchTimes | null): RuleViolation | null {
  if (!times || (type !== 'check_in' && type !== 'check_out')) return null;
  const [from, to] = type === 'check_in' ? [times.checkInFrom, times.checkInTo] : [times.checkOutFrom, times.checkOutTo];
  const code = type === 'check_in' ? 'CHECK_IN' : 'CHECK_OUT';
  const m = Math.floor(localMinutes);
  if (from && m < timeToMinutes(from)) return { code: `${code}_NOT_OPEN`, message: `${TYPE_LABELS[type]} opens at ${from}.` };
  if (to && m > timeToMinutes(to)) return { code: `${code}_CLOSED`, message: `${TYPE_LABELS[type]} closed at ${to}.` };
  return null;
}

/** True when this check-out is before the end of the working day (the app asks the employee to confirm). */
export function isEarlyCheckout(localMinutes: number, schedule: Schedule | null, isWorkingDay: boolean): boolean {
  if (!schedule || !isWorkingDay) return false;
  return Math.floor(localMinutes) < timeToMinutes(schedule.endTime) - schedule.graceMinutes;
}
