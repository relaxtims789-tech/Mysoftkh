import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { isAdmin, useAuth } from '../lib/auth';
import { longDate } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Badge, Empty, ErrorText, Loading, useAction, useConfirm, useLoad } from '../components/ui';
import { invalidateRefs, Named, PageHead } from './shared';

/** Position levels: Staff -> Manager -> Top level -> Staff (click the badge). */
const NEXT_LEVEL = { staff: 'manager', manager: 'top', top: 'staff' } as const;
const LEVEL_LABEL = { staff: t('Staff'), manager: `👤 ${t('Manager')}`, top: `👑 ${t('Top level')}` } as const;
const LEVEL_HELP = {
  staff: t('Staff level: must scan; leave goes to the managers and approvers of their department. Click to make it Manager.'),
  manager: t('Manager level: must scan like staff, and approves leave of staff in their own department. Their own leave goes to the top-level approvers. Click to make it Top level.'),
  top: t('Top level: no scan needed (present automatically), and leave goes to the top-level approvers. Click to make it Staff.'),
} as const;

/** Department rule: at least this many staff at work every work day (annual / special leave below it is refused). */
function MinStaffInput({ id, value, employees, onSaved }: { id: string; value: number | null | undefined; employees: number; onSaved: () => void }) {
  const [v, setV] = useState(value != null ? String(value) : '');
  const { busy, run } = useAction();
  useEffect(() => { setV(value != null ? String(value) : ''); }, [value]);
  const save = async () => {
    const next = v.trim() === '' ? null : Math.max(0, Math.round(Number(v)));
    if (next !== null && !Number.isFinite(next)) return;
    if (next === (value ?? null)) return;
    if (await run(() => api(`/leave/min-staff/${id}`, { method: 'PUT', body: { minStaffAtWork: next } }), t('Minimum staff saved'))) onSaved();
  };
  const max = value != null ? Math.max(0, employees - value) : null;
  return (
    <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }} title={t('Annual, special and personal leave that would leave fewer staff at work on a day is refused.')}>
      <span className="faint small nowrap">{t('Min. at work')}</span>
      <input className="input" type="number" min={0} step={1} style={{ width: 96, height: 30 }} value={v} placeholder={t('No limit')} disabled={busy}
        aria-label={t('Minimum staff at work')} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      {max !== null && <span className="faint small nowrap">{t('max {n} on leave', { n: max })}</span>}
    </div>
  );
}

