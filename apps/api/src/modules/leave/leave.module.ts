import { Body, Controller, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Post, Put, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Request } from 'express';
import { Db } from '../../database/db.service';
import { ADMIN_ROLES, ApiKeyRead, AuthUser, clientIp, CurrentUser, requireCompany, Roles, STAFF_ROLES } from '../../common/auth';
import { badRequest, forbidden, notFound } from '../../common/errors';
import { scopeEmployees, Where } from '../../common/sql';
import {
  ALLOWANCE_TYPES, BalanceItem, balanceTotal, computeBalance, monthOf, monthsIn, DEFAULT_LEAVE_POLICY, fixedLeave, Gender, hrs, LeavePolicy, LeaveRow, MATERNITY_DAYS, PATERNITY_DAYS,
  REQUEST_LEAVE_TYPES, requestHours, SICK_CERTIFICATE_DAYS,
} from '../../domain/leave-balance';
import { addDays, dateRange, daysBetween, isIsoDate, isoWeekday, timeToMinutes } from '../../domain/time';
import { AuditService, diff } from '../audit/audit.service';
import { CompanyContextService } from '../core/company-context.service';
import { leaveKind, TelegramService } from '../core/telegram.service';
import { MAX_IMAGE_BYTES, UploadsService } from '../uploads/uploads.service';
import { adminMessages, REVIEW, tgMessages, REVIEW_LEAVE } from '../core/telegram-messages';

// Staff request Annual, Sick, Special, Personal or Maternity / Paternity.
const REQUEST_TYPES = [...REQUEST_LEAVE_TYPES];
/** Fixed lengths in calendar days: the end date follows from the start date. */
export const FIXED_LEAVE_DAYS: Record<string, number> = { maternity: MATERNITY_DAYS, paternity: PATERNITY_DAYS };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class LeaveDto {
  @ApiPropertyOptional({ description: 'Staff only: request on behalf of an employee' }) @IsOptional() @IsUUID() employeeId?: string;
  @ApiProperty({ enum: REQUEST_LEAVE_TYPES }) @IsIn(REQUEST_TYPES, { message: 'Choose annual, sick, special, personal or maternity / paternity leave.' }) leaveType: string;
  @ApiProperty({ example: '2026-10-12' }) @Matches(DATE, { message: 'Start date must be YYYY-MM-DD' }) startDate: string;
  @ApiProperty({ example: '2026-10-13' }) @Matches(DATE, { message: 'End date must be YYYY-MM-DD' }) endDate: string;
  @ApiPropertyOptional({ description: 'Half day (start date = end date)' }) @IsOptional() @IsBoolean() halfDay?: boolean;
  @ApiPropertyOptional({ example: '08:00', description: 'Leave by hours: start time (one day, inside the work schedule)' })
  @IsOptional() @Matches(TIME, { message: 'Start time must be HH:MM' }) startTime?: string;
  @ApiPropertyOptional({ example: '10:00', description: 'Leave by hours: end time' })
  @IsOptional() @Matches(TIME, { message: 'End time must be HH:MM' }) endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

class ReviewDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

class MinStaffDto {
  @ApiPropertyOptional({ example: 5, nullable: true, description: 'At least this many active staff at work on every work day (null = no limit)' })
  @IsOptional() @IsNumber() @Min(0) @Max(10000) minStaffAtWork?: number | null;
}

/** Leave types limited by a department's minimum staff at work (sick, maternity / paternity are never refused for it). */
const STAFFING_TYPES = ['annual', 'special', 'personal'];

class ApproversDto {
  @ApiProperty({ type: [String], description: 'Employees who approve this department\'s leave (empty = HR / admins approve)' })
  @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) employeeIds: string[];
}

type Level = 'staff' | 'manager' | 'top';

class AllowanceDto {
  @ApiProperty({ enum: ALLOWANCE_TYPES }) @IsIn(ALLOWANCE_TYPES as unknown as string[]) leaveType: string;
  @ApiPropertyOptional({ example: 18, nullable: true, description: 'Option 1: days per year (counted in hours: days x the work-day hours); null = no yearly limit, only the monthly limit' })
  @IsOptional() @IsNumber() @Min(0) @Max(366) daysPerYear?: number | null;
  @ApiProperty({ enum: ['block', 'unpaid'], description: 'When the hours are used up: refuse the request, or save it as unpaid leave' })
  @IsIn(['block', 'unpaid']) whenUsedUp: 'block' | 'unpaid';
  @ApiPropertyOptional({ example: 24, nullable: true, description: 'Unused hours carried to next year: 0 = none, null = all' })
  @IsOptional() @IsNumber() @Min(0) @Max(9999) carryOverMaxHours?: number | null;
  @ApiPropertyOptional({ example: 3, nullable: true, description: 'Most days of this leave in one calendar month (approved + waiting); null = no monthly limit' })
  @IsOptional() @IsNumber() @Min(0) @Max(31) maxDaysPerMonth?: number | null;
}

class TotalAllowanceDto {
  @ApiProperty({ example: 30, description: 'Option 2: days per year for all annual, sick, special and personal leave together' })
  @IsNumber() @Min(0) @Max(366) daysPerYear: number;
  @ApiProperty({ enum: ['block', 'unpaid'] }) @IsIn(['block', 'unpaid']) whenUsedUp: 'block' | 'unpaid';
  @ApiPropertyOptional({ example: 24, nullable: true, description: 'Unused hours carried to next year: 0 = none, null = all' })
  @IsOptional() @IsNumber() @Min(0) @Max(9999) carryOverMaxHours?: number | null;
}

class LeavePolicyDto {
  @ApiPropertyOptional({ enum: ['per_type', 'total'], description: 'per_type = a balance per leave type (option 1); total = one yearly total (option 2)' })
  @IsOptional() @IsIn(['per_type', 'total']) mode?: 'per_type' | 'total';
  @ApiPropertyOptional({ type: TotalAllowanceDto, nullable: true, description: 'Option 2: the yearly total' })
  @IsOptional() @ValidateNested() @Type(() => TotalAllowanceDto) total?: TotalAllowanceDto | null;
  @ApiProperty({ enum: ['calendar', 'hire_date'] }) @IsIn(['calendar', 'hire_date']) yearStart: 'calendar' | 'hire_date';
  @ApiProperty({ description: 'Calendar year: staff hired during the year get the months left' }) @IsBoolean() prorateNewStaff: boolean;
  @ApiProperty({ type: [AllowanceDto], description: 'Leave types with a yearly limit (types not listed have no limit)' })
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => AllowanceDto) allowances: AllowanceDto[];
}

class PositionLevelDto {
  @ApiProperty({ enum: ['staff', 'manager', 'top'] }) @IsIn(['staff', 'manager', 'top']) level: Level;
}

const APPROVALS_BUTTON = { text: { en: '✅ Approvals', km: '✅ ការអនុម័ត' }, path: '/app/approvals' };

function mapLeave(r: any) {
  return {
    id: r.id, employeeId: r.employee_id, employeeCode: r.employee_code, employeeName: r.employee_name, department: r.department_name,
    position: r.position_name ?? null, topLevel: r.position_level === 'top', level: (r.position_level ?? 'staff') as Level,
    leaveType: r.leave_type, startDate: r.start_date, endDate: r.end_date, days: Number(r.days), reason: r.reason, status: r.status,
    startTime: r.start_time ? String(r.start_time).slice(0, 5) : null, endTime: r.end_time ? String(r.end_time).slice(0, 5) : null,
    hours: r.hours != null ? Number(r.hours) : null, requestedType: r.requested_type ?? null,
    // Sick leave of 2 days or more asks for a medical certificate (a photo); without one HR decides.
    certificateUrl: r.certificate_url ?? null,
    needsCertificate: r.leave_type === 'sick' && Number(r.days) >= SICK_CERTIFICATE_DAYS,
    approvedBy: r.approved_by_name, approvedAt: r.approved_at, reviewNote: r.review_note, createdAt: r.created_at,
  };
}

