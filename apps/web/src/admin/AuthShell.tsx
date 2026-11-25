import { FormEvent, ReactNode } from 'react';
import { t } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { BrandLockup } from '../components/Brand';
import { LangSwitch } from '../components/LangSwitch';

/** The blue sign-in panel with a form beside it: admin sign-in, forgot password and choose a new password. */
export function AuthShell({ onSubmit, children }: { onSubmit?: (e: FormEvent) => void; children: ReactNode }) {
  return (
    <div className="login-wrap">
      <div className="login-art">
        <BrandLockup size="lg" />
        <div className="stack" style={{ gap: 20 }}>
          <h2>{t("Attendance with a printed QR code and your staff's own phones.")}</h2>
          <ul>
            <li><Icon name="pin" /> {t('GPS geofence at every branch')}</li>
            <li><Icon name="phone" /> {t('One registered phone per employee')}</li>
            <li><Icon name="chart" /> {t('Live dashboard and payroll-ready reports')}</li>
          </ul>
        </div>
        <span style={{ opacity: 0.7, fontSize: 12 }}>{t('No tablets, kiosks or attendance machines needed.')}</span>
      </div>
      <div className="login-form">
        <form onSubmit={onSubmit ?? ((e) => e.preventDefault())}>
          <div className="login-form-brand"><BrandLockup size="sm" /></div>
          {children}
          <div className="center"><LangSwitch /></div>
        </form>
      </div>
    </div>
  );
}