function NamedList({ kind, title }: { kind: 'departments' | 'positions'; title: string }) {
  const { data, error, loading, reload } = useLoad(() => api<Named[]>(`/${kind}`), [kind]);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const { busy, error: saveError, run } = useAction();
  const confirm = useConfirm();
  const done = () => { invalidateRefs(kind); reload(); };
  const { user } = useAuth();
  const isAdminUser = !!user && ['super_admin', 'company_admin', 'hr'].includes(user.role);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (await run(() => api(`/${kind}`, { body: { name } }), t('Added'))) { setName(''); done(); }
  }

  return (
    <div className="card">
      <div className="card-head"><h2>{title}</h2><span className="faint small">{data?.length ?? 0}</span></div>
      <form className="row" style={{ padding: 12 }} onSubmit={add}>
        <input className="input" placeholder={kind === 'departments' ? t('New department') : t('New position')} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        <button className="btn primary" disabled={busy}><Icon name="plus" size={16} /> {t('Add')}</button>
      </form>
      <div style={{ padding: '0 12px' }}><ErrorText error={saveError || error} /></div>
      {loading && !data ? <Loading /> : (
        <table className="table">
          <tbody>
            {data?.length === 0 && <tr><td><Empty>{t('None yet.')}</Empty></td></tr>}
            {data?.map((d) => (
              <tr key={d.id}>
                <td>
                  {editing?.id === d.id ? (
                    <form className="row" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api(`/${kind}/${d.id}`, { method: 'PUT', body: { name: editing.name, status: d.status } }), t('Renamed'))) { setEditing(null); done(); } }}>
                      <input className="input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
                      <button className="btn sm primary">{t('Save')}</button>
                      <button type="button" className="btn sm" onClick={() => setEditing(null)}>{t('Cancel')}</button>
                    </form>
                  ) : (
                    <>
                      {d.name} {d.status !== 'active' && <Badge>{t('inactive')}</Badge>}
                      {kind === 'positions' && (
                        <button type="button" className={`level-badge ${d.level ?? 'staff'}`} disabled={busy}
                          title={LEVEL_HELP[d.level ?? 'staff']}
                          onClick={async () => { if (await run(() => api(`/leave/position-levels/${d.id}`, { method: 'PUT', body: { level: NEXT_LEVEL[d.level ?? 'staff'] } }), t('Position level saved'))) done(); }}>
                          {LEVEL_LABEL[d.level ?? 'staff']}
                        </button>
                      )}
                    </>
                  )}
                </td>
                <td className="num faint small">
                  {t('{n} employees', { n: d.employeeCount })}
                  {kind === 'departments' && isAdminUser && <MinStaffInput id={d.id} value={d.minStaffAtWork} employees={d.employeeCount ?? 0} onSaved={done} />}
                  {kind === 'departments' && !isAdminUser && d.minStaffAtWork != null && <div>{t('Min. at work')}: {d.minStaffAtWork}</div>}
                </td>
                <td className="right nowrap">
                  <button className="btn sm ghost icon" title={t('Rename')} aria-label={t('Rename')} onClick={() => setEditing({ id: d.id, name: d.name })}><Icon name="edit" size={14} /></button>
                  <button className="btn sm ghost icon" title={d.status === 'active' ? t('Deactivate') : t('Activate')} aria-label={t('Toggle active')} onClick={async () => { await run(() => api(`/${kind}/${d.id}`, { method: 'PUT', body: { name: d.name, status: d.status === 'active' ? 'inactive' : 'active' } })); done(); }}><Icon name="power" size={14} /></button>
                  <button className="btn sm ghost icon" title={t('Delete')} aria-label={t('Delete')} onClick={async () => {
                    if ((await confirm({ title: t('Delete {name}?', { name: d.name }), message: d.employeeCount ? t('{n} employees will be left without one.', { n: d.employeeCount }) : t('This cannot be undone.'), confirm: t('Delete'), danger: true })) === false) return;
                    await run(() => api(`/${kind}/${d.id}`, { method: 'DELETE' }), t('Deleted'));
                    done();
                  }}><Icon name="trash" size={14} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function Organization() {
  return (
    <>
      <PageHead title={t('Departments & positions')} sub={t('Managers see attendance only for the departments assigned to them.')} />
      <div className="grid2" style={{ alignItems: 'start' }}>
        <NamedList kind="departments" title={t('Departments')} />
        <NamedList kind="positions" title={t('Positions')} />
      </div>
      <LeaveApprovers />
    </>
  );
}

interface ApproverRef { id: string; name: string; employeeCode: string; status: string }

/** Who approves each department's leave in the staff app. Without approvers, HR / admins approve. */
function LeaveApprovers() {
  const { user } = useAuth();
  const admin = isAdmin(user);
  const deps = useLoad(() => api<Named[]>('/departments'), []);
  const appr = useLoad(() => api<Record<string, ApproverRef[]>>('/leave/approvers'), []);
  const top = useLoad(() => api<ApproverRef[]>('/leave/top-approvers'), []);
  const managers = useLoad(() => api<Record<string, { id: string; name: string; employeeCode: string }[]>>('/leave/department-managers'), []);
  const [addingTop, setAddingTop] = useState('');
  const saveTop = async (ids: string[]) => {
    const r = await run(() => api<ApproverRef[]>('/leave/top-approvers', { method: 'PUT', body: { employeeIds: ids } }), t('Approvers saved'));
    if (r) top.setData(r);
  };
  const emps = useLoad(() => api<{ items: { id: string; name: string; employeeCode: string; departmentId: string | null }[] }>('/employees', { query: { status: 'active', pageSize: 1000 } }), []);
  const [adding, setAdding] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  const save = async (departmentId: string, ids: string[]) => {
    const r = await run(() => api<ApproverRef[]>(`/leave/approvers/${departmentId}`, { method: 'PUT', body: { employeeIds: ids } }), t('Approvers saved'));
    if (r) appr.setData({ ...(appr.data ?? {}), [departmentId]: r });
  };
  const list = (deps.data ?? []).filter((d) => d.status !== 'inactive');
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><h2>{t('Leave approvers')}</h2></div>
      <div className="card-body stack">
        <p className="muted small" style={{ margin: 0 }}>
          {t('Choose who approves each department\'s leave. Approvers see an Approvals button in their staff app and approve there. Departments without an approver: HR and admins approve. HR and admins can always approve any request.')}
          {' '}{t('People in a Manager-level position approve their own department\'s staff automatically (shown with 👤).')}
        </p>
        <ErrorText error={error || deps.error || appr.error || top.error} />
        <div className="top-approvers">
          <div className="row between wrap" style={{ gap: 8 }}>
            <div>
              <strong>👑 {t('Top-level positions')}</strong>
              <div className="faint small">{t('Leave of everyone in a Manager or Top-level position goes to these approvers, not to the department approvers. Set the level in Positions above.')} {t('People in Top-level positions do not need to scan.')}</div>
            </div>
            {admin && (
              <div className="row" style={{ gap: 6 }}>
                <select className="select" style={{ minWidth: 200 }} value={addingTop} onChange={(e) => setAddingTop(e.target.value)} aria-label={t('Add approver')}>
                  <option value="">{t('Choose an employee…')}</option>
                  {(emps.data?.items ?? []).filter((e) => !(top.data ?? []).some((a) => a.id === e.id)).sort((x, y) => x.name.localeCompare(y.name))
                    .map((e) => <option key={e.id} value={e.id}>{e.name} ({e.employeeCode})</option>)}
                </select>
                <button className="btn sm" disabled={busy || !addingTop} onClick={async () => { await saveTop([...(top.data ?? []).map((a) => a.id), addingTop]); setAddingTop(''); }}>
                  <Icon name="plus" size={14} /> {t('Add')}
                </button>
              </div>
            )}
          </div>
          <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
            {(top.data ?? []).length === 0 && <span className="faint small">{t('No approver: HR and admins approve')}</span>}
            {(top.data ?? []).map((a) => (
              <Badge key={a.id} tone="warn">
                {a.name} <span className="faint">· {a.employeeCode}</span>
                {admin && <button type="button" className="btn ghost icon" style={{ height: 18, width: 18, marginLeft: 4 }} aria-label={t('Remove')} disabled={busy}
                  onClick={() => saveTop((top.data ?? []).map((x) => x.id).filter((x) => x !== a.id))}><Icon name="x" size={12} /></button>}
              </Badge>
            ))}
          </div>
        </div>
        {(deps.loading || appr.loading) && !deps.data ? <Loading /> : list.length === 0 ? (
          <Empty icon="layers">{t('Add departments first.')}</Empty>
        ) : (
          <table className="table">
            <thead><tr><th>{t('Department')}</th><th>{t('Leave approvers')}</th>{admin && <th>{t('Add approver')}</th>}</tr></thead>
            <tbody>
              {list.map((d) => {
                const current = appr.data?.[d.id] ?? [];
                const mgrs = (managers.data?.[d.id] ?? []).filter((m) => !current.some((a) => a.id === m.id));
                const ids = current.map((a) => a.id);
                const options = (emps.data?.items ?? []).filter((e) => !ids.includes(e.id))
                  .sort((x, y) => Number(y.departmentId === d.id) - Number(x.departmentId === d.id) || x.name.localeCompare(y.name));
                return (
                  <tr key={d.id}>
                    <td style={{ fontWeight: 600 }}>{d.name}</td>
                    <td>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {current.length === 0 && mgrs.length === 0 && <span className="faint small">{t('No approver: HR and admins approve')}</span>}
                        {mgrs.map((m) => (
                          <Badge key={m.id} tone="muted"><span title={t('Manager-level position: approves automatically')}>👤 {m.name} <span className="faint">· {m.employeeCode} · {t('Manager')}</span></span></Badge>
                        ))}
                        {current.map((a) => (
                          <Badge key={a.id} tone="info">
                            {a.name} <span className="faint">· {a.employeeCode}</span>
                            {admin && <button type="button" className="btn ghost icon" style={{ height: 18, width: 18, marginLeft: 4 }} aria-label={t('Remove')} disabled={busy}
                              onClick={() => save(d.id, ids.filter((x) => x !== a.id))}><Icon name="x" size={12} /></button>}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    {admin && (
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <select className="select" style={{ minWidth: 200 }} value={adding[d.id] ?? ''} onChange={(e) => setAdding({ ...adding, [d.id]: e.target.value })} aria-label={t('Add approver')}>
                            <option value="">{t('Choose an employee…')}</option>
                            {options.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.employeeCode}){e.departmentId === d.id ? '' : ' *'}</option>)}
                          </select>
                          <button className="btn sm" disabled={busy || !adding[d.id]} onClick={async () => { await save(d.id, [...ids, adding[d.id]]); setAdding({ ...adding, [d.id]: '' }); }}>
                            <Icon name="plus" size={14} /> {t('Add')}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {admin && <span className="faint small">{t('* from another department')}</span>}
      </div>
    </div>
  );
}

export function Holidays() {
  const { user } = useAuth();
  const admin = isAdmin(user);
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, error, loading, reload } = useLoad(() => api<{ id: string; name: string; date: string }[]>('/holidays', { query: { year } }), [year]);
  const [f, setF] = useState({ name: '', date: '' });
  const { busy, error: saveError, run } = useAction();
  const confirm = useConfirm();
  return (
    <>
      <PageHead title={t('Public holidays')} sub={t('Nobody is marked absent on a holiday. Work on a holiday counts as overtime.')}>
        <button className="btn icon" onClick={() => setYear(year - 1)} aria-label={t('Previous year')}><Icon name="left" size={16} /></button>
        <strong style={{ minWidth: 50, textAlign: 'center' }}>{year}</strong>
        <button className="btn icon" onClick={() => setYear(year + 1)} aria-label={t('Next year')}><Icon name="right" size={16} /></button>
      </PageHead>
      <div className="card">
        {admin && (
          <form className="toolbar" style={{ padding: 12 }} onSubmit={async (e) => { e.preventDefault(); if (await run(() => api('/holidays', { body: f }), t('Holiday added'))) { setF({ name: '', date: '' }); reload(); } }}>
            <input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required />
            <input className="input" placeholder={t('Holiday name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required style={{ minWidth: 260 }} />
            <button className="btn primary" disabled={busy}><Icon name="plus" size={16} /> {t('Add holiday')}</button>
          </form>
        )}
        <div style={{ padding: '0 12px' }}><ErrorText error={saveError || error} /></div>
        {loading && !data ? <Loading /> : (
          <table className="table">
            <thead><tr><th>{t('Date')}</th><th>{t('Holiday')}</th><th></th></tr></thead>
            <tbody>
              {data?.length === 0 && <tr><td colSpan={3}><Empty icon="sun">{t('No holidays for {year}.', { year })}</Empty></td></tr>}
              {data?.map((h) => (
                <tr key={h.id}>
                  <td className="nowrap">{longDate(h.date)}</td>
                  <td>{h.name}</td>
                  <td className="right">
                    {admin && <button className="btn sm ghost icon" aria-label={t('Delete')} onClick={async () => {
                      if ((await confirm({ title: t('Delete holiday?'), message: t('{name} on {date}', { name: h.name, date: longDate(h.date) }), confirm: t('Delete'), danger: true })) === false) return;
                      await run(() => api(`/holidays/${h.id}`, { method: 'DELETE' }), t('Holiday deleted'));
                      reload();
                    }}><Icon name="trash" size={14} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