const SELECT = `
  SELECT l.*, e.employee_code, e.name AS employee_name, d.name AS department_name, u.name AS approved_by_name,
         ps.name AS position_name, ps.level AS position_level, e.schedule_id AS employee_schedule_id
    FROM leave_requests l JOIN employees e ON e.id = l.employee_id
    LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN positions ps ON ps.id = e.position_id
    LEFT JOIN users u ON u.id = l.approved_by`;

/** People in a Top-level position: their leave goes to the top-level approvers, not their department's. */
const IS_TOP = `coalesce(ps.level, 'staff') = 'top'`;
/** Staff-level people: approved by their department's managers and department approvers. */
const IS_STAFF = `coalesce(ps.level, 'staff') = 'staff'`;
/** Managers and top-level people: approved by the top-level approvers. */
const IS_UPPER = `coalesce(ps.level, 'staff') IN ('manager', 'top')`;

@Injectable()
export class LeaveService {
  constructor(
    private readonly db: Db, private readonly audit: AuditService, private readonly ctx: CompanyContextService,
    private readonly telegram: TelegramService, private readonly uploads: UploadsService,
  ) {}

  /**
   * Leave rows with their hours: leave by hours keeps its hours; full / half days are days x the employee's work-day
   * hours (from their schedule), the same hours the balance cuts.
   */
  private async withHours(companyId: string, rows: any[]) {
    const perDay = new Map<string, number>();
    const out = [];
    for (const r of rows) {
      const key = r.employee_schedule_id ?? '';
      if (!perDay.has(key)) perDay.set(key, await this.hoursPerDay(companyId, r.employee_schedule_id ?? null));
      out.push({ ...mapLeave(r), leaveHours: requestHours({ days: Number(r.days), hours: r.hours != null ? Number(r.hours) : null }, perDay.get(key)!) });
    }
    return out;
  }

  /** Working days in the range (schedule work days, minus holidays). */
  private async countDays(companyId: string, scheduleId: string | null, start: string, end: string, halfDay: boolean) {
    const schedule = await this.ctx.scheduleFor(companyId, scheduleId);
    const holidays = await this.ctx.holidays(companyId, start, end);
    const days = dateRange(start, end).filter((d) => !holidays.has(d) && (!schedule || schedule.workDays.includes(isoWeekday(d)))).length;
    return halfDay ? Math.min(days, 1) * 0.5 : days;
  }

  /**
   * Days of an employee's leave of one type inside a period (approved + waiting): leave by hours counts its share of
   * the work day, a leave that crosses the period counts only its working days inside it.
   */
  private async daysInPeriod(companyId: string, employeeId: string, scheduleId: string | null, leaveType: string, p: { from: string; to: string }, hoursPerDay: number) {
    const rows = await this.db.query(
      `SELECT start_date, end_date, days, hours FROM leave_requests
        WHERE employee_id = $1 AND leave_type = $2 AND status IN ('pending', 'approved') AND start_date <= $4 AND end_date >= $3`,
      [employeeId, leaveType, p.from, p.to],
    );
    let n = 0;
    for (const r of rows) {
      const s = String(r.start_date).slice(0, 10), e = String(r.end_date).slice(0, 10);
      if (r.hours != null) n += Number(r.hours) / (hoursPerDay || 8);
      else if (s >= p.from && e <= p.to) n += Number(r.days);
      else n += await this.countDays(companyId, scheduleId, s > p.from ? s : p.from, e < p.to ? e : p.to, false);
    }
    return Math.round(n * 100) / 100;
  }

  async list(user: AuthUser, q: { status?: string; mine?: boolean; employeeId?: string; from?: string; to?: string }) {
    const w = new Where().add('l.company_id = ?', user.companyId);
    if (q.mine || user.role === 'employee') w.add('l.employee_id = ?', user.employeeId);
    else scopeEmployees(w, user);
    if (q.status && ['pending', 'approved', 'rejected', 'cancelled'].includes(q.status)) w.add('l.status = ?', q.status);
    if (q.employeeId) w.add('l.employee_id = ?', q.employeeId);
    if (q.from) w.add('l.end_date >= ?', q.from);
    if (q.to) w.add('l.start_date <= ?', q.to);
    const rows = await this.db.query(`${SELECT} ${w} ORDER BY (l.status = 'pending') DESC, l.start_date DESC LIMIT 500`, w.params);
    return this.withHours(user.companyId!, rows);
  }

  /** Working minutes of a schedule day (start to end minus lunch). */
  private workdayMinutes(sch: { startTime: string; endTime: string; lunchStart: string | null; lunchEnd: string | null }) {
    const lunch = sch.lunchStart && sch.lunchEnd ? Math.max(0, timeToMinutes(sch.lunchEnd) - timeToMinutes(sch.lunchStart)) : 0;
    return timeToMinutes(sch.endTime) - timeToMinutes(sch.startTime) - lunch;
  }

  /**
   * Earliest start date for annual leave (null = no notice needed): today plus the company's notice days, where Saturday
   * and Sunday are not counted (public holidays are counted). With 2 days: Friday -> Tuesday, Monday -> Wednesday.
   */
  async annualEarliest(companyId: string): Promise<string | null> {
    const company = await this.ctx.get(companyId);
    const notice = company.rules.annualNoticeDays;
    if (!notice) return null;
    let d = this.ctx.now(company.timezone).date;
    let counted = 0;
    while (counted < notice) {
      d = addDays(d, 1);
      if (isoWeekday(d) <= 5) counted++;
    }
    return d;
  }

  /** What the leave form needs: annual-leave earliest date, fixed lengths and the work day (for leave by hours). */
  async rules(user: AuthUser) {
    const emp = user.employeeId ? await this.db.maybeOne('SELECT schedule_id, gender FROM employees WHERE id = $1', [user.employeeId]) : null;
    const schedule = await this.ctx.scheduleFor(user.companyId!, emp?.schedule_id ?? null);
    const { annualNoticeDays, annualWholeDays } = (await this.ctx.get(user.companyId!)).rules;
    return {
      gender: (emp?.gender ?? null) as Gender | null,
      sickCertificateDays: SICK_CERTIFICATE_DAYS,
      annualNoticeWorkdays: annualNoticeDays,
      annualWholeDays,
      annualEarliest: await this.annualEarliest(user.companyId!),
      maternityDays: FIXED_LEAVE_DAYS.maternity,
      paternityDays: FIXED_LEAVE_DAYS.paternity,
      workday: schedule ? {
        startTime: schedule.startTime.slice(0, 5), endTime: schedule.endTime.slice(0, 5),
        lunchStart: schedule.lunchStart?.slice(0, 5) ?? null, lunchEnd: schedule.lunchEnd?.slice(0, 5) ?? null,
        hours: Math.round((this.workdayMinutes(schedule) / 60) * 100) / 100, workDays: schedule.workDays,
      } : null,
    };
  }

  // ---------- yearly allowance (counted in hours) ----------

  async policy(companyId: string): Promise<LeavePolicy> {
    const p = await this.db.maybeOne(
      'SELECT year_start, prorate_new_staff, started_on, balance_mode, total_days_per_year, total_when_used_up, total_carry_over_max_hours FROM leave_policies WHERE company_id = $1',
      [companyId],
    );
    const rows = await this.db.query('SELECT * FROM leave_allowances WHERE company_id = $1', [companyId]);
    const order = (t: string) => (ALLOWANCE_TYPES as readonly string[]).indexOf(t);
    return {
      yearStart: p?.year_start ?? DEFAULT_LEAVE_POLICY.yearStart,
      prorateNewStaff: p?.prorate_new_staff ?? DEFAULT_LEAVE_POLICY.prorateNewStaff,
      startedOn: p?.started_on ? String(p.started_on).slice(0, 10) : null,
      mode: p?.balance_mode ?? 'per_type',
      total: p?.total_days_per_year != null ? {
        daysPerYear: Number(p.total_days_per_year), whenUsedUp: p.total_when_used_up,
        carryOverMaxHours: p.total_carry_over_max_hours == null ? null : Number(p.total_carry_over_max_hours),
      } : null,
      allowances: rows.sort((a, b) => order(a.leave_type) - order(b.leave_type)).map((r) => ({
        leaveType: r.leave_type, daysPerYear: r.days_per_year == null ? null : Number(r.days_per_year), whenUsedUp: r.when_used_up,
        carryOverMaxHours: r.carry_over_max_hours == null ? null : Number(r.carry_over_max_hours),
        maxDaysPerMonth: r.max_days_per_month == null ? null : Number(r.max_days_per_month),
      })),
    };
  }

