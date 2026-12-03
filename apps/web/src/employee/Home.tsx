import { Link, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { deviceStatus, DeviceStatus } from '../lib/device';
import { DAY_STATUS, greeting, longDate, time12 } from '../lib/format';
import { t, tServer } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Alert, ErrorText, Loading, useLoad } from '../components/ui';
import type { ApprovalSummary } from './Approvals';
import { InAppWarning, InstallCard } from '../components/PhoneHelp';
import { TileIcon } from './TileIcon';

export interface TodayData {
  date: string;
  time: string;
  /** Minutes since midnight in the company's time. */
  minutes: number;
  /** When check-in and check-out are open today (HH:MM); null = no limit. */
  punchTimes: { checkInFrom: string | null; checkInTo: string | null; checkOutFrom: string | null; checkOutTo: string | null } | null;
  schedule: { startTime: string; endTime: string; lunchStart: string | null; lunchEnd: string | null; lateAfter: string; workDays: number[] } | null;
  summary: {
    status: string; checkIn: string | null; checkOut: string | null; lateMinutes: number; earlyMinutes: number; overtimeMinutes: number;
    workedMinutes: number; flags: string[]; holiday: string | null; leaveType: string | null; isWorkingDay: boolean;
  } | null;
  /** Top management: no scan needed (present automatically on working days). */
  noScan?: boolean;
  records: { id: string; type: string; typeLabel: string; time: string; status: string; lateMinutes: number; earlyMinutes: number; overtimeMinutes: number; branchName: string | null; distance: number | null; source: string }[];
  /** Checked out for today (HH:MM); null = not yet. */
  checkedOut: string | null;
  nextType: string;
  nextTypeLabel: string;
  rules: { allowLunchScan: boolean; requireGps: boolean; requireDeviceBinding: boolean; allowEmployeeCorrections: boolean; allowButtonCheckin?: boolean };
}

const STATUS_TEXT: Record<string, { text: string; tone: string }> = {
  present: { text: t('ON TIME'), tone: 'good' },
  late: { text: t('LATE'), tone: 'warn' },
  absent: { text: t('ABSENT'), tone: 'bad' },
  leave: { text: t('ON LEAVE'), tone: 'info' },
  holiday: { text: t('HOLIDAY'), tone: 'muted' },
  day_off: { text: t('DAY OFF'), tone: 'muted' },
  not_yet: { text: t('NOT CHECKED IN'), tone: 'muted' },
};

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The company's time now: the server's clock plus the time since it was asked, so the phone's clock does not matter. */
function useCompanyMinutes(data: TodayData | null | undefined, reload: () => void) {
  const loaded = useRef({ data, at: performance.now() });
  if (loaded.current.data !== data) loaded.current = { data, at: performance.now() };
  const [, tick] = useState(0);
  const minutes = data ? data.minutes + (performance.now() - loaded.current.at) / 60_000 : 0;
  const newDay = minutes >= 1440;
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (newDay) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newDay]);
  return minutes;
}

/** Why check-in or check-out is off now (the server checks it too): too early or too late. */
function offReason(type: 'check_in' | 'check_out', minutes: number, times: TodayData['punchTimes']): { short: string; text: string; late: boolean } | null {
  if (!times) return null;
  const [from, to] = type === 'check_in' ? [times.checkInFrom, times.checkInTo] : [times.checkOutFrom, times.checkOutTo];
  const m = Math.floor(minutes);
  if (from && m < toMinutes(from)) {
    const v = { time: time12(from) };
    return { short: t('Opens {time}', v), text: type === 'check_in' ? t('Check-in opens at {time}.', v) : t('Check-out opens at {time}.', v), late: false };
  }
  if (to && m > toMinutes(to)) {
    const v = { time: time12(to) };
    return { short: t('Closed {time}', v), text: type === 'check_in' ? t('Check-in closed at {time}.', v) : t('Check-out closed at {time}.', v), late: true };
  }
  return null;
}

