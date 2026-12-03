/**
 * Yearly leave allowance counted in hours. A full day of leave = the employee's work-day hours, a half day = half,
 * leave by hours = its exact hours. Pending and approved leave both cut the total (pending holds its hours).
 */
import { addDays } from './time';

export type YearStart = 'calendar' | 'hire_date';
export type WhenUsedUp = 'block' | 'unpaid';
/**
 * Leave types with a yearly balance the company sets: each has its own balance. Maternity / paternity are fixed
 * lengths (90 / 7 days), not a yearly balance.
 */
export const ALLOWANCE_TYPES = ['annual', 'sick', 'special', 'personal'] as const;
/** Leave types staff can request: the three with a balance, and maternity / paternity. */
export const REQUEST_LEAVE_TYPES = ['annual', 'sick', 'special', 'personal', 'maternity', 'paternity'] as const;
/** Sick leave of this many days or more asks for a medical certificate. */
export const SICK_CERTIFICATE_DAYS = 2;
/** Fixed lengths in calendar days. */
export const MATERNITY_DAYS = 90;
export const PATERNITY_DAYS = 7;
export type Gender = 'man' | 'woman';

export interface Allowance {
  leaveType: string;
  /** Option 1: days of this type per year (null = no yearly limit, only the monthly limit). Not used in option 2. */
  daysPerYear: number | null;
  whenUsedUp: WhenUsedUp;
  /** Unused hours of last year added to this year: 0 = none, null = all. */
  carryOverMaxHours: number | null;
  /** Most days of this leave in one calendar month (approved + waiting); null / undefined = no monthly limit. */
  maxDaysPerMonth?: number | null;
}

/** Option 1 = a balance per leave type; option 2 = one yearly total that every annual / sick / special / personal leave cuts. */
export type BalanceMode = 'per_type' | 'total';
export interface TotalAllowance { daysPerYear: number; whenUsedUp: WhenUsedUp; carryOverMaxHours: number | null }

export interface LeavePolicy {
  yearStart: YearStart;
  prorateNewStaff: boolean;
  allowances: Allowance[];
  /** Option 1 (default) or option 2. In option 2 each type keeps only its max days per month. */
  mode?: BalanceMode;
  /** Option 2: the one yearly total. */
  total?: TotalAllowance | null;
  /** Day the allowance was first set up: leave years that ended before it carry nothing over. */
  startedOn?: string | null;
}
export const DEFAULT_LEAVE_POLICY: LeavePolicy = { yearStart: 'calendar', prorateNewStaff: true, allowances: [], startedOn: null, mode: 'per_type', total: null };

export interface Period { from: string; to: string }

const round = (n: number, step = 0.01) => Math.round(n / step) * step;
/** Hours shown to people: 2 decimals at most, no float noise. */
export const hrs = (n: number) => Math.round(n * 100) / 100;