  async updatePolicy(companyId: string, dto: LeavePolicyDto, actor: AuthUser, ip: string): Promise<LeavePolicy> {
    const types = dto.allowances.map((a) => a.leaveType);
    if (new Set(types).size !== types.length) throw badRequest('Each leave type can be listed once.', 'BAD_RULE');
    const mode = dto.mode ?? 'per_type';
    if (mode === 'total' && !dto.total) throw badRequest('Enter the yearly balance total.', 'TOTAL_REQUIRED');
    const before = await this.policy(companyId);
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO leave_policies (company_id, year_start, prorate_new_staff, balance_mode, total_days_per_year, total_when_used_up, total_carry_over_max_hours, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())
         ON CONFLICT (company_id) DO UPDATE SET year_start = $2, prorate_new_staff = $3, balance_mode = $4, total_days_per_year = $5,
           total_when_used_up = $6, total_carry_over_max_hours = $7, updated_at = now()`,
        [companyId, dto.yearStart, dto.prorateNewStaff, mode, dto.total?.daysPerYear ?? before.total?.daysPerYear ?? null,
          dto.total?.whenUsedUp ?? before.total?.whenUsedUp ?? 'block',
          dto.total ? (dto.total.carryOverMaxHours === undefined ? 0 : dto.total.carryOverMaxHours) : (before.total?.carryOverMaxHours ?? 0)],
      );
      await tx.query('DELETE FROM leave_allowances WHERE company_id = $1', [companyId]);
      for (const a of dto.allowances) {
        await tx.query(
          'INSERT INTO leave_allowances (company_id, leave_type, days_per_year, when_used_up, carry_over_max_hours, max_days_per_month) VALUES ($1, $2, $3, $4, $5, $6)',
          [companyId, a.leaveType, a.daysPerYear ?? null, a.whenUsedUp, a.carryOverMaxHours === undefined ? 0 : a.carryOverMaxHours, a.maxDaysPerMonth ?? null],
        );
      }
    });
    const next = await this.policy(companyId);
    const d = diff({ ...before, allowances: JSON.stringify(before.allowances), total: JSON.stringify(before.total) }, { ...next, allowances: JSON.stringify(next.allowances), total: JSON.stringify(next.total) });
    await this.audit.log({ companyId, userId: actor.id, action: 'update', module: 'leave_policy', recordId: companyId, oldValue: d.old, newValue: d.new, ip });
    return next;
  }

  /** Work-day hours of the employee's schedule (8 when there is no schedule): one full day of leave. */
  private async hoursPerDay(companyId: string, scheduleId: string | null) {
    const schedule = await this.ctx.scheduleFor(companyId, scheduleId);
    return schedule ? hrs(this.workdayMinutes(schedule) / 60) : 8;
  }

  /** Pending / approved leave of these employees around `on` (two leave years back: the previous one gives carried-over hours). */
  private async balanceRows(employeeIds: string[], on: string): Promise<Map<string, LeaveRow[]>> {
    const map = new Map<string, LeaveRow[]>();
    if (!employeeIds.length) return map;
    const rows = await this.db.query(
      `SELECT employee_id, leave_type, status, start_date, end_date, days, hours FROM leave_requests
        WHERE employee_id = ANY($1::uuid[]) AND status IN ('pending', 'approved') AND start_date >= $2 AND start_date <= $3`,
      [employeeIds, addDays(on, -800), addDays(on, 400)],
    );
    for (const r of rows) {
      const list = map.get(r.employee_id) ?? [];
      list.push({
        leaveType: r.leave_type, status: r.status, startDate: String(r.start_date).slice(0, 10), endDate: String(r.end_date).slice(0, 10),
        days: Number(r.days), hours: r.hours != null ? Number(r.hours) : null,
      });
      map.set(r.employee_id, list);
    }
    return map;
  }

  private buildBalance(policy: LeavePolicy, hoursPerDay: number, emp: { hired_on: any; gender: string | null }, on: string, rows: LeaveRow[]) {
    const hiredOn: string | null = emp.hired_on ? String(emp.hired_on).slice(0, 10) : null;
    const gender = (emp.gender ?? null) as Gender | null;
    const b = computeBalance(policy, hoursPerDay, hiredOn, on, rows);
    return {
      from: b.period.from, to: b.period.to, yearStart: policy.yearStart, hoursPerDay, gender, types: b.items,
      // TOTAL = annual + sick + special (each type keeps its own limit); maternity / paternity are separate.
      mode: policy.mode ?? 'per_type',
      total: b.pool
        ? { totalHours: b.pool.totalHours, usedHours: b.pool.usedHours, pendingHours: b.pool.pendingHours, leftHours: b.pool.leftHours, allowanceHours: b.pool.allowanceHours, carriedHours: b.pool.carriedHours }
        : balanceTotal(b.items),
      fixed: fixedLeave(gender, b.period, rows),
    };
  }

  /**
   * Balance in the leave year that contains `date` (today by default): hours of each limited type (annual, with the
   * special leave taken from it, sick, other), and maternity (women) / paternity (men) taken.
   */
  async balance(companyId: string, employeeId: string, date?: string) {
    const emp = await this.db.maybeOne('SELECT id, schedule_id, hired_on, gender FROM employees WHERE company_id = $1 AND id = $2', [companyId, employeeId]);
    if (!emp) throw notFound('Employee');
    const company = await this.ctx.get(companyId);
    const on = date ?? this.ctx.now(company.timezone).date;
    const policy = await this.policy(companyId);
    const hoursPerDay = await this.hoursPerDay(companyId, emp.schedule_id);
    const rows = (await this.balanceRows([employeeId], on)).get(employeeId) ?? [];
    const b = this.buildBalance(policy, hoursPerDay, emp, on, rows);
    // Monthly limit: days already taken or waiting in the month of `on`.
    const month = monthOf(on);
    for (const item of b.types) {
      if (item.maxDaysPerMonth != null) item.monthUsedDays = await this.daysInPeriod(companyId, employeeId, emp.schedule_id, item.leaveType, month, hoursPerDay);
    }
    return { ...b, month: month.from.slice(0, 7) };
  }

  /** Admin: the balance of every active employee the user may see. */
  async balances(user: AuthUser, q: { date?: string; departmentId?: string; branchId?: string }) {
    const companyId = user.companyId!;
    const company = await this.ctx.get(companyId);
    const on = q.date ?? this.ctx.now(company.timezone).date;
    const w = new Where().add('e.company_id = ?', companyId).add(`e.status = 'active'`);
    scopeEmployees(w, user);
    if (q.departmentId) w.add('e.department_id = ?', q.departmentId);
    if (q.branchId) w.add('e.branch_id = ?', q.branchId);
    const emps = await this.db.query(
      `SELECT e.id, e.employee_code, e.name, e.schedule_id, e.hired_on, e.gender, d.name AS department_name
         FROM employees e LEFT JOIN departments d ON d.id = e.department_id ${w} ORDER BY e.employee_code LIMIT 2000`,
      w.params,
    );
    const policy = await this.policy(companyId);
    const rows = await this.balanceRows(emps.map((e) => e.id), on);
    const perDay = new Map<string, number>();
    const out = [];
    for (const e of emps) {
      const key = e.schedule_id ?? '';
      if (!perDay.has(key)) perDay.set(key, await this.hoursPerDay(companyId, e.schedule_id));
      const b = this.buildBalance(policy, perDay.get(key)!, e, on, rows.get(e.id) ?? []);
      out.push({ employeeId: e.id, employeeCode: e.employee_code, name: e.name, department: e.department_name ?? null, ...b });
    }
    return { from: out[0]?.from ?? null, to: out[0]?.to ?? null, employees: out };
  }

  /** Balance for the staff app (own) or for staff (an employee they may see). */
  async balanceFor(user: AuthUser, employeeId: string | undefined, date: string | undefined) {
    return this.balance(user.companyId!, await this.employeeFor(user, employeeId), date);
  }

  /** The employee whose leave data the user may read: themself, people in their scope (staff), or whose leave they approve. */
  private async employeeFor(user: AuthUser, employeeId: string | undefined): Promise<string> {
    let id = user.employeeId;
    if (employeeId && employeeId !== user.employeeId) {
      if (user.role === 'employee') {
        // Leave approvers in the staff app: only people whose leave they decide.
        const scope = await this.approverScope(user);
        if (!scope.departments.length && !scope.top) throw forbidden();
        const w = new Where().add('e.company_id = ?', user.companyId).add('e.id = ?', employeeId);
        this.scopeWhere(w, scope);
        if (!(await this.db.maybeOne(`SELECT e.id FROM employees e LEFT JOIN positions ps ON ps.id = e.position_id ${w}`, w.params))) throw forbidden();
      } else {
        const w = new Where().add('e.company_id = ?', user.companyId).add('e.id = ?', employeeId);
        scopeEmployees(w, user);
        if (!(await this.db.maybeOne(`SELECT e.id FROM employees e ${w}`, w.params))) throw notFound('Employee');
      }
      id = employeeId;
    }
    if (!id) throw badRequest('Choose an employee.', 'EMPLOYEE_REQUIRED');
    return id;
  }

  private async balanceItem(companyId: string, employeeId: string, leaveType: string, date: string): Promise<{ item: BalanceItem; hoursPerDay: number } | null> {
    if (!(ALLOWANCE_TYPES as readonly string[]).includes(leaveType)) return null;
    const b = await this.balance(companyId, employeeId, date);
    const item = b.types.find((t) => t.leaveType === leaveType);
    return item ? { item, hoursPerDay: b.hoursPerDay } : null;
  }

  // ---------- department minimum staff at work ----------

  /** Work days of an employee in a range (their schedule, minus holidays). */
  private async workDates(companyId: string, scheduleId: string | null, start: string, end: string) {
    const schedule = await this.ctx.scheduleFor(companyId, scheduleId);
    const holidays = await this.ctx.holidays(companyId, start, end);
    return dateRange(start, end).filter((d) => !holidays.has(d) && (!schedule || schedule.workDays.includes(isoWeekday(d))));
  }

  /**
   * Staffing of the employee's department on each work day of a period, as if the employee were away too: active
   * staff, how many are already on (pending / approved) leave of any type, and how many would be at work.
   * `excludeLeaveId`: an existing request of the employee that is the one being looked at.
   */
  async staffing(companyId: string, employeeId: string, start: string, end: string, excludeLeaveId?: string) {
    const emp = await this.db.maybeOne(
      `SELECT e.schedule_id, e.department_id, d.name AS department, d.min_staff_at_work FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id WHERE e.company_id = $1 AND e.id = $2`,
      [companyId, employeeId],
    );
    if (!emp?.department_id || emp.min_staff_at_work == null) return null;
    const total = (await this.db.one(`SELECT count(*)::int AS n FROM employees WHERE department_id = $1 AND status = 'active'`, [emp.department_id])).n as number;
    const rows = await this.db.query(
      `SELECT l.employee_id, l.start_date, l.end_date FROM leave_requests l JOIN employees e ON e.id = l.employee_id
        WHERE e.department_id = $1 AND e.status = 'active' AND l.employee_id <> $2 AND l.status IN ('pending', 'approved')
          AND l.start_date <= $4 AND l.end_date >= $3 AND ($5::uuid IS NULL OR l.id <> $5)`,
      [emp.department_id, employeeId, start, end, excludeLeaveId ?? null],
    );
    const days = (await this.workDates(companyId, emp.schedule_id, start, end)).map((date) => {
      const others = new Set(rows.filter((r) => String(r.start_date).slice(0, 10) <= date && String(r.end_date).slice(0, 10) >= date).map((r) => r.employee_id)).size;
      return { date, alreadyAway: others, atWork: Math.max(0, total - others - 1), ok: total - others - 1 >= emp.min_staff_at_work };
    });
    return { department: emp.department as string, minStaffAtWork: Number(emp.min_staff_at_work), total, days };
  }

  /** Staffing for the request form (own) or for approvers / staff (people they may see). */
  async staffingFor(user: AuthUser, q: { employeeId?: string; start: string; end: string; leaveId?: string }) {
    const id = await this.employeeFor(user, q.employeeId);
    return this.staffing(user.companyId!, id, q.start, q.end, q.leaveId);
  }

  async setMinStaff(companyId: string, departmentId: string, min: number | null, actor: AuthUser, ip: string) {
    const r = await this.db.maybeOne(
      `UPDATE departments SET min_staff_at_work = $3 WHERE company_id = $1 AND id = $2 RETURNING id, name, min_staff_at_work, (SELECT min_staff_at_work FROM departments WHERE id = $2) AS before`,
      [companyId, departmentId, min == null ? null : Math.round(min)],
    );
    if (!r) throw notFound('Department');
    await this.audit.log({ companyId, userId: actor.id, action: 'update', module: 'departments', recordId: departmentId, newValue: { name: r.name, minStaffAtWork: r.min_staff_at_work }, ip });
    return { id: r.id, name: r.name, minStaffAtWork: r.min_staff_at_work };
  }

  async create(user: AuthUser, dto: LeaveDto, ip: string) {
    const companyId = user.companyId!;
    if (!isIsoDate(dto.startDate)) throw badRequest('Dates are not valid.', 'BAD_DATE');
    const fixed = FIXED_LEAVE_DAYS[dto.leaveType];
    const byHours = !!(dto.startTime || dto.endTime);
    if (fixed) {
      // Maternity 90 / paternity 7 calendar days: the end date follows from the start date.
      if (byHours || dto.halfDay) throw badRequest('This leave is taken in full days.', 'BAD_RANGE');
      dto.endDate = addDays(dto.startDate, fixed - 1);
    }
    if (byHours) {
      if (!dto.startTime || !dto.endTime) throw badRequest('Choose the start and end time.', 'BAD_TIME');
      if (dto.halfDay) throw badRequest('Choose either half day or hours.', 'BAD_TIME');
      dto.endDate = dto.startDate;
    }
    if (!isIsoDate(dto.endDate)) throw badRequest('Dates are not valid.', 'BAD_DATE');
    if (dto.endDate < dto.startDate) throw badRequest('End date must be on or after the start date.', 'BAD_RANGE');
    if (daysBetween(dto.startDate, dto.endDate) > 180) throw badRequest('Leave can be at most 180 days per request.', 'BAD_RANGE');
    if (dto.halfDay && dto.startDate !== dto.endDate) throw badRequest('A half day must start and end on the same date.', 'BAD_RANGE');
    let employeeId = user.employeeId;
    if (dto.employeeId && dto.employeeId !== user.employeeId) {
      if (user.role === 'employee') throw forbidden();
      employeeId = dto.employeeId;
    }
    if (!employeeId) throw badRequest('Choose an employee.', 'EMPLOYEE_REQUIRED');
    const w = new Where().add('e.company_id = ?', companyId).add('e.id = ?', employeeId);
    if (employeeId !== user.employeeId) scopeEmployees(w, user);
    const emp = await this.db.maybeOne(`SELECT e.id, e.schedule_id, e.gender FROM employees e ${w}`, w.params);
    if (!emp) throw notFound('Employee');
    // Maternity (90 days) is for women, paternity (7 days) for men, when the profile says which.
    if ((dto.leaveType === 'maternity' && emp.gender === 'man') || (dto.leaveType === 'paternity' && emp.gender === 'woman')) {
      throw badRequest(emp.gender === 'man' ? 'Men take paternity leave (7 days).' : 'Women take maternity leave (90 days).', 'BAD_LEAVE_TYPE');
    }

    // Annual leave, if the company chose so: whole days only, and some working days in advance when employees ask for
    // themselves (HR entering it is not limited by the notice).
    const { annualNoticeDays, annualWholeDays } = (await this.ctx.get(companyId)).rules;
    if (annualWholeDays && dto.leaveType === 'annual' && (byHours || dto.halfDay)) throw badRequest('Annual leave is taken in full days.', 'BAD_RANGE');
    if (dto.leaveType === 'annual' && employeeId === user.employeeId) {
      const earliest = await this.annualEarliest(companyId);
      if (earliest && dto.startDate < earliest) {
        throw badRequest(
          `Annual leave must be requested at least ${annualNoticeDays} working days in advance. The earliest date you can choose is ${earliest}.`,
          'ANNUAL_NOTICE', { earliest },
        );
      }
    }

    let days: number;
    let hours: number | null = null;
    if (byHours) {
      const schedule = await this.ctx.scheduleFor(companyId, emp.schedule_id);
      if (!schedule) throw badRequest('There is no work schedule for this employee.', 'NO_SCHEDULE');
      const holiday = await this.ctx.holidayName(companyId, dto.startDate);
      if (holiday || !schedule.workDays.includes(isoWeekday(dto.startDate))) throw badRequest('That date is not a working day.', 'NO_WORKING_DAYS');
      const from = timeToMinutes(dto.startTime!);
      const to = timeToMinutes(dto.endTime!);
      const ws = timeToMinutes(schedule.startTime);
      const we = timeToMinutes(schedule.endTime);
      if (to <= from) throw badRequest('The end time must be after the start time.', 'BAD_TIME');
      if (from < ws || to > we) throw badRequest(`Choose times within working hours (${schedule.startTime.slice(0, 5)} – ${schedule.endTime.slice(0, 5)}).`, 'BAD_TIME');
      const lunch = schedule.lunchStart && schedule.lunchEnd
        ? Math.max(0, Math.min(to, timeToMinutes(schedule.lunchEnd)) - Math.max(from, timeToMinutes(schedule.lunchStart))) : 0;
      const minutes = to - from - lunch;
      const full = this.workdayMinutes(schedule);
      if (minutes <= 0) throw badRequest('Those hours are all in the lunch break.', 'BAD_TIME');
      if (minutes >= full) throw badRequest('That is the whole working day. Choose full day instead.', 'BAD_TIME');
      hours = Math.round((minutes / 60) * 100) / 100;
      days = Math.round((minutes / full) * 100) / 100;
    } else {
      days = await this.countDays(companyId, emp.schedule_id, dto.startDate, dto.endDate, !!dto.halfDay);
    }
    if (days <= 0) throw badRequest('There are no working days in that period.', 'NO_WORKING_DAYS');

    // Overlap: any pending / approved leave in the period, except two leaves by hours on the same day at different times.
    const others = await this.db.query(
      `SELECT start_time, end_time FROM leave_requests WHERE employee_id = $1 AND status IN ('pending', 'approved') AND start_date <= $3 AND end_date >= $2`,
      [employeeId, dto.startDate, dto.endDate],
    );
    const clash = others.some((o) => {
      if (!byHours || !o.start_time) return true;
      return timeToMinutes(String(o.start_time).slice(0, 5)) < timeToMinutes(dto.endTime!) && timeToMinutes(String(o.end_time).slice(0, 5)) > timeToMinutes(dto.startTime!);
    });
    if (clash) throw badRequest('You already have leave in that period.', 'LEAVE_OVERLAP');

    // Department rule: annual / special leave may not leave fewer than the minimum staff at work on any work day.
    if (STAFFING_TYPES.includes(dto.leaveType)) {
      const st = await this.staffing(companyId, employeeId, dto.startDate, dto.endDate);
      const bad = st?.days.find((d) => !d.ok);
      if (st && bad) {
        throw badRequest(
          `${st.department} needs at least ${st.minStaffAtWork} staff at work. On ${bad.date}, ${bad.alreadyAway} of ${st.total} are already on leave, so no one else can take leave that day. Choose other dates.`,
          'DEPT_MIN_STAFF', { department: st.department, minStaffAtWork: st.minStaffAtWork, total: st.total, date: bad.date, alreadyAway: bad.alreadyAway },
        );
      }
    }

    // Monthly limit: at most N days of this leave in each calendar month (approved + waiting, this request included).
    const allowance = (await this.policy(companyId)).allowances.find((a) => a.leaveType === dto.leaveType);
    if (allowance?.maxDaysPerMonth != null) {
      const max = allowance.maxDaysPerMonth;
      const perDay = await this.hoursPerDay(companyId, emp.schedule_id);
      for (const m of monthsIn(dto.startDate, dto.endDate)) {
        const need = byHours ? (hours ?? 0) / perDay : dto.halfDay ? 0.5 : await this.countDays(companyId, emp.schedule_id, m.from, m.to, false);
        if (need <= 0) continue;
        const taken = await this.daysInPeriod(companyId, employeeId, emp.schedule_id, dto.leaveType, monthOf(m.from), perDay);
        if (taken + need > max + 0.001) {
          const r = (x: number) => Math.round(x * 100) / 100;
          throw badRequest(
            `Monthly limit: at most ${max} days of this leave in ${m.from.slice(0, 7)}. Already taken or waiting: ${r(taken)} d; this request needs ${r(need)} d that month.`,
            'MONTHLY_LIMIT', { month: m.from.slice(0, 7), maxDays: max, takenDays: r(taken), needDays: r(need) },
          );
        }
      }
    }

    // Yearly allowance: the request's hours must fit in the hours left, or it is saved as unpaid leave.
    let leaveType = dto.leaveType;
    let requestedType: string | null = null;
    const bal = await this.balanceItem(companyId, employeeId, dto.leaveType, dto.startDate);
    if (bal) {
      const need = requestHours({ days, hours }, bal.hoursPerDay);
      if (need > bal.item.leftHours + 0.001) {
        if (bal.item.whenUsedUp === 'block') {
          const left = Math.max(0, bal.item.leftHours);
          throw badRequest(`Not enough leave left: ${left} h left, this request needs ${need} h.`, 'LEAVE_BALANCE', { leftHours: left, needHours: need });
        }
        requestedType = dto.leaveType;
        leaveType = 'unpaid';
      }
    }

    const r = await this.db.one(
      `INSERT INTO leave_requests (company_id, employee_id, leave_type, start_date, end_date, days, reason, start_time, end_time, hours, requested_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [companyId, employeeId, leaveType, dto.startDate, dto.endDate, days, dto.reason?.trim() || null, byHours ? dto.startTime : null, byHours ? dto.endTime : null, hours, requestedType],
    );
    await this.audit.log({ companyId, userId: user.id, action: 'request', module: 'leave_requests', recordId: r.id, newValue: { ...dto, leaveType, requestedType, days }, ip });
    const who = await this.db.one(
      `SELECT e.name, e.employee_code, e.department_id, e.branch_id, p.level FROM employees e LEFT JOIN positions p ON p.id = e.position_id WHERE e.id = $1`,
      [employeeId],
    );
    const perDayHours = await this.hoursPerDay(companyId, emp.schedule_id);
    const msg = adminMessages.newLeave(who.name, who.employee_code, {
      type: leaveType, start: dto.startDate, end: dto.endDate, days: Number(days),
      hours: requestHours({ days: Number(days), hours }, perDayHours),
      startTime: byHours ? dto.startTime : null, endTime: byHours ? dto.endTime : null, reason: dto.reason ?? null,
    });
    this.telegram.alertAdmins(companyId, 'requests', who.department_id, msg, [REVIEW]);
    // The department's leave approvers decide in the staff app; tell them on Telegram (if connected).
    for (const a of await this.approversFor(companyId, employeeId)) this.telegram.notifyEmployee(a, msg, [APPROVALS_BUTTON]);
    this.telegram.notifyGroups(companyId, 'leave', who.branch_id, msg, REVIEW_LEAVE, leaveKind(who.level));
    return this.get(user, r.id);
  }