export function Home() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useLoad(() => api<TodayData>('/attendance/today'), []);
  // Department leave approvers get an Approvals tile with the number of requests waiting.
  const approvals = useLoad(() => api<ApprovalSummary>('/leave/approvals/summary').catch(() => null), []);
  const [device, setDevice] = useState<DeviceStatus | null>(null);

  useEffect(() => {
    deviceStatus().then(setDevice).catch(() => setDevice(null));
    const onFocus = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const firstName = user?.employee?.name.split(' ')[0] ?? user?.name;
  const recordTime = (type: string) => {
    const list = data?.records.filter((r) => r.type === type) ?? [];
    return (type === 'check_out' ? list[list.length - 1] : list[0])?.time ?? null;
  };
  const checkIn = recordTime('check_in');
  const checkOut = recordTime('check_out');
  const minutes = useCompanyMinutes(data, reload);
  const inOff = data ? offReason('check_in', minutes, data.punchTimes) : null;
  const outOff = data ? offReason('check_out', minutes, data.punchTimes) : null;
  // The one to explain: check-in until it is done, then check-out.
  const done = data?.checkedOut ?? null;
  const off = done ? null : !checkIn && !checkOut ? inOff : !checkOut ? outOff : null;
  const scanOff = data?.nextType === 'check_in' ? inOff : data?.nextType === 'check_out' ? outOff : null;
  const offAlert = done ? (
    <Alert tone="good">
      {t('You are done for today.')} {data?.rules.allowEmployeeCorrections && <>{t('Wrong time? To ask HR to fix it, open')} <Link to="/app/corrections">{t('Fix a scan')}</Link></>}
    </Alert>
  ) : off && (
    <Alert tone="warn">
      {off.text} {off.late && data?.rules.allowEmployeeCorrections && <>{t('To ask HR to fix it, open')} <Link to="/app/corrections">{t('Fix a scan')}</Link></>}
    </Alert>
  );
  const s = data?.summary;
  const st = s ? STATUS_TEXT[s.status] ?? { text: DAY_STATUS[s.status]?.label.toUpperCase() ?? '', tone: 'muted' } : null;

  return (
    <>
      <div className="m-hero">
        <div className="row between">
          <div className="company">
            {user?.company?.logo ? <img src={user.company.logo} alt="" /> : <Icon name="building" size={16} />}
            {user?.company?.name}
          </div>
          <button className="btn ghost icon" onClick={reload} aria-label={t('Refresh')}><Icon name="refresh" /></button>
        </div>
        <h1>{greeting(Number(data?.time?.slice(0, 2) ?? new Date().getHours()))}, {firstName}</h1>
        <div className="date">{data ? longDate(data.date) : ' '}</div>
      </div>

      <div className="m-overlap stack">
        {user?.company?.billing?.readOnly && (
          <Alert tone="bad">{t("Your company's subscription has ended, so scanning is paused. Ask your administrator to renew it.")}</Alert>
        )}
        <InAppWarning />
        <div className="card">
          <div className="punch-pair">
            <div>
              <div className="lbl">{t('Check-in')}</div>
              <div className={`val${checkIn ? '' : ' none'}`}>
                {time12(checkIn)} {checkIn && <Icon name="check" size={20} className="ok" />}
              </div>
            </div>
            <div>
              <div className="lbl">{t('Check-out')}</div>
              <div className={`val${checkOut ? '' : ' none'}`}>
                {time12(checkOut)} {checkOut && <Icon name="check" size={20} className="ok" />}
              </div>
            </div>
          </div>
        </div>

        {data?.noScan ? (
          <div className="card card-pad stack tight no-scan-card">
            <div className="row" style={{ gap: 10 }}>
              <span className="ic"><Icon name="check" size={22} /></span>
              <div>
                <strong>{t('No scan needed')}</strong>
                <div className="small muted">{t('As top management, your attendance is recorded automatically on working days. Leave, payslips and approvals work as usual.')}</div>
              </div>
            </div>
          </div>
        ) : data?.rules.allowButtonCheckin ? (
          <>
            <div className="punch-btns">
              <button
                className={`punch-btn in${data.nextType === 'check_in' && !inOff ? ' next' : ''}`}
                disabled={!!checkIn || !!inOff}
                onClick={() => navigate('/app/punch/check_in')}
              >
                <Icon name={inOff && !checkIn ? 'lock' : 'logout'} size={26} />
                <span>{t('CHECK IN')}</span>
                {checkIn ? <small>{t('Done {time}', { time: time12(checkIn) })}</small> : inOff && <small>{inOff.short}</small>}
              </button>
              <button
                className={`punch-btn out${data.nextType === 'check_out' && !done && !outOff ? ' next' : ''}`}
                disabled={!!done || !!outOff}
                onClick={() => navigate('/app/punch/check_out')}
              >
                <Icon name={done ? 'check' : outOff ? 'lock' : 'logout'} size={26} className={done ? 'plain' : undefined} />
                <span>{t('CHECK OUT')}</span>
                {done ? <small>{t('Done {time}', { time: time12(done) })}</small> : checkOut ? <small>{t('Last {time}', { time: time12(checkOut) })}</small> : outOff && <small>{outOff.short}</small>}
              </button>
            </div>
            {data.rules.allowLunchScan && (
              <div className="row" style={{ gap: 8 }}>
                <button className="btn block" disabled={!checkIn || !!recordTime('lunch_out')} onClick={() => navigate('/app/punch/lunch_out')}>{t('Lunch out')}</button>
                <button className="btn block" disabled={!recordTime('lunch_out') || !!recordTime('lunch_in')} onClick={() => navigate('/app/punch/lunch_in')}>{t('Lunch in')}</button>
              </div>
            )}
            {offAlert || <div className="center faint small" style={{ marginTop: -6 }}>{t('Your location is checked when you tap. You must be at the office.')}</div>}
          </>
        ) : (
          <>
            <button className="scan-btn" disabled={!!done || !!scanOff} onClick={() => navigate('/app/scan')}>
              <Icon name={done ? 'check' : scanOff ? 'lock' : 'scan'} size={26} /> {t('SCAN QR')}
            </button>
            {offAlert}
            {data && !done && !scanOff && <div className="center faint small" style={{ marginTop: -6 }}>{t('Next scan:')} <b>{tServer(data.nextTypeLabel)}</b></div>}
          </>
        )}

        {!data?.noScan && device && device.bindingRequired && device.device?.status !== 'active' && (
          <Alert tone="warn">
            {device.device?.status === 'pending' ? tServer(device.message) : t('This phone is not registered yet. It will be registered when you scan, or') + ' '}
            {!device.device && <Link to="/app/device">{t('register it now')}</Link>}
          </Alert>
        )}

        {loading && !data && <Loading />}
        <ErrorText error={error} />

        {data && (
          <div className="card card-pad stack">
            <div className="status-line">
              <span className="muted" style={{ fontWeight: 600 }}>{t("Today's status")}</span>
              {s?.flags.includes('early_leave') && <span className="badge warn">{t('Early leave')}</span>}
              {s && s.overtimeMinutes > 0 && <span className="badge info">{t('Overtime {n} min', { n: s.overtimeMinutes })}</span>}
            </div>
            {st && <div className={`status-big ${st.tone}`}>{st.text}{s && s.lateMinutes > 0 ? ` · ${t('{n} min', { n: s.lateMinutes })}` : ''}</div>}
            {s?.holiday && <div className="muted">{s.holiday}</div>}
            {data.schedule && (
              <div className="row small muted wrap">
                <Icon name="clock" size={15} />
                {t('Work hours {start} – {end} · late after {late}', { start: time12(data.schedule.startTime), end: time12(data.schedule.endTime), late: time12(data.schedule.lateAfter) })}
              </div>
            )}
          </div>
        )}

        <div className="tiles">
          <Link className="tile" to="/app/today"><TileIcon name="today" />{t('Today')}</Link>
          <Link className="tile" to="/app/history"><TileIcon name="history" />{t('History')}</Link>
          <Link className="tile" to="/app/leave/new"><TileIcon name="leave" />{t('Request leave')}</Link>
          <Link className="tile" to="/app/corrections"><TileIcon name="fix" />{t('Fix a scan')}</Link>
          <Link className="tile" to="/app/payslips"><TileIcon name="payslips" />{t('Payslips')}</Link>
          {approvals.data?.isApprover && (
            <Link className="tile" to="/app/approvals">
              <TileIcon name="approvals" />{t('Approvals')}
              {approvals.data.pending > 0 && <span className="tile-count">{approvals.data.pending}</span>}
            </Link>
          )}
        </div>
        <InstallCard compact />
        <Link to="/app/check" className="center small" style={{ marginTop: -4 }}>{t('Problems scanning? Check my phone')}</Link>
      </div>
    </>
  );
}
