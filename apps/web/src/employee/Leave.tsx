import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { addDays, daysAndHours, daysHours, LEAVE_TYPES, leavePeriod, longDate, shortDate, todayIso } from '../lib/format';
import { shrinkImage } from '../lib/image';
import { t } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Alert, Badge, Empty, ErrorText, Field, Loading, useAction, useConfirm, useLoad } from '../components/ui';
import { MobileTop } from './EmployeeApp';

export interface LeaveItem {
  id: string; employeeId: string; employeeCode: string; employeeName: string; department: string | null; position?: string | null; topLevel?: boolean; level?: 'staff' | 'manager' | 'top';
  leaveType: string; startDate: string; endDate: string; startTime?: string | null; endTime?: string | null; hours?: number | null; requestedType?: string | null;
  days: number; reason: string | null; status: string; approvedBy: string | null; approvedAt: string | null; reviewNote: string | null; createdAt: string;
  certificateUrl?: string | null; needsCertificate?: boolean;
  /** Hours of the request: leave by hours, or days x the employee's work-day hours. */
  leaveHours?: number | null;
}

export interface BalanceItem {
  leaveType: string; whenUsedUp: 'block' | 'unpaid'; allowanceHours: number; carriedHours: number; totalHours: number;
  usedHours: number; pendingHours: number; leftHours: number;
  /** Monthly limit in days (null = none), and days taken or waiting in the balance month. */
  maxDaysPerMonth?: number | null; monthUsedDays?: number;
  /** Option 2: this type cuts the one yearly total (total / left are the total's; used is this type's share). */
  shared?: boolean;
}
export interface FixedLeave { leaveType: 'maternity' | 'paternity'; days: number; takenDays: number }
export interface LeaveBalance {
  from: string; to: string; yearStart: 'calendar' | 'hire_date'; hoursPerDay: number; gender?: 'man' | 'woman' | null;
  types: BalanceItem[]; fixed?: FixedLeave[];
  /** Option 1: TOTAL of the types' balances. Option 2: the one yearly total every type cuts. */
  total?: { totalHours: number; usedHours: number; pendingHours: number; leftHours: number; carriedHours?: number };
  /** per_type = option 1 (a balance per leave type); total = option 2 (one yearly total). */
  mode?: 'per_type' | 'total';
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** "12 d 6 h" over "102 h" in a table cell. */
function DH({ hours, perDay, strong }: { hours: number; perDay: number; strong?: boolean }) {
  return (
    <>
      <span style={strong ? { fontWeight: 650, color: hours < 0 ? 'var(--bad)' : undefined } : undefined}>{daysHours(hours, perDay)}</span>
      <div style={{ fontSize: 12, fontWeight: strong ? 650 : 500, color: hours < 0 ? 'var(--bad)' : 'var(--primary)' }}>{t('{n} h', { n: r2(hours) })}</div>
    </>
  );
}

/**
 * Leave balance of the leave year in days and hours: per year, used (approved + waiting) and remaining for each type
 * with an allowance (annual, sick, special: each its own balance), a TOTAL row adding them up, and maternity (women) /
 * paternity (men), which has a fixed length and is not in the total.
 */
export function BalanceCard({ balance, title }: { balance: LeaveBalance; title?: string }) {
  const fixed = balance.fixed ?? [];
  if (!balance.types.length && !fixed.length) return null;
  const pd = balance.hoursPerDay || 8;
  const year = balance.from.slice(0, 4) === balance.to.slice(0, 4) ? balance.from.slice(0, 4) : `${shortDate(balance.from)} → ${shortDate(balance.to)}`;
  return (
    <div className="card card-pad stack tight">
      <div className="row between">
        <strong>{title ?? t('My leave balance {year}', { year })}</strong>
        <span className="faint small">{t('1 day = {n} h', { n: pd })}</span>
      </div>
      <div className="table-wrap">
        {/* Fixed columns so all four fit on a phone; headers wrap. */}
        <table className="table balance-table" style={{ fontSize: 13, tableLayout: 'fixed', width: '100%' }}>
          <colgroup><col style={{ width: '31%' }} /><col style={{ width: '23%' }} /><col style={{ width: '23%' }} /><col style={{ width: '23%' }} /></colgroup>
          <thead><tr><th>{t('Leave type')}</th><th className="num">{t('Balance leave')}</th><th className="num">{t('Balance used')}</th><th className="num">{t('Balance remain')}</th></tr></thead>
          <tbody>
            {balance.mode === 'total' && balance.total && (
              <tr className="balance-total">
                <td>
                  {t('Yearly total')}
                  {(balance.total.carriedHours ?? 0) > 0 && <div className="faint" style={{ fontSize: 11, fontWeight: 400 }}>{t('{n} carried from last year', { n: daysHours(balance.total.carriedHours!, pd) })}</div>}
                </td>
                <td className="num"><DH hours={balance.total.totalHours} perDay={pd} /></td>
                <td className="num"><DH hours={balance.total.usedHours + balance.total.pendingHours} perDay={pd} /></td>
                <td className="num"><DH hours={balance.total.leftHours} perDay={pd} strong /></td>
              </tr>
            )}
            {balance.mode === 'total' && balance.types.map((b) => (
              <tr key={b.leaveType}>
                <td>
                  ↳ {LEAVE_TYPES[b.leaveType] ?? b.leaveType}
                  {b.maxDaysPerMonth != null && <div className="faint" style={{ fontSize: 11 }}>{t('max {n} d / month', { n: b.maxDaysPerMonth })}</div>}
                  {b.pendingHours > 0 && <div className="faint" style={{ fontSize: 11 }}>{t('{n} waiting for approval', { n: daysHours(b.pendingHours, pd) })}</div>}
                </td>
                <td className="num faint">—</td>
                <td className="num"><DH hours={b.usedHours + b.pendingHours} perDay={pd} /></td>
                <td className="num faint">—</td>
              </tr>
            ))}
            {balance.mode !== 'total' && balance.types.map((b) => {
              return (
                <tr key={b.leaveType}>
                  <td>
                    {LEAVE_TYPES[b.leaveType] ?? b.leaveType}
                    {b.maxDaysPerMonth != null && <div className="faint" style={{ fontSize: 11 }}>{t('max {n} d / month', { n: b.maxDaysPerMonth })}</div>}
                    {b.carriedHours > 0 && <div className="faint" style={{ fontSize: 11 }}>{t('{n} carried from last year', { n: daysHours(b.carriedHours, pd) })}</div>}
                    {b.pendingHours > 0 && <div className="faint" style={{ fontSize: 11 }}>{t('{n} waiting for approval', { n: daysHours(b.pendingHours, pd) })}</div>}
                  </td>
                  <td className="num"><DH hours={b.totalHours} perDay={pd} /></td>
                  <td className="num"><DH hours={b.usedHours + b.pendingHours} perDay={pd} /></td>
                  <td className="num"><DH hours={b.leftHours} perDay={pd} strong /></td>
                </tr>
              );
            })}
            {balance.mode !== 'total' && balance.total && balance.types.length > 1 && (
              <tr className="balance-total">
                <td>{t('TOTAL')}</td>
                <td className="num"><DH hours={balance.total.totalHours} perDay={pd} /></td>
                <td className="num"><DH hours={balance.total.usedHours + balance.total.pendingHours} perDay={pd} /></td>
                <td className="num"><DH hours={balance.total.leftHours} perDay={pd} strong /></td>
              </tr>
            )}
            {fixed.map((x) => (
              <tr key={x.leaveType}>
                <td>{LEAVE_TYPES[x.leaveType]} <Badge tone="info">{x.leaveType === 'maternity' ? t('Woman') : t('Man')}</Badge></td>
                <td className="num">{t('{n} d', { n: x.days })}</td>
                <td className="num">{t('{n} d', { n: x.takenDays })}</td>
                <td className="num"><b>{t('{n} d', { n: Math.max(0, x.days - x.takenDays) })}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * For approvers (staff app and admin Mini App): the requester's balance of the requested type in the leave year of
 * the request. A waiting request already holds its hours, so "left" is what remains if it is approved.
 */
export function RequesterBalance({ leave }: { leave: LeaveItem }) {
  const { data } = useLoad(
    () => api<LeaveBalance>('/leave/balance', { query: { employeeId: leave.employeeId, date: leave.startDate } }).catch(() => null),
    [leave.employeeId, leave.startDate],
  );
  if (!data) return null;
  const pd = data.hoursPerDay || 8;
  const b = data.types.find((x) => x.leaveType === leave.leaveType);
  const fixed = (data.fixed ?? []).find((x) => x.leaveType === leave.leaveType);
  const parts: string[] = [];
  if (b) {
    parts.push(t('{type}: {left} left of {total}', { type: b.shared ? t('Yearly total') : LEAVE_TYPES[b.leaveType] ?? b.leaveType, left: daysAndHours(b.leftHours, pd), total: daysAndHours(b.totalHours, pd) }));
    if (b.maxDaysPerMonth != null) parts.push(t('max {n} d / month', { n: b.maxDaysPerMonth }));
  } else if (fixed) {
    parts.push(t('{type}: {n} d', { type: LEAVE_TYPES[fixed.leaveType], n: fixed.days }));
  }
  if (data.mode !== 'total' && data.total && data.types.length > 1) parts.push(t('TOTAL {left} left of {total}', { left: daysAndHours(data.total.leftHours, pd), total: daysAndHours(data.total.totalHours, pd) }));
  if (!parts.length) return null;
  const low = b ? b.leftHours < 0 : false;
  return <div className="small" style={{ color: low ? 'var(--bad)' : 'var(--text-2)' }}><Icon name="calendar" size={13} /> {parts.join(' · ')}</div>;
}

export interface Staffing { department: string; minStaffAtWork: number; total: number; days: { date: string; alreadyAway: number; atWork: number; ok: boolean }[] }

/** Department minimum staff: load the staffing of a period (null when the department has no rule). */
function useStaffing(q: { employeeId?: string; start: string; end: string; leaveId?: string } | null) {
  return useLoad(
    () => (q && q.start && q.end && q.end >= q.start
      ? api<Staffing | Record<string, never> | null>('/leave/staffing', { query: q }).then((r) => (r && 'days' in r ? (r as Staffing) : null)).catch(() => null)
      : Promise.resolve(null)),
    [q?.employeeId, q?.start, q?.end, q?.leaveId],
  );
}

/** For approvers: staff of the department at work on each day if this annual / special request is approved. */
export function StaffingLine({ leave }: { leave: LeaveItem }) {
  const limited = leave.status === 'pending' && ['annual', 'special', 'personal'].includes(leave.leaveType);
  const { data } = useStaffing(limited ? { employeeId: leave.employeeId, start: leave.startDate, end: leave.endDate, leaveId: leave.id } : null);
  if (!data || !data.days.length) return null;
  const short = data.days.some((d) => !d.ok);
  const shown = data.days.length > 6 ? data.days.filter((d) => !d.ok).slice(0, 6) : data.days;
  return (
    <div className="small" style={{ color: short ? 'var(--bad)' : 'var(--text-2)' }}>
      <Icon name="users" size={13} /> {t('{dept} at work if approved', { dept: data.department })}: {shown.map((d) => t('{date} {n} of {total}', { date: shortDate(d.date), n: d.atWork, total: data.total })).join(' · ')}
      {' '}({t('minimum {n}', { n: data.minStaffAtWork })})
    </div>
  );
}

/** Sick leave of 2 days or more: link to the medical certificate, or a warning that there is none (HR decides). */
export function CertificateNote({ leave }: { leave: LeaveItem }) {
  if (!leave.needsCertificate) return null;
  return leave.certificateUrl
    ? <div className="small"><a href={leave.certificateUrl} target="_blank" rel="noreferrer"><Icon name="file" size={14} /> {t('Medical certificate')}</a></div>
    : <div><Badge tone="warn">{t('No medical certificate')}</Badge></div>;
}

/** Upload a photo of the medical certificate for a sick-leave request. */
async function uploadCertificate(id: string, file: File) {
  const form = new FormData();
  form.append('file', await shrinkImage(file, 1600, 0.85));
  return api<LeaveItem>(`/leave/${id}/certificate`, { form });
}

export const REQUEST_TONE: Record<string, string> = { pending: 'warn', approved: 'good', rejected: 'bad', cancelled: 'muted' };
export const REQUEST_STATUS: Record<string, string> = { pending: t('Pending'), approved: t('Approved'), rejected: t('Rejected'), cancelled: t('Cancelled') };

export function LeaveScreen() {
  const { data, error, loading, reload } = useLoad(() => api<LeaveItem[]>('/leave', { query: { mine: true } }), []);
  const balance = useLoad(() => api<LeaveBalance>('/leave/balance'), []);
  const confirm = useConfirm();
  const { run } = useAction();
  return (
    <>
      <MobileTop title={t('Leave')} back={false} right={<Link className="btn primary sm" to="/app/leave/new"><Icon name="plus" size={16} />{t('Request')}</Link>} />
      <div className="m-page">
        {balance.data && <BalanceCard balance={balance.data} />}
        {loading && <Loading />}
        <ErrorText error={error} />
        {data && data.length === 0 && <div className="card"><Empty icon="leave">{t('No leave requests yet.')}</Empty></div>}
        {data?.map((l) => (
          <div className="card card-pad stack tight" key={l.id}>
            <div className="row between">
              <strong>{LEAVE_TYPES[l.leaveType] ?? l.leaveType}</strong>
              <Badge tone={REQUEST_TONE[l.status]}>{REQUEST_STATUS[l.status] ?? l.status[0].toUpperCase() + l.status.slice(1)}</Badge>
            </div>
            <div className="muted">{leavePeriod(l)}</div>
            {l.requestedType && <div className="small" style={{ color: 'var(--warn)' }}>{t('Asked as {type}: its yearly hours were used up, so it is unpaid leave.', { type: LEAVE_TYPES[l.requestedType] ?? l.requestedType })}</div>}
            {l.reason && <div className="small">{l.reason}</div>}
            <CertificateNote leave={l} />
            {l.needsCertificate && !l.certificateUrl && l.status === 'pending' && (
              <label className="btn sm" style={{ alignSelf: 'flex-start' }}>
                <Icon name="upload" size={16} />{t('Add medical certificate')}
                <input type="file" accept="image/*" hidden onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file && await run(() => uploadCertificate(l.id, file), t('Medical certificate added'))) reload();
                }} />
              </label>
            )}
            {l.reviewNote && <div className="small faint">{t('Note: {note}', { note: l.reviewNote })}</div>}
            {l.status === 'pending' && (
              <div>
                <button
                  className="btn sm danger"
                  onClick={async () => {
                    if ((await confirm({ title: t('Cancel this request?'), message: t('Your leave request will be withdrawn.'), confirm: t('Cancel request'), danger: true })) === false) return;
                    await run(() => api(`/leave/${l.id}/cancel`, { method: 'POST' }), t('Request cancelled'));
                    reload();
                  }}
                >
                  {t('Cancel request')}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

interface LeaveRules {
  gender?: 'man' | 'woman' | null; sickCertificateDays?: number;
  annualNoticeWorkdays: number; annualEarliest: string | null; annualWholeDays: boolean; maternityDays: number; paternityDays: number;
  workday: { startTime: string; endTime: string; lunchStart: string | null; lunchEnd: string | null; hours: number; workDays: number[] } | null;
}

/** Leave types staff can request (maternity becomes paternity for men). */
const REQUEST_TYPES = ['annual', 'sick', 'special', 'personal', 'maternity'];

const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

export function NewLeaveScreen() {
  const navigate = useNavigate();
  const rules = useLoad(() => api<LeaveRules>('/leave/rules'), []);
  const [form, setForm] = useState({ leaveType: 'annual', startDate: todayIso(), endDate: todayIso(), startTime: '', endTime: '', reason: '' });
  const [duration, setDuration] = useState<'days' | 'half' | 'hours'>('days');
  const [gender, setGender] = useState<'' | 'man' | 'woman'>('');
  const [certificate, setCertificate] = useState<File | null>(null);
  const { busy, error, run, setError } = useAction();
  const r = rules.data;
  // Gender on the employee profile: maternity (women, 90 days) or paternity (men, 7 days) without asking.
  const profileGender = r?.gender ?? null;
  useEffect(() => { if (profileGender) setGender(profileGender); }, [profileGender]);
  const annual = form.leaveType === 'annual';
  const maternity = form.leaveType === 'maternity';
  const fixedDays = maternity && gender ? (gender === 'man' ? r?.paternityDays ?? 7 : r?.maternityDays ?? 90) : 0;
  // Each company chooses: notice for annual leave (null = none), and full days only.
  const earliest = r?.annualEarliest ?? null;
  const wholeDays = annual && !!r?.annualWholeDays;
  const minDate = annual && earliest ? earliest : undefined;
  const endDate = fixedDays ? addDays(form.startDate, fixedDays - 1) : duration === 'days' ? form.endDate : form.startDate;
  // Hours left in the leave year of the start date.
  const balance = useLoad(() => api<LeaveBalance>('/leave/balance', { query: { date: form.startDate } }), [form.startDate]);

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v, ...(k === 'startDate' && v > f.endDate ? { endDate: v } : {}) }));
  // When the rules arrive: annual leave starts on the earliest allowed (recommended) date.
  useEffect(() => {
    if (earliest && form.leaveType === 'annual' && form.startDate < earliest) {
      setForm((f) => ({ ...f, startDate: earliest, endDate: f.endDate < earliest ? earliest : f.endDate }));
    }
  }, [r]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseType = (type: string) => {
    setForm((f) => {
      const next = { ...f, leaveType: type };
      // Annual leave: move the dates to the earliest allowed date (the recommended one).
      if (type === 'annual' && earliest && f.startDate < earliest) { next.startDate = earliest; if (next.endDate < next.startDate) next.endDate = next.startDate; }
      return next;
    });
    if (type === 'maternity' || (type === 'annual' && r?.annualWholeDays)) setDuration('days');
  };
  const chooseDuration = (d: 'days' | 'half' | 'hours') => {
    setDuration(d);
    if (d === 'hours' && r?.workday && !form.startTime) setForm((f) => ({ ...f, startTime: r.workday!.startTime, endTime: `${String(Math.floor(toMin(r.workday!.startTime) / 60) + 2).padStart(2, '0')}:${r.workday!.startTime.slice(3)}` }));
  };

  // Hours of leave (lunch break not counted).
  let hours = 0;
  if (duration === 'hours' && form.startTime && form.endTime && r?.workday) {
    const a = toMin(form.startTime), b = toMin(form.endTime);
    const lunch = r.workday.lunchStart && r.workday.lunchEnd ? Math.max(0, Math.min(b, toMin(r.workday.lunchEnd)) - Math.max(a, toMin(r.workday.lunchStart))) : 0;
    hours = Math.max(0, Math.round(((b - a - lunch) / 60) * 100) / 100);
  }

  // Work days in the period (schedule work days; holidays are skipped by the server, so this can be a little more).
  let workDays = 0;
  if (duration === 'days' && form.startDate && endDate >= form.startDate) {
    for (let d = form.startDate, i = 0; d <= endDate && i < 400; d = addDays(d, 1), i++) {
      const wd = new Date(`${d}T00:00:00Z`).getUTCDay() || 7;
      if (!r?.workday || r.workday.workDays.includes(wd)) workDays++;
    }
  }
  // Sick leave of 2 days or more: a photo of the medical certificate (without one, HR decides).
  const sick = form.leaveType === 'sick';
  const needsCertificate = sick && duration === 'days' && workDays >= (r?.sickCertificateDays ?? 2);

  // Hours this request takes from the yearly allowance.
  const bal = balance.data?.types.find((b) => b.leaveType === form.leaveType) ?? null;
  const perDay = balance.data?.hoursPerDay || r?.workday?.hours || 8;
  let needHours = 0;
  if (bal) needHours = r2(duration === 'hours' ? hours : duration === 'half' ? perDay / 2 : workDays * perDay);
  const afterHours = bal ? r2(bal.leftHours - needHours) : 0;
  // Department minimum staff at work (annual / special leave only).
  const staffing = useStaffing(['annual', 'special', 'personal'].includes(form.leaveType) ? { start: form.startDate, end: endDate } : null);
  const dh = (h: number) => daysAndHours(h, perDay);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (maternity && !gender) return setError(new Error(t('Choose Man or Woman.')));
    if (minDate && form.startDate < minDate) return setError(new Error(t('The earliest date you can choose is {date}.', { date: longDate(minDate) })));
    const body: Record<string, unknown> = {
      leaveType: maternity && gender === 'man' ? 'paternity' : form.leaveType,
      startDate: form.startDate,
      endDate,
      halfDay: duration === 'half' && !maternity,
      reason: form.reason || undefined,
    };
    if (duration === 'hours' && !maternity) { body.startTime = form.startTime; body.endTime = form.endTime; }
    const created = await run(() => api<LeaveItem>('/leave', { body }), t('Leave requested'));
    if (!created) return;
    if (needsCertificate && certificate && created.leaveType === 'sick') {
      // The request is saved; if the photo fails it can be added again from the leave list.
      await run(() => uploadCertificate(created.id, certificate), t('Medical certificate added'));
    }
    navigate('/app/leave', { replace: true });
  }

  return (
    <>
      <MobileTop title={t('Request leave')} />
      <form className="m-page" onSubmit={submit}>
        <Field label={t('Type of leave')} htmlFor="lt">
          <select id="lt" className="select input lg" value={form.leaveType} onChange={(e) => chooseType(e.target.value)}>
            {REQUEST_TYPES.map((k) => [k, LEAVE_TYPES[k]] as const).map(([k, v]) => (
              <option key={k} value={k}>{k === 'maternity' ? (profileGender === 'man' ? t('Paternity leave') : profileGender === 'woman' ? t('Maternity leave') : t('Maternity / paternity leave')) : v}</option>
            ))}
          </select>
        </Field>

        {annual && r && earliest && (
          <Alert tone="info">
            {t('Annual leave must be requested at least {n} working days in advance. The earliest date that can be selected is {date}.', { n: r.annualNoticeWorkdays, date: longDate(earliest) })}
          </Alert>
        )}

        {maternity && !profileGender && (
          <div className="stack tight">
            <span className="small" style={{ fontWeight: 600 }}>{t('Leave for')}</span>
            <div className="choice-row">
              <button type="button" className={`choice${gender === 'man' ? ' on' : ''}`} onClick={() => setGender('man')}>
                <strong>{t('Man')}</strong><span>{t('Paternity leave')} · {t('{n} days', { n: r?.paternityDays ?? 7 })}</span>
              </button>
              <button type="button" className={`choice${gender === 'woman' ? ' on' : ''}`} onClick={() => setGender('woman')}>
                <strong>{t('Woman')}</strong><span>{t('Maternity leave')} · {t('{n} days', { n: r?.maternityDays ?? 90 })}</span>
              </button>
            </div>
          </div>
        )}

        {!maternity && !wholeDays && (
          <div className="choice-row three">
            {(['days', 'half', 'hours'] as const).map((d) => (
              <button key={d} type="button" className={`choice small${duration === d ? ' on' : ''}`} onClick={() => chooseDuration(d)}>
                {d === 'days' ? t('Full days') : d === 'half' ? t('Half day') : t('Hours')}
              </button>
            ))}
          </div>
        )}

        {duration === 'days' || maternity ? (
          <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Field label={t('From')} htmlFor="sd"><input id="sd" type="date" className="input lg" value={form.startDate} min={minDate} onChange={(e) => set('startDate', e.target.value)} required /></Field>
            <Field label={t('To')} htmlFor="ed"><input id="ed" type="date" className="input lg" value={endDate} min={form.startDate} disabled={!!fixedDays || maternity} onChange={(e) => set('endDate', e.target.value)} required /></Field>
          </div>
        ) : (
          <Field label={t('Date')} htmlFor="sd"><input id="sd" type="date" className="input lg" value={form.startDate} min={minDate} onChange={(e) => set('startDate', e.target.value)} required /></Field>
        )}

        {maternity && gender && (
          <Alert tone="info">
            {gender === 'man'
              ? t('Paternity leave: {n} days, from {from} to {to}.', { n: fixedDays, from: longDate(form.startDate), to: longDate(endDate) })
              : t('Maternity leave: {n} days, from {from} to {to}.', { n: fixedDays, from: longDate(form.startDate), to: longDate(endDate) })}
          </Alert>
        )}

        {duration === 'hours' && !maternity && (
          <>
            <div className="grid2" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <Field label={t('From time')} htmlFor="st"><input id="st" type="time" className="input lg" value={form.startTime} min={r?.workday?.startTime} max={r?.workday?.endTime} onChange={(e) => set('startTime', e.target.value)} required /></Field>
              <Field label={t('To time')} htmlFor="et"><input id="et" type="time" className="input lg" value={form.endTime} min={form.startTime || r?.workday?.startTime} max={r?.workday?.endTime} onChange={(e) => set('endTime', e.target.value)} required /></Field>
            </div>
            <div className="small muted">
              {hours > 0 ? <b>{t('{n} h of leave', { n: hours })}</b> : null}
              {r?.workday && <> {hours > 0 ? '· ' : ''}{t('Working hours {start} – {end}', { start: r.workday.startTime, end: r.workday.endTime })}{r.workday.lunchStart ? ` · ${t('lunch {start} – {end} not counted', { start: r.workday.lunchStart, end: r.workday.lunchEnd })}` : ''}</>}
            </div>
          </>
        )}

        {needsCertificate && (
          <div className="stack tight">
            <Alert tone="warn">{t('Sick leave of {n} days or more: add a photo of your medical certificate. Without one, HR decides.', { n: r?.sickCertificateDays ?? 2 })}</Alert>
            <label className="btn block">
              <Icon name="upload" size={18} />{certificate ? certificate.name : t('Take photo / choose file')}
              <input type="file" accept="image/*" hidden onChange={(e) => setCertificate(e.target.files?.[0] ?? null)} />
            </label>
          </div>
        )}

        {staffing.data && staffing.data.days.some((d) => !d.ok) && (
          <Alert tone="bad">
            {(() => {
              const st = staffing.data!;
              const bad = st.days.find((d) => !d.ok)!;
              return t('{dept} needs at least {min} staff at work. On {date}, {away} of {total} are already on leave, so no one else can take leave that day. Choose other dates.', {
                dept: st.department, min: st.minStaffAtWork, date: longDate(bad.date), away: bad.alreadyAway, total: st.total,
              });
            })()}
          </Alert>
        )}

        {bal && !maternity && bal.maxDaysPerMonth != null && (
          <Alert tone={(bal.monthUsedDays ?? 0) >= bal.maxDaysPerMonth ? 'bad' : 'info'}>
            {t('Monthly limit: at most {max} days of {type} a month. In {month}: {used} days taken or waiting.', {
              max: bal.maxDaysPerMonth, type: LEAVE_TYPES[bal.leaveType] ?? bal.leaveType, month: form.startDate.slice(0, 7), used: bal.monthUsedDays ?? 0,
            })}
          </Alert>
        )}

        {bal && !maternity && (
          <Alert tone={afterHours < 0 ? (bal.whenUsedUp === 'block' ? 'bad' : 'warn') : 'info'}>
            {t('{type}: {left} left ({hours} h).', { type: bal.shared ? t('Yearly total') : LEAVE_TYPES[bal.leaveType] ?? bal.leaveType, left: dh(Math.max(0, bal.leftHours)), hours: r2(Math.max(0, bal.leftHours)) })}{' '}
            {needHours > 0 && (afterHours >= 0
              ? t('This request: {n}, {after} left after.', { n: dh(needHours), after: dh(afterHours) })
              : bal.whenUsedUp === 'block'
                ? t('This request needs {n}: not enough left.', { n: dh(needHours) })
                : t('This request needs {n}: not enough left, so it will be saved as unpaid leave.', { n: dh(needHours) }))}
          </Alert>
        )}

        <Field label={t('Reason')} htmlFor="rs">
          <textarea id="rs" className="textarea" maxLength={500} value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder={t('Optional')} />
        </Field>
        {!maternity && <p className="faint small">{t('Only working days are counted; weekends and public holidays are skipped.')}</p>}
        <ErrorText error={error || rules.error} />
        <button className="btn primary lg block" disabled={busy}>{busy ? t('Sending…') : t('Send request')}</button>
      </form>
    </>
  );
}