  async get(user: AuthUser, id: string) {
    const w = new Where().add('l.company_id = ?', user.companyId).add('l.id = ?', id);
    if (user.role === 'employee') w.add('l.employee_id = ?', user.employeeId);
    else scopeEmployees(w, user, 'e', true);
    const r = await this.db.maybeOne(`${SELECT} ${w}`, w.params);
    if (!r) throw notFound('Leave request');
    return (await this.withHours(user.companyId!, [r]))[0];
  }

  /** HR/admin decide any request; managers decide for their departments (not their own). */
  async review(user: AuthUser, id: string, decision: 'approve' | 'reject', note: string | undefined, ip: string) {
    const current = await this.get(user, id);
    await this.decide(user, current, decision, note, ip, 'staff');
    return this.get(user, id);
  }

  private async decide(user: AuthUser, current: ReturnType<typeof mapLeave>, decision: 'approve' | 'reject', note: string | undefined, ip: string, via: 'staff' | 'approver') {
    if (current.status !== 'pending') throw badRequest('This request was already handled.', 'ALREADY_REVIEWED');
    if (current.employeeId === user.employeeId) throw forbidden('You cannot approve your own leave.', 'OWN_REQUEST');
    if (decision === 'approve') {
      await this.ctx.assertPayrollOpen(user.companyId!, [current.startDate, current.endDate]);
      // The allowance may have been lowered since the request: its hours are already held, so left < 0 is over.
      const bal = await this.balanceItem(user.companyId!, current.employeeId, current.leaveType, current.startDate);
      if (bal && bal.item.whenUsedUp === 'block' && bal.item.leftHours < -0.001) {
        throw badRequest(`Not enough leave left to approve this: ${hrs(-bal.item.leftHours)} h over the yearly allowance.`, 'LEAVE_BALANCE', { overHours: hrs(-bal.item.leftHours) });
      }
    }
    const status = decision === 'approve' ? 'approved' : 'rejected';
    const done = await this.db.maybeOne(
      `UPDATE leave_requests SET status = $2, approved_by = $3, approved_at = now(), review_note = $4 WHERE id = $1 AND status = 'pending' RETURNING id`,
      [current.id, status, user.id, note?.trim() || null],
    );
    if (!done) throw badRequest('This request was already handled.', 'ALREADY_REVIEWED');
    await this.audit.log({ companyId: user.companyId, userId: user.id, action: decision, module: 'leave_requests', recordId: current.id, oldValue: { status: 'pending' }, newValue: { status, note, via }, ip });
    this.telegram.notifyEmployee(current.employeeId, tgMessages.leave(decision, {
      type: current.leaveType, start: current.startDate, end: current.endDate, days: current.days,
      hours: (current as { leaveHours?: number | null }).leaveHours ?? current.hours, startTime: current.startTime, endTime: current.endTime,
    }, note), [{ text: { en: '🌴 My leave', km: '🌴 ច្បាប់របស់ខ្ញុំ' }, path: '/app/leave' }]);
  }

