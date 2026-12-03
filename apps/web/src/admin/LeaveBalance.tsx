import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { daysAndHours, LEAVE_TYPES, todayIso } from '../lib/format';
import { t } from '../lib/i18n';
import { Badge, Empty, ErrorText, Loading, useLoad } from '../components/ui';
import { Icon } from '../components/Icon';
import type { LeaveBalance } from '../employee/Leave';
import { PageHead, Select, useDepartments } from './shared';

interface Row extends LeaveBalance { employeeId: string; employeeCode: string; name: string; department: string | null }

/** Admin → Leave balance: every active employee's leave for the year, in days and hours. */
export function LeaveBalancePage() {
  const thisYear = Number(todayIso().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [departmentId, setDepartmentId] = useState('');
  const [search, setSearch] = useState('');
  const departments = useDepartments();
  // A day in the chosen leave year: today for this year, else the middle of that year.
  const date = year === thisYear ? todayIso() : `${year}-06-30`;
  const { data, error, loading } = useLoad(
    () => api<{ from: string | null; to: string | null; employees: Row[] }>('/leave/balances', { query: { date, departmentId: departmentId || undefined } }),
    [date, departmentId],
  );
  // Columns: the types with a balance (annual, sick, special, personal), then maternity / paternity.
  const types = useMemo(() => {
    const seen: string[] = [];
    for (const e of data?.employees ?? []) for (const b of e.types) if (!seen.includes(b.leaveType)) seen.push(b.leaveType);
    const order = ['annual', 'sick', 'special', 'personal'];
    return seen.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }, [data]);
  // Option 2 (one yearly total): each type shows what it used; the total column shows what is left.
  const totalMode = data?.employees[0]?.mode === 'total';
  const q = search.trim().toLowerCase();
  const rows = (data?.employees ?? []).filter((e) => !q || e.name.toLowerCase().includes(q) || e.employeeCode.toLowerCase().includes(q));

  return (
    <>
      <PageHead title={t('Leave balance')} sub={t('Days and hours of leave per employee for the leave year: per year, used (approved and waiting) and remaining.')} />
      <div className="toolbar">
        <select className="select" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label={t('Year')}>
          {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <Select value={departmentId} onChange={setDepartmentId} options={departments} placeholder={t('All departments')} />
        <div className="search">
          <Icon name="search" size={16} /><input className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search name or ID')} />
        </div>
      </div>
      <div className="card">
        <ErrorText error={error} />
        {loading && !data ? <Loading /> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('Employee')}</th>
                  <th>{t('Gender')}</th>
                  {types.map((k) => <th key={k} className="num">{totalMode ? t('{type} used', { type: LEAVE_TYPES[k] ?? k }) : t('{type} remain', { type: LEAVE_TYPES[k] ?? k })}</th>)}
                  {types.length > 1 && <th className="num">{totalMode ? t('Yearly total remain') : t('TOTAL remain')}</th>}
                  <th className="num">{t('Maternity / paternity')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={types.length + 4}><Empty icon="leave">{t('No employees.')}</Empty></td></tr>}
                {rows.map((e) => {
                  const pd = e.hoursPerDay || 8;
                  return (
                    <tr key={e.employeeId}>
                      <td><Link to={`/admin/employees/${e.employeeId}`}><b>{e.name}</b></Link><div className="faint small">{e.employeeCode}{e.department ? ` · ${e.department}` : ''}</div></td>
                      <td>{e.gender === 'woman' ? t('Woman') : e.gender === 'man' ? t('Man') : <span className="faint">—</span>}</td>
                      {types.map((k) => {
                        const b = e.types.find((x) => x.leaveType === k);
                        if (!b) return <td key={k} className="num faint">—</td>;
                        if (b.shared) {
                          return (
                            <td key={k} className="num nowrap">
                              {daysAndHours(b.usedHours + b.pendingHours, pd)}
                              {b.pendingHours > 0 && <div className="faint small">{t('{n} waiting', { n: daysAndHours(b.pendingHours, pd) })}</div>}
                            </td>
                          );
                        }
                        return (
                          <td key={k} className="num nowrap">
                            <b style={{ color: b.leftHours <= 0 ? 'var(--bad)' : undefined }}>{daysAndHours(b.leftHours, pd)}</b>
                            <div className="faint small">{t('used {used} of {total}', { used: daysAndHours(b.usedHours + b.pendingHours, pd), total: daysAndHours(b.totalHours, pd) })}{b.pendingHours > 0 ? ` · ${t('{n} waiting', { n: daysAndHours(b.pendingHours, pd) })}` : ''}</div>
                          </td>
                        );
                      })}
                      {types.length > 1 && (
                        <td className="num nowrap" style={{ background: 'var(--surface-2)' }}>
                          {e.total ? (
                            <>
                              <b style={{ color: e.total.leftHours <= 0 ? 'var(--bad)' : undefined }}>{daysAndHours(e.total.leftHours, pd)}</b>
                              <div className="faint small">{t('used {used} of {total}', { used: daysAndHours(e.total.usedHours + e.total.pendingHours, pd), total: daysAndHours(e.total.totalHours, pd) })}</div>
                            </>
                          ) : '—'}
                        </td>
                      )}
                      <td className="num nowrap">
                        {(e.fixed ?? []).map((x) => (
                          <div key={x.leaveType}>
                            {t('{n} d', { n: Math.max(0, x.days - x.takenDays) })} <span className="faint small">{t('of {n} d', { n: x.days })}</span>
                            {!e.gender && <> <Badge tone="muted">{x.leaveType === 'maternity' ? t('Woman') : t('Man')}</Badge></>}
                          </div>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="faint small">
        {t('Annual, sick, special and personal leave each have their own balance, set in Settings. Set each employee\'s gender on their profile to show maternity (90 days) or paternity (7 days) leave.')}
      </p>
    </>
  );
}