/** Month-day of the hire date in a given year (29 February becomes 28 February in other years). */
function anniversary(hiredOn: string, year: number): string {
  const md = hiredOn.slice(5);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${String(year).padStart(4, '0')}-${md === '02-29' && !leap ? '02-28' : md}`;
}

/** The leave year that contains `date`: 1 Jan - 31 Dec, or from one hire-date anniversary to the day before the next. */
export function leaveYear(date: string, yearStart: YearStart, hiredOn: string | null): Period {
  const y = Number(date.slice(0, 4));
  if (yearStart === 'calendar' || !hiredOn) return { from: `${y}-01-01`, to: `${y}-12-31` };
  let from = anniversary(hiredOn, y);
  let next = anniversary(hiredOn, y + 1);
  if (from > date) { next = from; from = anniversary(hiredOn, y - 1); }
  return { from, to: addDays(next, -1) };
}

/**
 * Hours of allowance in a leave year. Nobody gets hours for a year before they were hired. With a calendar year and
 * pro-rating on, someone hired during the year gets the months left (the hire month counts), rounded to half hours.
 */
export function allowanceHours(a: Allowance, hoursPerDay: number, period: Period, yearStart: YearStart, prorate: boolean, hiredOn: string | null): number {
  const full = (a.daysPerYear ?? 0) * hoursPerDay;
  if (!hiredOn || hiredOn <= period.from) return hrs(full);
  if (hiredOn > period.to) return 0;
  if (yearStart !== 'calendar' || !prorate) return hrs(full);
  const months = 12 - Number(hiredOn.slice(5, 7)) + 1;
  return hrs(round((full * months) / 12, 0.5));
}

/** Hours a leave request takes from the allowance. */
export function requestHours(r: { days: number; hours: number | null }, hoursPerDay: number): number {
  return hrs(r.hours != null ? Number(r.hours) : Number(r.days) * hoursPerDay);
}

export interface LeaveRow { leaveType: string; status: string; startDate: string; endDate?: string; days: number; hours: number | null }

export interface BalanceItem {
  leaveType: string;
  whenUsedUp: WhenUsedUp;
  allowanceHours: number;
  carriedHours: number;
  totalHours: number;
  /** Approved leave this year. */
  usedHours: number;
  /** Waiting for approval (already held from the total). */
  pendingHours: number;
  leftHours: number;
  /** Monthly limit in days (null = none). */
  maxDaysPerMonth?: number | null;
  /** Days of this leave in the month of the balance date (approved + waiting); only on a single employee's balance. */
  monthUsedDays?: number;
  /**
   * Option 2: this type cuts the one yearly total. allowance / carried / total / left are the total's; used and
   * pending are this type's share.
   */
  shared?: boolean;
}

/** Maternity / paternity: a fixed length per leave (calendar days), not a yearly allowance. */
export interface FixedLeave { leaveType: 'maternity' | 'paternity'; days: number; takenDays: number }

/**
 * Balance of every type with an allowance. `rows` are the employee's pending / approved requests of the previous
 * and this leave year; a request belongs to the year its start date is in.
 */
export function computeBalance(policy: LeavePolicy, hoursPerDay: number, hiredOn: string | null, date: string, rows: LeaveRow[]) {
  const period = leaveYear(date, policy.yearStart, hiredOn);
  const prev = leaveYear(addDays(period.from, -1), policy.yearStart, hiredOn);
  const inside = (r: LeaveRow, p: Period) => r.startDate >= p.from && r.startDate <= p.to;
  const sum = (list: LeaveRow[]) => hrs(list.reduce((n, r) => n + requestHours(r, hoursPerDay), 0));
  /** One balance: allowance (pro-rated) + carried from last year - approved - waiting. */
  const one = (a: Allowance, mine: LeaveRow[]): BalanceItem => {
    const used = sum(mine.filter((r) => r.status === 'approved' && inside(r, period)));
    const pending = sum(mine.filter((r) => r.status === 'pending' && inside(r, period)));
    const allowance = allowanceHours(a, hoursPerDay, period, policy.yearStart, policy.prorateNewStaff, hiredOn);
    let carried = 0;
    // Carry over only when the person already worked in the previous leave year, and the allowance existed then.
    const policyThen = !policy.startedOn || prev.to >= policy.startedOn;
    if (a.carryOverMaxHours !== 0 && policyThen && (!hiredOn || hiredOn < period.from)) {
      const prevAllowance = allowanceHours(a, hoursPerDay, prev, policy.yearStart, policy.prorateNewStaff, hiredOn);
      const prevUsed = sum(mine.filter((r) => r.status === 'approved' && inside(r, prev)));
      carried = Math.max(0, prevAllowance - prevUsed);
      if (a.carryOverMaxHours != null) carried = Math.min(carried, a.carryOverMaxHours);
      carried = hrs(carried);
    }
    const total = hrs(allowance + carried);
    return {
      leaveType: a.leaveType, whenUsedUp: a.whenUsedUp, allowanceHours: allowance, carriedHours: carried, totalHours: total,
      usedHours: used, pendingHours: pending, leftHours: hrs(total - used - pending), maxDaysPerMonth: a.maxDaysPerMonth ?? null,
    };
  };

  // Option 2: one yearly total for annual + sick + special + personal; each type shows what it used of it.
  if (policy.mode === 'total' && policy.total) {
    const types = ALLOWANCE_TYPES as readonly string[];
    const pool = one({ leaveType: 'total', daysPerYear: policy.total.daysPerYear, whenUsedUp: policy.total.whenUsedUp, carryOverMaxHours: policy.total.carryOverMaxHours }, rows.filter((r) => types.includes(r.leaveType)));
    const items: BalanceItem[] = types.map((t) => {
      const mine = rows.filter((r) => r.leaveType === t);
      return {
        ...pool, leaveType: t, shared: true,
        usedHours: sum(mine.filter((r) => r.status === 'approved' && inside(r, period))),
        pendingHours: sum(mine.filter((r) => r.status === 'pending' && inside(r, period))),
        maxDaysPerMonth: policy.allowances.find((a) => a.leaveType === t)?.maxDaysPerMonth ?? null,
      };
    });
    return { period, previous: prev, items, pool };
  }

  // Option 1: a balance per leave type (types without days per year have no yearly limit).
  const items = policy.allowances.filter((a) => a.daysPerYear != null).map((a) => one(a, rows.filter((r) => r.leaveType === a.leaveType)));
  return { period, previous: prev, items, pool: null as BalanceItem | null };
}

/** TOTAL of the types with a balance (annual + sick + special): yearly balance, used (approved + waiting) and remain. */
export interface BalanceTotal { totalHours: number; usedHours: number; pendingHours: number; leftHours: number }
export function balanceTotal(items: BalanceItem[]): BalanceTotal {
  const add = (k: keyof BalanceTotal) => hrs(items.reduce((n, i) => n + i[k], 0));
  return { totalHours: add('totalHours'), usedHours: add('usedHours'), pendingHours: add('pendingHours'), leftHours: add('leftHours') };
}

/** First and last day of the calendar month of `date`. */
export function monthOf(date: string): Period {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${date.slice(0, 7)}-01`, to: `${date.slice(0, 7)}-${String(last).padStart(2, '0')}` };
}

/** The calendar months a period touches, each cut to the period. */
export function monthsIn(from: string, to: string): Period[] {
  const out: Period[] = [];
  let m = monthOf(from);
  while (m.from <= to) {
    out.push({ from: m.from > from ? m.from : from, to: m.to < to ? m.to : to });
    m = monthOf(addDays(m.to, 1));
  }
  return out;
}

/** Calendar days of a request (maternity / paternity are counted in calendar days). */
const calendarDays = (r: LeaveRow) => (r.endDate ? Math.round((Date.parse(r.endDate) - Date.parse(r.startDate)) / 86400000) + 1 : Number(r.days));

/** Maternity (women, 90 days) / paternity (men, 7 days) taken this leave year; both when the gender is not set. */
export function fixedLeave(gender: Gender | null, period: Period, rows: LeaveRow[]): FixedLeave[] {
  const types: FixedLeave['leaveType'][] = gender === 'woman' ? ['maternity'] : gender === 'man' ? ['paternity'] : ['maternity', 'paternity'];
  return types.map((t) => ({
    leaveType: t,
    days: t === 'maternity' ? MATERNITY_DAYS : PATERNITY_DAYS,
    takenDays: rows.filter((r) => r.leaveType === t && r.startDate >= period.from && r.startDate <= period.to).reduce((n, r) => n + calendarDays(r), 0),
  }));
}