  // ---------- department leave approvers ----------

  /** Approvers of every department (admin: Departments page). */
  async approvers(companyId: string) {
    const rows = await this.db.query(
      `SELECT a.department_id, e.id, e.name, e.employee_code, e.status FROM department_approvers a JOIN employees e ON e.id = a.employee_id
        WHERE a.company_id = $1 ORDER BY e.name`,
      [companyId],
    );
    const map: Record<string, { id: string; name: string; employeeCode: string; status: string }[]> = {};
    for (const r of rows) (map[r.department_id] ??= []).push({ id: r.id, name: r.name, employeeCode: r.employee_code, status: r.status });
    return map;
  }

  async setApprovers(companyId: string, departmentId: string, employeeIds: string[], actor: AuthUser, ip: string) {
    const dep = await this.db.maybeOne('SELECT id, name FROM departments WHERE company_id = $1 AND id = $2', [companyId, departmentId]);
    if (!dep) throw notFound('Department');
    const ids = [...new Set(employeeIds)];
    if (ids.length) {
      const ok = await this.db.query(`SELECT id FROM employees WHERE company_id = $1 AND id = ANY($2::uuid[]) AND status = 'active'`, [companyId, ids]);
      if (ok.length !== ids.length) throw badRequest('Choose active employees of the company.', 'BAD_EMPLOYEE');
    }
    const before = (await this.approvers(companyId))[departmentId]?.map((a) => a.id) ?? [];
    await this.db.tx(async (tx) => {
      await tx.query('DELETE FROM department_approvers WHERE department_id = $1', [departmentId]);
      for (const id of ids) await tx.query('INSERT INTO department_approvers (company_id, department_id, employee_id) VALUES ($1, $2, $3)', [companyId, departmentId, id]);
      await this.audit.log({ companyId, userId: actor.id, action: 'update', module: 'department_approvers', recordId: departmentId, oldValue: { employeeIds: before }, newValue: { department: dep.name, employeeIds: ids }, ip }, tx);
    });
    return (await this.approvers(companyId))[departmentId] ?? [];
  }

