import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { LEAVE_TYPES } from '../lib/format';
import { t } from '../lib/i18n';
import { ErrorText, Field, Loading, Switch, useAction, useLoad } from '../components/ui';

type WhenUsedUp = 'block' | 'unpaid';
type Mode = 'per_type' | 'total';
interface Allowance { leaveType: string; daysPerYear: number | null; whenUsedUp: WhenUsedUp; carryOverMaxHours: number | null; maxDaysPerMonth?: number | null }
interface Total { daysPerYear: number; whenUsedUp: WhenUsedUp; carryOverMaxHours: number | null }
interface Policy { yearStart: 'calendar' | 'hire_date'; prorateNewStaff: boolean; allowances: Allowance[]; mode?: Mode; total?: Total | null }

/** Leave types with a yearly balance set by the company (maternity / paternity are fixed lengths). */
const TYPES = ['annual', 'sick', 'special', 'personal'];
/** Example work day for the "= hours" column: the real hours come from each employee's work schedule. */
const EXAMPLE_HOURS = 8;

type Carry = 'none' | 'all' | 'limit';
/** One editable row: days blank = no yearly limit; carry-over none / all / up to N hours. */
interface Row { days: string; month: string; whenUsedUp: WhenUsedUp; carry: Carry; carryHours: string }
/** Option 2: the one yearly total. */
interface TotalRow { days: string; whenUsedUp: WhenUsedUp; carry: Carry; carryHours: string }

const carryOf = (h: number | null | undefined): Carry => (h === null ? 'all' : h && h > 0 ? 'limit' : 'none');

function toRows(p: Policy): Record<string, Row> {
  const rows: Record<string, Row> = {};
  for (const type of TYPES) {
    const a = p.allowances.find((x) => x.leaveType === type);
    rows[type] = a
      ? {
        days: a.daysPerYear != null ? String(a.daysPerYear) : '', month: a.maxDaysPerMonth != null ? String(a.maxDaysPerMonth) : '', whenUsedUp: a.whenUsedUp,
        carry: carryOf(a.carryOverMaxHours), carryHours: a.carryOverMaxHours ? String(a.carryOverMaxHours) : '24',
      }
      : { days: '', month: '', whenUsedUp: 'block', carry: 'none', carryHours: '24' };
  }
  return rows;
}

const toTotal = (p: Policy): TotalRow => ({
  days: p.total ? String(p.total.daysPerYear) : '', whenUsedUp: p.total?.whenUsedUp ?? 'block',
  carry: carryOf(p.total ? p.total.carryOverMaxHours : 0), carryHours: p.total?.carryOverMaxHours ? String(p.total.carryOverMaxHours) : '24',
});

/** "When used up" and "roll over" controls (per type in option 1, once for the total in option 2). */
function UsedUpSelect({ value, disabled, onChange }: { value: WhenUsedUp; disabled: boolean; onChange: (v: WhenUsedUp) => void }) {
  return (
    <select className="select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as WhenUsedUp)}>
      <option value="block">{t('Refuse the request')}</option>
      <option value="unpaid">{t('Save it as unpaid leave')}</option>
    </select>
  );
}
function CarryInput({ carry, hours, disabled, onChange }: { carry: Carry; hours: string; disabled: boolean; onChange: (p: { carry?: Carry; carryHours?: string }) => void }) {
  return (
    <div className="row" style={{ gap: 6 }}>
      <select className="select" value={carry} disabled={disabled} onChange={(e) => onChange({ carry: e.target.value as Carry })}>
        <option value="none">{t('No')}</option>
        <option value="limit">{t('Up to')}</option>
        <option value="all">{t('All')}</option>
      </select>
      {carry === 'limit' && <input className="input" type="number" min={0.5} step={0.5} style={{ width: 80 }} value={hours} disabled={disabled} aria-label={t('Most hours to carry over')} onChange={(e) => onChange({ carryHours: e.target.value })} />}
      {carry === 'limit' && <span className="muted small">h</span>}
    </div>
  );
}

/**
 * Settings → Leave allowance. Option 1: a balance per leave type. Option 2: one yearly total that every annual, sick,
 * special and personal leave cuts; each type keeps its max days per month. Counted in hours.
 */
