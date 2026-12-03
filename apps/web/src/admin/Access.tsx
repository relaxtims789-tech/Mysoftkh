import { useState } from 'react';
import { api } from '../lib/api';
import { ROLE_LABEL, useAuth } from '../lib/auth';
import { dateTime } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Alert, Badge, ErrorText, Field, Modal, useAction, useConfirm, useLoad } from '../components/ui';
import { Employee, EmployeeForm } from './Employees';
import { useDepartments } from './shared';

/** Roles an employee can have, with what each one opens. */
export const ROLE_CHOICES: { value: string; about: string }[] = [
  { value: 'employee', about: t('Staff app only.') },
  { value: 'manager', about: t('Staff app, and admin pages for the chosen departments. No salaries.') },
  { value: 'hr', about: t('Staff app, and admin pages for the whole company. Cannot give roles.') },
  { value: 'company_admin', about: t('Staff app, and everything. Can give roles.') },
];

export const roleLabel = (role: string) => (ROLE_LABEL[role] ? t(ROLE_LABEL[role]) : role);

export function RoleBadge({ role }: { role: string }) {
  return <Badge tone={role === 'company_admin' ? 'primary' : role === 'employee' ? 'muted' : 'warn'}>{roleLabel(role)}</Badge>;
}

/** Role of an employee (Company admins only); a manager also gets the departments they see. */
export function RoleField({ role, departmentIds, onRole, onDepartments }: {
  role: string; departmentIds: string[]; onRole: (r: string) => void; onDepartments: (ids: string[]) => void;
}) {
  const departments = useDepartments();
  const toggle = (id: string) => onDepartments(departmentIds.includes(id) ? departmentIds.filter((x) => x !== id) : [...departmentIds, id]);
  return (
    <>
      <div className="role-list" role="radiogroup" aria-label={t('Role')}>
        {ROLE_CHOICES.map((r) => (
          <label key={r.value} className={`role-choice${role === r.value ? ' on' : ''}`}>
            <input type="radio" name="emp-role" value={r.value} checked={role === r.value} onChange={() => onRole(r.value)} />
            <span><b>{roleLabel(r.value)}</b><span className="faint small">{r.about}</span></span>
          </label>
        ))}
      </div>
      {role === 'manager' && (
        <div className="field">
          <span className="label">{t('Departments this manager sees')}</span>
          <div className="chips">
            {departments.map((d) => (
              <button type="button" key={d.id} aria-pressed={departmentIds.includes(d.id)} className={`chip${departmentIds.includes(d.id) ? ' on' : ''}`} onClick={() => toggle(d.id)}>{d.name}</button>
            ))}
          </div>
          {!departmentIds.length && <span className="small" style={{ color: 'var(--warn)' }}>{t('Choose at least one department, or this manager sees no one.')}</span>}
        </div>
      )}
    </>
  );
}

export interface OldAccount { id: string; name: string; email: string | null; phone: string | null; username: string; role: string; status: string; lastLoginAt: string | null; owner: boolean; self: boolean; match: { employeeId: string; employeeCode: string; name: string } | null }

/**
 * Card on the Employees page: accounts without an employee record, each joined to an employee or turned off, or given a
 * new password. The owner log-in alone is shown only to the platform Super admin (to help a company that lost its password).
 */