  // ---------- top-level positions ----------

  async setPositionLevel(companyId: string, positionId: string, level: Level, actor: AuthUser, ip: string) {
    const r = await this.db.maybeOne(
      `UPDATE positions SET level = $3 WHERE company_id = $1 AND id = $2 RETURNING id, name, level, (SELECT level FROM positions WHERE id = $2) AS before`,
      [companyId, positionId, level],
    );
    if (!r) throw notFound('Position');
    await this.audit.log({ companyId, userId: actor.id, action: 'update', module: 'positions', recordId: positionId, newValue: { name: r.name, level }, ip });
    return { id: r.id, name: r.name, level: r.level };
  }

  async topApprovers(companyId: string) {
    return (await this.db.query(
      `SELECT e.id, e.name, e.employee_code AS "employeeCode", e.status FROM top_level_approvers a JOIN employees e ON e.id = a.employee_id
        WHERE a.company_id = $1 ORDER BY e.name`,
      [companyId],
    ));
  }

  async setTopApprovers(companyId: string, employeeIds: string[], actor: AuthUser, ip: string) {
    const ids = [...new Set(employeeIds)];
    if (ids.length) {
      const ok = await this.db.query(`SELECT id FROM employees WHERE company_id = $1 AND id = ANY($2::uuid[]) AND status = 'active'`, [companyId, ids]);
      if (ok.length !== ids.length) throw badRequest('Choose active employees of the company.', 'BAD_EMPLOYEE');
    }
    const before = (await this.topApprovers(companyId)).map((a: any) => a.id);
    await this.db.tx(async (tx) => {
      await tx.query('DELETE FROM top_level_approvers WHERE company_id = $1', [companyId]);
      for (const id of ids) await tx.query('INSERT INTO top_level_approvers (company_id, employee_id) VALUES ($1, $2)', [companyId, id]);
      await this.audit.log({ companyId, userId: actor.id, action: 'update', module: 'top_level_approvers', oldValue: { employeeIds: before }, newValue: { employeeIds: ids }, ip }, tx);
    });
    return this.topApprovers(companyId);
  }

