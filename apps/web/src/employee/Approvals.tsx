import { useState } from 'react';
import { api } from '../lib/api';
import { dateTime, LEAVE_TYPES, leavePeriod } from '../lib/format';
import { t } from '../lib/i18n';
import { Badge, Empty, ErrorText, Loading, useAction, useLoad } from '../components/ui';
import { MobileTop } from './EmployeeApp';
import { CertificateNote, LeaveItem, REQUEST_STATUS, REQUEST_TONE, RequesterBalance, StaffingLine } from './Leave';

export interface ApprovalSummary { isApprover: boolean; pending: number; departments: string[]; topLevel?: boolean }

/** Department leave approvers: approve or reject their departments' leave requests (not their own). */
export function ApprovalsScreen() {
  const [tab, setTab] = useState<'pending' | 'done'>('pending');
  const summary = useLoad(() => api<ApprovalSummary>('/leave/approvals/summary'), []);
  const { data, error, loading, reload } = useLoad(() => api<LeaveItem[]>('/leave/approvals', { query: { status: tab } }), [tab]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [rejecting, setRejecting] = useState<string | null>(null);
  const { busy, error: actError, run } = useAction();

  const decide = async (l: LeaveItem, decision: 'approve' | 'reject') => {
    const ok = await run(
      () => api(`/leave/approvals/${l.id}/${decision}`, { method: 'POST', body: { note: notes[l.id]?.trim() || undefined } }),
      decision === 'approve' ? t('Leave approved') : t('Leave rejected'),
    );
    if (ok) {
      setRejecting(null);
      reload();
      summary.reload();
    }
  };

  return (
    <>
      <MobileTop title={t('Approvals')} />
      <div className="m-page">
        {summary.data?.isApprover ? (
          <div className="small muted">
            {t('Leave requests of: {departments}', { departments: [...(summary.data.topLevel ? [`👑 ${t('Managers and Top-level positions')}`] : []), ...summary.data.departments].join(', ') })}
          </div>
        ) : null}
        <div className="row" style={{ gap: 8 }}>
          <button className={`btn sm ${tab === 'pending' ? 'primary' : ''}`} onClick={() => setTab('pending')}>
            {t('To approve')}{summary.data?.pending ? ` (${summary.data.pending})` : ''}
          </button>
          <button className={`btn sm ${tab === 'done' ? 'primary' : ''}`} onClick={() => setTab('done')}>{t('Done')}</button>
        </div>
        <ErrorText error={error || actError || summary.error} />
        {summary.data && !summary.data.isApprover && (
          <div className="card"><Empty icon="leave">{t('You are not a leave approver. HR sets approvers in Departments.')}</Empty></div>
        )}
        {loading && !data && <Loading />}
        {summary.data?.isApprover && data && data.length === 0 && (
          <div className="card"><Empty icon="check">{tab === 'pending' ? t('No leave requests waiting for you.') : t('You have not decided any requests yet.')}</Empty></div>
        )}
        {data?.map((l) => (
          <div className="card card-pad stack tight" key={l.id}>
            <div className="row between">
              <strong>{l.employeeName}</strong>
              <span className="row" style={{ gap: 6 }}>
                {l.topLevel && <Badge tone="warn">👑 {t('Top level')}</Badge>}
                {l.level === 'manager' && <Badge tone="info">👤 {t('Manager')}</Badge>}
                {tab === 'pending' ? <span className="faint small">{l.employeeCode}</span> : <Badge tone={REQUEST_TONE[l.status]}>{REQUEST_STATUS[l.status] ?? l.status}</Badge>}
              </span>
            </div>
            <div className="muted">
              {LEAVE_TYPES[l.leaveType] ?? l.leaveType} · {leavePeriod(l)}
            </div>
            {(l.position || l.department) && <div className="small faint">{[l.position, l.department].filter(Boolean).join(' · ')}</div>}
            {l.reason && <div className="small">“{l.reason}”</div>}
            <CertificateNote leave={l} />
            {tab === 'pending' && <RequesterBalance leave={l} />}
            {tab === 'pending' && <StaffingLine leave={l} />}
            {tab === 'done' && l.approvedAt && <div className="small faint">{dateTime(l.approvedAt)}{l.reviewNote ? ` · ${t('Note: {note}', { note: l.reviewNote })}` : ''}</div>}
            {tab === 'pending' && (
              <>
                {rejecting === l.id && (
                  <input className="input" placeholder={t('Reason for rejecting (optional)')} value={notes[l.id] ?? ''} maxLength={300}
                    onChange={(e) => setNotes({ ...notes, [l.id]: e.target.value })} autoFocus />
                )}
                <div className="row" style={{ gap: 8 }}>
                  {rejecting === l.id ? (
                    <>
                      <button className="btn sm" style={{ flex: 1 }} disabled={busy} onClick={() => setRejecting(null)}>{t('Back')}</button>
                      <button className="btn sm danger" style={{ flex: 1 }} disabled={busy} onClick={() => decide(l, 'reject')}>{t('Reject leave')}</button>
                    </>
                  ) : (
                    <>
                      <button className="btn sm danger" style={{ flex: 1 }} disabled={busy} onClick={() => setRejecting(l.id)}>{t('Reject')}</button>
                      <button className="btn sm primary" style={{ flex: 1 }} disabled={busy} onClick={() => decide(l, 'approve')}>{t('Approve')}</button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