export function OldAccountsCard({ onChanged }: { onChanged: () => void }) {
  const { data, reload } = useLoad(() => api<OldAccount[]>('/employees/old-accounts'), []);
  const [joining, setJoining] = useState<OldAccount | null>(null);
  const [adding, setAdding] = useState<OldAccount | null>(null);
  const [secret, setSecret] = useState<{ signIn: string; temporaryPassword: string } | null>(null);
  const { user } = useAuth();
  const { run, error } = useAction();
  const confirm = useConfirm();
  const toJoin = !!data?.some((a) => !a.owner);
  if (!data?.length || (!toJoin && user?.role !== 'super_admin')) return null;

  const done = () => { setJoining(null); setAdding(null); reload(); onChanged(); };

  async function reset(a: OldAccount) {
    if ((await confirm({ title: t('Reset password?'), message: t('{name} is signed out everywhere and gets a temporary password.', { name: a.name }), confirm: t('Reset password') })) === false) return;
    const r = await run(() => api<{ signIn: string; temporaryPassword: string }>(`/employees/old-accounts/${a.id}/reset-password`, { method: 'POST' }));
    if (r) setSecret(r);
  }

  async function turn(a: OldAccount, status: 'active' | 'disabled') {
    if (status === 'disabled' && (await confirm({ title: t('Turn off this account?'), message: t('{name} will not be able to sign in with it. You can turn it on again here.', { name: a.name }), confirm: t('Turn off'), danger: true })) === false) return;
    if (await run(() => api(`/employees/old-accounts/${a.id}`, { method: 'PUT', body: { status } }), t('Saved'))) reload();
  }

  return (
    <div className="card">
      <div className="card-head"><h2>{toJoin ? t('Join old staff accounts') : t('Accounts without an employee record')}</h2></div>
      <div className="card-body stack">
        {toJoin && <span className="muted small">{t('These accounts are separate from Employees. Join each one to the same person, so they use one account.')}</span>}
        <ErrorText error={error} />
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{t('Name')}</th><th>{t('Sign-in (email / phone)')}</th><th>{t('Role')}</th><th>{t('Last sign-in')}</th><th></th></tr></thead>
            <tbody>
              {data.map((a) => (
                <tr key={a.id}>
                  <td><b>{a.name}</b>{a.status !== 'active' && <> <Badge tone="muted">{t('Turned off')}</Badge></>}
                    {!a.owner && a.match && <div className="small" style={{ color: 'var(--warn)' }}>{t('Same name: {code}', { code: a.match.employeeCode })}</div>}</td>
                  <td className="small">{[a.email, a.phone].filter(Boolean).join(' · ') || a.username}</td>
                  <td><RoleBadge role={a.role} /></td>
                  <td className="small">{a.lastLoginAt ? dateTime(a.lastLoginAt) : t('Never')}</td>
                  <td>
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      {!a.self && <button className="btn sm" onClick={() => reset(a)}>{t('Reset password')}</button>}
                      {a.owner ? <span className="faint small">{t('Owner log-in, stays as it is')}</span>
                        : a.status === 'active' ? (
                          <>
                            <button className="btn sm primary" onClick={() => setJoining(a)}>{t('Join to employee')}</button>
                            {!a.self && <button className="btn sm" onClick={() => turn(a, 'disabled')}>{t('Turn off')}</button>}
                          </>
                        ) : <button className="btn sm" onClick={() => turn(a, 'active')}>{t('Turn on')}</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {secret && (
        <Modal title={t('Temporary password')} onClose={() => setSecret(null)} footer={<button className="btn primary" onClick={() => setSecret(null)}>{t('Done')}</button>}>
          <div className="stack">
            <Alert tone="info">{t('Give this to {name}. It is shown only once.', { name: secret.signIn })}</Alert>
            <dl className="kv">
              <dt>{t('Sign-in (email / phone)')}</dt><dd className="mono">{secret.signIn}</dd>
              <dt>{t('Temporary password')}</dt><dd className="mono">{secret.temporaryPassword}</dd>
            </dl>
          </div>
        </Modal>
      )}
      {joining && <JoinModal account={joining} onClose={() => setJoining(null)} onJoined={done} onAddNew={() => { setAdding(joining); setJoining(null); }} />}
      {adding && (
        <EmployeeForm
          prefill={{ name: adding.name, phone: adding.phone ?? '', email: adding.email ?? '' }}
          afterCreate={(id) => api(`/employees/${id}/join-account`, { body: { userId: adding.id } })}
          onClose={() => setAdding(null)}
          onSaved={done}
        />
      )}
    </div>
  );
}

function JoinModal({ account, onClose, onJoined, onAddNew }: { account: OldAccount; onClose: () => void; onJoined: () => void; onAddNew: () => void }) {
  const { data } = useLoad(() => api<{ items: Employee[] }>('/employees', { query: { status: 'active', pageSize: 1000 } }), []);
  const [employeeId, setEmployeeId] = useState(account.match?.employeeId ?? '');
  const [missing, setMissing] = useState(false);
  const { busy, error, run } = useAction();
  const chosen = data?.items.find((e) => e.id === employeeId);

  async function join() {
    if (!chosen) return setMissing(true);
    if (await run(() => api(`/employees/${chosen.id}/join-account`, { body: { userId: account.id } }), t('Account joined'))) onJoined();
  }

  return (
    <Modal title={t('Join {name} to an employee', { name: account.name })} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn primary" disabled={busy} onClick={join}>{busy ? t('Saving…') : t('Join')}</button>
      </>
    }>
      <div className="stack">
        <Field label={t('Employee')} htmlFor="join-emp">
          <select id="join-emp" className="select" value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); setMissing(false); }}>
            <option value="">{t('Choose an employee')}</option>
            {data?.items.filter((e) => e.role === 'employee').map((e) => <option key={e.id} value={e.id}>{e.employeeCode} · {e.name}{e.department ? ` · ${e.department}` : ''}</option>)}
          </select>
        </Field>
        {missing && <Alert tone="bad">{t('Choose an employee.')}</Alert>}
        <button type="button" className="btn" onClick={onAddNew}><Icon name="plus" size={16} /> {t('Not in the list: add as a new employee')}</button>
        <Alert tone="info">
          {chosen
            ? t('{name} becomes one account with the role {role}. It keeps the password of the old account and also signs in with {code}. Attendance, leave, payslips and Telegram stay.', { name: chosen.name, role: roleLabel(account.role), code: chosen.employeeCode })
            : t('The two become one account with the role {role}. It keeps the password of the old account.', { role: roleLabel(account.role) })}
        </Alert>
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}