  /** Manager-level people of each department: they approve the department's staff-level leave automatically. */
  async departmentManagers(companyId: string) {
    const rows = await this.db.query(
      `SELECT e.department_id, e.id, e.name, e.employee_code FROM employees e JOIN positions ps ON ps.id = e.position_id
        WHERE e.company_id = $1 AND e.status = 'active' AND ps.level = 'manager' AND e.department_id IS NOT NULL ORDER BY e.name`,
      [companyId],
    );
    const map: Record<string, { id: string; name: string; employeeCode: string }[]> = {};
    for (const r of rows) (map[r.department_id] ??= []).push({ id: r.id, name: r.name, employeeCode: r.employee_code });
    return map;
  }

  /**
   * Approvers who decide this employee's leave in the staff app (never the employee themself):
   * Staff -> managers of their department + department approvers; Manager and Top -> top-level approvers.
   */
  private async approversFor(companyId: string, employeeId: string): Promise<string[]> {
    const e = await this.db.one(
      `SELECT e.department_id, coalesce(ps.level, 'staff') AS level FROM employees e LEFT JOIN positions ps ON ps.id = e.position_id WHERE e.id = $1`,
      [employeeId],
    );
    if (e.level !== 'staff') {
      return (await this.db.query('SELECT employee_id FROM top_level_approvers WHERE company_id = $1 AND employee_id <> $2', [companyId, employeeId])).map((r) => r.employee_id);
    }
    if (!e.department_id) return [];
    const rows = await this.db.query(
      `SELECT employee_id FROM department_approvers WHERE department_id = $1 AND employee_id <> $2
       UNION
       SELECT e.id FROM employees e JOIN positions ps ON ps.id = e.position_id
        WHERE e.department_id = $1 AND e.id <> $2 AND e.status = 'active' AND ps.level = 'manager'`,
      [e.department_id, employeeId],
    );
    return rows.map((r) => r.employee_id);
  }

  /**
   * What the signed-in employee approves: staff-level people of departments (as a department approver, or as a
   * Manager-level person in that department), and/or Manager and Top-level people (as a top-level approver).
   */
  private async approverScope(user: AuthUser): Promise<{ departments: string[]; top: boolean }> {
    if (!user.employeeId) return { departments: [], top: false };
    const deps = (await this.db.query(
      `SELECT department_id FROM department_approvers WHERE company_id = $1 AND employee_id = $2
       UNION
       SELECT e.department_id FROM employees e JOIN positions ps ON ps.id = e.position_id
        WHERE e.id = $2 AND e.company_id = $1 AND e.status = 'active' AND ps.level = 'manager' AND e.department_id IS NOT NULL`,
      [user.companyId, user.employeeId],
    )).map((r) => r.department_id);
    const top = !!(await this.db.maybeOne('SELECT 1 FROM top_level_approvers WHERE company_id = $1 AND employee_id = $2', [user.companyId, user.employeeId]));
    return { departments: deps, top };
  }

  /** SQL condition: requests this approver may decide. */
  private scopeWhere(w: Where, scope: { departments: string[]; top: boolean }) {
    const parts: string[] = [];
    if (scope.departments.length) parts.push(`(e.department_id = ANY(?::uuid[]) AND ${IS_STAFF})`);
    if (scope.top) parts.push(IS_UPPER);
    w.add(`(${parts.join(' OR ')})`, ...(scope.departments.length ? [scope.departments] : []));
  }

  /** Staff app: is this person an approver, and how many requests wait for them. */
  async approvalSummary(user: AuthUser) {
    const scope = await this.approverScope(user);
    if (!scope.departments.length && !scope.top) return { isApprover: false, pending: 0, departments: [] as string[], topLevel: false };
    const w = new Where().add('l.company_id = ?', user.companyId).add(`l.status = 'pending'`).add('l.employee_id <> ?', user.employeeId);
    this.scopeWhere(w, scope);
    const r = await this.db.one(
      `SELECT count(*)::int AS n FROM leave_requests l JOIN employees e ON e.id = l.employee_id LEFT JOIN positions ps ON ps.id = e.position_id ${w}`,
      w.params,
    );
    const names = scope.departments.length ? await this.db.query('SELECT name FROM departments WHERE id = ANY($1::uuid[]) ORDER BY name', [scope.departments]) : [];
    return { isApprover: true, pending: r.n, departments: names.map((x) => x.name), topLevel: scope.top };
  }

  /** Staff app: requests this approver decides (pending, or the ones this person decided). */
  async approvals(user: AuthUser, status: 'pending' | 'done') {
    const scope = await this.approverScope(user);
    if (!scope.departments.length && !scope.top) return [];
    const w = new Where().add('l.company_id = ?', user.companyId).add('l.employee_id <> ?', user.employeeId);
    this.scopeWhere(w, scope);
    if (status === 'pending') w.add(`l.status = 'pending'`);
    else w.add(`l.status IN ('approved', 'rejected')`).add('l.approved_by = ?', user.id);
    const order = status === 'pending' ? `(${IS_UPPER}) DESC, l.start_date, l.created_at` : 'l.approved_at DESC';
    return this.withHours(user.companyId!, await this.db.query(`${SELECT} ${w} ORDER BY ${order} LIMIT 200`, w.params));
  }

  /** Staff app: an approver approves or rejects (not their own; only requests in their scope). */
  async decideAsApprover(user: AuthUser, id: string, decision: 'approve' | 'reject', note: string | undefined, ip: string) {
    const scope = await this.approverScope(user);
    if (!scope.departments.length && !scope.top) throw forbidden('You are not a leave approver.', 'NOT_APPROVER');
    const w = new Where().add('l.company_id = ?', user.companyId).add('l.id = ?', id);
    this.scopeWhere(w, scope);
    const r = await this.db.maybeOne(`${SELECT} ${w}`, w.params);
    if (!r) throw notFound('Leave request');
    const current = mapLeave(r);
    await this.decide(user, current, decision, note, ip, 'approver');
    return (await this.withHours(user.companyId!, [await this.db.one(`${SELECT} WHERE l.id = $1`, [id])]))[0];
  }

  /** Medical certificate (a photo) for sick leave: the employee while the request is pending, or staff. */
  async setCertificate(user: AuthUser, id: string, file: Express.Multer.File | undefined, ip: string) {
    const current = await this.get(user, id);
    if (current.leaveType !== 'sick') throw badRequest('A medical certificate is for sick leave.', 'NOT_SICK_LEAVE');
    const own = current.employeeId === user.employeeId;
    if (own && current.status !== 'pending') throw badRequest('This request was already handled.', 'ALREADY_REVIEWED');
    if (!own && user.role === 'employee') throw forbidden();
    const url = await this.uploads.saveImage(file, 'certificate');
    const old = await this.db.one('SELECT certificate_url FROM leave_requests WHERE id = $1', [id]);
    await this.db.query('UPDATE leave_requests SET certificate_url = $2 WHERE id = $1', [id, url]);
    if (old.certificate_url) this.uploads.remove(old.certificate_url);
    await this.audit.log({ companyId: user.companyId, userId: user.id, action: 'update', module: 'leave_requests', recordId: id, newValue: { certificate: true }, ip });
    return this.get(user, id);
  }

  async cancel(user: AuthUser, id: string, ip: string) {
    const r = await this.db.maybeOne(
      `UPDATE leave_requests SET status = 'cancelled' WHERE company_id = $1 AND id = $2 AND employee_id = $3 AND status = 'pending' RETURNING id`,
      [user.companyId, id, user.employeeId],
    );
    if (!r) throw badRequest('Only your own pending requests can be cancelled.', 'CANNOT_CANCEL');
    await this.audit.log({ companyId: user.companyId, userId: user.id, action: 'cancel', module: 'leave_requests', recordId: id, ip });
    return { ok: true };
  }
}

const uuid = new ParseUUIDPipe();