export function LeaveSettingsCard({ canEdit }: { canEdit: boolean }) {
  const { data, setData } = useLoad(() => api<Policy>('/leave/policy'), []);
  const [f, setF] = useState<Policy | null>(null);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [total, setTotal] = useState<TotalRow>({ days: '', whenUsedUp: 'block', carry: 'none', carryHours: '24' });
  const { busy, error, run, setError } = useAction();
  useEffect(() => { if (data) { setF({ ...data, mode: data.mode ?? 'per_type' }); setRows(toRows(data)); setTotal(toTotal(data)); } }, [data]);
  if (!f) return <Loading />;
  const disabled = !canEdit;
  const mode: Mode = f.mode ?? 'per_type';
  const isTotal = mode === 'total';
  const setRow = (type: string, patch: Partial<Row>) => setRows((r) => ({ ...r, [type]: { ...r[type], ...patch } }));
  const carryValue = (c: Carry, h: string) => (c === 'all' ? null : c === 'limit' ? Number(h) : 0);

  async function save() {
    const allowances: Allowance[] = [];
    for (const type of TYPES) {
      const r = rows[type];
      const days = r.days.trim() === '' ? null : Number(r.days);
      const month = r.month.trim() === '' ? null : Number(r.month);
      if (days === null && month === null) continue;
      if (month !== null && (!Number.isFinite(month) || month < 0 || month > 31)) return setError(new Error(t('Max days per month must be 0 to 31.')));
      if (days !== null && (!Number.isFinite(days) || days < 0 || days > 366)) return setError(new Error(t('Days per year must be 0 to 366.')));
      if (r.carry === 'limit' && !(Number(r.carryHours) > 0)) return setError(new Error(t('Enter the most hours to carry over.')));
      allowances.push({ leaveType: type, daysPerYear: days, whenUsedUp: r.whenUsedUp, carryOverMaxHours: carryValue(r.carry, r.carryHours), maxDaysPerMonth: month });
    }
    let totalBody: Total | null = null;
    if (total.days.trim() !== '') {
      const d = Number(total.days);
      if (!Number.isFinite(d) || d < 0 || d > 366) return setError(new Error(t('Days per year must be 0 to 366.')));
      if (total.carry === 'limit' && !(Number(total.carryHours) > 0)) return setError(new Error(t('Enter the most hours to carry over.')));
      totalBody = { daysPerYear: d, whenUsedUp: total.whenUsedUp, carryOverMaxHours: carryValue(total.carry, total.carryHours) };
    }
    if (isTotal && !totalBody) return setError(new Error(t('Enter the yearly balance total.')));
    const res = await run(() => api<Policy>('/leave/policy', {
      method: 'PUT', body: { mode, yearStart: f!.yearStart, prorateNewStaff: f!.prorateNewStaff, allowances, total: totalBody },
    }), t('Leave allowance saved'));
    if (res) setData(res);
  }

  const totalHours = total.days.trim() !== '' && Number.isFinite(Number(total.days)) ? Math.round(Number(total.days) * EXAMPLE_HOURS * 100) / 100 : null;
  const optionStyle = (on: boolean) => ({
    textAlign: 'left' as const, padding: '10px 12px', borderRadius: 'var(--radius-sm)', cursor: disabled ? 'default' : 'pointer',
    border: on ? '2px solid var(--primary)' : '1px solid var(--border-strong)', background: on ? 'var(--primary-soft)' : 'var(--surface)', color: 'var(--text)',
  });

  return (
    <div className="card">
      <div className="card-head"><h2>{t('Leave allowance per year')}</h2></div>
      <div className="card-body stack" style={{ gap: 16 }}>
        <p className="muted small">
          {t("Every leave is counted in hours and cut from the yearly total: a full day = the employee's work-day hours (from the work schedule), a half day = half, leave by hours = the exact hours. Pending requests hold their hours until they are approved, rejected or cancelled.")}
        </p>

        <div className="stack tight">
          <span className="small" style={{ fontWeight: 600 }}>{t('How leave is counted')}</span>
          <div className="grid2" style={{ gap: 10 }}>
            <button type="button" style={optionStyle(!isTotal)} disabled={disabled} onClick={() => setF({ ...f, mode: 'per_type' })}>
              <strong>{t('Option 1 · Balance per leave type')}</strong>
              <div className="muted small">{t('Annual, sick, special and personal leave each have their own days.')}</div>
            </button>
            <button type="button" style={optionStyle(isTotal)} disabled={disabled} onClick={() => setF({ ...f, mode: 'total' })}>
              <strong>{t('Option 2 · One yearly total')}</strong>
              <div className="muted small">{t('One balance for the year; every annual, sick, special and personal leave cuts it. Max days per month stays per type.')}</div>
            </button>
          </div>
        </div>

        <div className="grid3" style={{ alignItems: 'end' }}>
          <Field label={t('Leave year starts')}>
            <select className="select" value={f.yearStart} disabled={disabled} onChange={(e) => setF({ ...f, yearStart: e.target.value as Policy['yearStart'] })}>
              <option value="calendar">{t('1 January')}</option>
              <option value="hire_date">{t("Each employee's hire date")}</option>
            </select>
          </Field>
          {f.yearStart === 'calendar' && (
            <Switch
              checked={f.prorateNewStaff}
              disabled={disabled}
              onChange={(v) => setF({ ...f, prorateNewStaff: v })}
              label={t('Pro-rate staff who join during the year')}
              hint={t('They get the months left, counting the hire month (hired in October = 3/12).')}
            />
          )}
        </div>

        {isTotal && (
          <div className="grid3" style={{ alignItems: 'end' }}>
            <Field label={t('Yearly balance total (days)')} hint={totalHours !== null ? t('= {n} h', { n: totalHours }) : t('Annual + sick + special + personal together')}>
              <input className="input" type="number" min={0} max={366} step={0.5} value={total.days} placeholder="30" disabled={disabled} onChange={(e) => setTotal({ ...total, days: e.target.value })} />
            </Field>
            <Field label={t('When used up')}>
              <UsedUpSelect value={total.whenUsedUp} disabled={disabled} onChange={(v) => setTotal({ ...total, whenUsedUp: v })} />
            </Field>
            <Field label={t('Unused hours roll over')}>
              <CarryInput carry={total.carry} hours={total.carryHours} disabled={disabled} onChange={(p) => setTotal({ ...total, ...p })} />
            </Field>
          </div>
        )}

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('Leave type')}</th>
                {!isTotal && <th>{t('Balance leave (days per year)')}</th>}
                {!isTotal && <th>{t('Hours')}</th>}
                <th>{t('Max days per month')}</th>
                {!isTotal && <th>{t('When used up')}</th>}
                {!isTotal && <th>{t('Unused hours roll over')}</th>}
                {isTotal && <th>{t('Counts in the yearly total')}</th>}
              </tr>
            </thead>
            <tbody>
              {TYPES.map((type) => {
                const r = rows[type];
                if (!r) return null;
                const limited = r.days.trim() !== '';
                const hours = limited ? Math.round(Number(r.days) * EXAMPLE_HOURS * 100) / 100 : null;
                return (
                  <tr key={type}>
                    <td><strong>{LEAVE_TYPES[type]}</strong></td>
                    {!isTotal && (
                      <td style={{ minWidth: 110 }}>
                        <input className="input" type="number" min={0} max={366} step={0.5} value={r.days} placeholder={t('No limit')} disabled={disabled} onChange={(e) => setRow(type, { days: e.target.value })} />
                      </td>
                    )}
                    {!isTotal && <td className="muted" style={{ whiteSpace: 'nowrap' }}>{hours !== null && Number.isFinite(hours) ? t('{n} h', { n: hours }) : '–'}</td>}
                    <td style={{ minWidth: 110 }}>
                      <input className="input" type="number" min={0} max={31} step={0.5} value={r.month} placeholder={t('No limit')} disabled={disabled} aria-label={t('Max days per month')} onChange={(e) => setRow(type, { month: e.target.value })} />
                    </td>
                    {!isTotal && (
                      <td style={{ minWidth: 170 }}>
                        <UsedUpSelect value={r.whenUsedUp} disabled={disabled || !limited} onChange={(v) => setRow(type, { whenUsedUp: v })} />
                      </td>
                    )}
                    {!isTotal && (
                      <td style={{ minWidth: 200 }}>
                        <CarryInput carry={r.carry} hours={r.carryHours} disabled={disabled || !limited} onChange={(p) => setRow(type, p)} />
                      </td>
                    )}
                    {isTotal && <td className="muted">{t('Yes')}</td>}
                  </tr>
                );
              })}
              <tr>
                <td><strong>{LEAVE_TYPES.maternity}</strong></td>
                <td colSpan={isTotal ? 2 : 5} className="muted">{t('Fixed length: women {w} days (maternity), men {m} days (paternity). Set each employee\'s gender on their profile.', { w: 90, m: 7 })}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="faint small">
          {isTotal
            ? t('Hours shown for an {n} h work day; each employee uses their own schedule. Every annual, sick, special or personal leave is cut from the one yearly total; each type keeps its own max days per month (empty = no monthly limit). Sick leave of 2 days or more asks for a photo of the medical certificate.', { n: EXAMPLE_HOURS })
            : t('Hours shown for an {n} h work day; each employee uses their own schedule. Leave empty for no limit. Each type has its own balance: every annual, sick, special or personal leave is cut from its own balance. Sick leave of 2 days or more asks for a photo of the medical certificate.', { n: EXAMPLE_HOURS })}
        </p>
        <ErrorText error={error} />
        {canEdit && <div><button className="btn primary" disabled={busy} onClick={save}>{t('Save leave allowance')}</button></div>}
      </div>
    </div>
  );
}