@ApiTags('Leave')
@ApiBearerAuth()
@Controller('leave')
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get()
  @ApiKeyRead()
  @ApiOperation({ summary: 'Leave requests (employees see their own).' })
  list(@CurrentUser() u: AuthUser, @Query() q: any) {
    requireCompany(u);
    return this.leave.list(u, {
      status: q.status,
      mine: q.mine === 'true',
      employeeId: /^[0-9a-f-]{36}$/i.test(q.employeeId || '') ? q.employeeId : undefined,
      from: DATE.test(q.from || '') ? q.from : undefined,
      to: DATE.test(q.to || '') ? q.to : undefined,
    });
  }

  @Get('rules')
  @ApiOperation({ summary: 'Leave form rules: earliest annual-leave date, maternity / paternity length, work day for leave by hours.' })
  leaveRules(@CurrentUser() u: AuthUser) {
    requireCompany(u);
    return this.leave.rules(u);
  }

  @Get('policy')
  @ApiOperation({ summary: 'Yearly leave allowance per leave type (counted in hours), leave year start, pro-rating, carry-over.' })
  leavePolicy(@CurrentUser() u: AuthUser) {
    return this.leave.policy(requireCompany(u));
  }

  @Put('policy')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Set the yearly leave allowance. Types not listed have no limit.' })
  setLeavePolicy(@Body() dto: LeavePolicyDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.leave.updatePolicy(requireCompany(u), dto, u, clientIp(req));
  }

  @Get('balances')
  @Roles(...STAFF_ROLES)
  @ApiKeyRead()
  @ApiOperation({ summary: 'Leave balance of every active employee (days and hours per type, maternity / paternity). date = a day in the leave year.' })
  leaveBalances(@CurrentUser() u: AuthUser, @Query('date') date?: string, @Query('departmentId') departmentId?: string, @Query('branchId') branchId?: string) {
    requireCompany(u);
    const id = (v?: string) => (/^[0-9a-f-]{36}$/i.test(v || '') ? v : undefined);
    return this.leave.balances(u, { date: DATE.test(date || '') && isIsoDate(date!) ? date : undefined, departmentId: id(departmentId), branchId: id(branchId) });
  }

  @Get('balance')
  @ApiKeyRead()
  @ApiOperation({ summary: 'Hours left of each limited leave type (own; staff may pass employeeId). date = a day in the leave year (default today).' })
  leaveBalance(@CurrentUser() u: AuthUser, @Query('employeeId') employeeId?: string, @Query('date') date?: string) {
    requireCompany(u);
    return this.leave.balanceFor(u, /^[0-9a-f-]{36}$/i.test(employeeId || '') ? employeeId : undefined, DATE.test(date || '') && isIsoDate(date!) ? date : undefined);
  }

  @Post()
  @ApiOperation({ summary: 'Request leave: full days, half day, or hours (startTime/endTime). Annual leave 2 working days ahead; maternity 90 / paternity 7 days.' })
  create(@Body() dto: LeaveDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    requireCompany(u);
    return this.leave.create(u, dto, clientIp(req));
  }

  @Get('approvers')
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Leave approvers of every department: { departmentId: [employees] }.' })
  approvers(@CurrentUser() u: AuthUser) {
    return this.leave.approvers(requireCompany(u));
  }

  @Get('staffing')
  @ApiOperation({ summary: "Department minimum staff at work: per work day, staff already on leave and at work if this employee is away (null = no rule)." })
  leaveStaffing(@CurrentUser() u: AuthUser, @Query('start') start: string, @Query('end') end: string, @Query('employeeId') employeeId?: string, @Query('leaveId') leaveId?: string) {
    requireCompany(u);
    if (!DATE.test(start || '') || !DATE.test(end || '') || !isIsoDate(start) || !isIsoDate(end) || end < start || daysBetween(start, end) > 180) throw badRequest('Dates are not valid.', 'BAD_DATE');
    const id = (v?: string) => (/^[0-9a-f-]{36}$/i.test(v || '') ? v : undefined);
    return this.leave.staffingFor(u, { employeeId: id(employeeId), start, end, leaveId: id(leaveId) });
  }

  @Put('min-staff/:departmentId')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Department rule: minimum staff at work (null = no limit). Annual / special leave below it is refused.' })
  setMinStaff(@Param('departmentId', uuid) departmentId: string, @Body() dto: MinStaffDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.leave.setMinStaff(requireCompany(u), departmentId, dto.minStaffAtWork ?? null, u, clientIp(req));
  }

  @Put('approvers/:departmentId')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Set the employees who approve this department\'s leave in the staff app (empty = HR / admins).' })
  setApprovers(@Param('departmentId', uuid) departmentId: string, @Body() dto: ApproversDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.leave.setApprovers(requireCompany(u), departmentId, dto.employeeIds, u, clientIp(req));
  }

  @Put('position-levels/:positionId')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Position level: staff; manager (approves staff leave of their department, own leave to top-level approvers); top (no scan, leave to top-level approvers).' })
  setPositionLevel(@Param('positionId', uuid) positionId: string, @Body() dto: PositionLevelDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.leave.setPositionLevel(requireCompany(u), positionId, dto.level, u, clientIp(req));
  }

  @Get('department-managers')
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Manager-level people per department (they approve the department\'s staff-level leave automatically).' })
  departmentManagers(@CurrentUser() u: AuthUser) {
    return this.leave.departmentManagers(requireCompany(u));
  }

  @Get('top-approvers')
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Special approvers for people in Top-level positions.' })
  topApprovers(@CurrentUser() u: AuthUser) {
    return this.leave.topApprovers(requireCompany(u));
  }

  @Put('top-approvers')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Set the special approvers for Top-level positions (empty = HR / admins).' })
  setTopApprovers(@Body() dto: ApproversDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.leave.setTopApprovers(requireCompany(u), dto.employeeIds, u, clientIp(req));
  }

  @Get('approvals/summary')
  @ApiOperation({ summary: 'Staff app: whether the signed-in employee approves leave, and how many requests wait.' })
  approvalSummary(@CurrentUser() u: AuthUser) {
    requireCompany(u);
    return this.leave.approvalSummary(u);
  }

  @Get('approvals')
  @ApiOperation({ summary: "Staff app: leave requests of the approver's departments (status=pending or done)." })
  approvals(@CurrentUser() u: AuthUser, @Query('status') status?: string) {
    requireCompany(u);
    return this.leave.approvals(u, status === 'done' ? 'done' : 'pending');
  }

  @Post('approvals/:id/approve')
  @HttpCode(200)
  approveAsApprover(@Param('id', uuid) id: string, @Body() dto: ReviewDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    requireCompany(u);
    return this.leave.decideAsApprover(u, id, 'approve', dto.note, clientIp(req));
  }

  @Post('approvals/:id/reject')
  @HttpCode(200)
  rejectAsApprover(@Param('id', uuid) id: string, @Body() dto: ReviewDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    requireCompany(u);
    return this.leave.decideAsApprover(u, id, 'reject', dto.note, clientIp(req));
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Roles(...STAFF_ROLES)
  approve(@Param('id', uuid) id: string, @Body() dto: ReviewDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    requireCompany(u);
    return this.leave.review(u, id, 'approve', dto.note, clientIp(req));
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Roles(...STAFF_ROLES)
  reject(@Param('id', uuid) id: string, @Body() dto: ReviewDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    requireCompany(u);
    return this.leave.review(u, id, 'reject', dto.note, clientIp(req));
  }

  @Post(':id/certificate')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Sick leave: attach a photo of the medical certificate (PNG / JPEG / WebP, max 2 MB).' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } }))
  certificate(@Param('id', uuid) id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() u: AuthUser, @Req() req: Request) {
    requireCompany(u);
    return this.leave.setCertificate(u, id, file, clientIp(req));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id', uuid) id: string, @CurrentUser() u: AuthUser, @Req() req: Request) {
    requireCompany(u);
    return this.leave.cancel(u, id, clientIp(req));
  }
}

@Module({ controllers: [LeaveController], providers: [LeaveService] })
export class LeaveModule {}
