import { lazy, Suspense, useCallback, useState } from 'react';
import { t } from '../lib/i18n';
import type { GuideApp } from '../guide/topics';
import { Icon } from './Icon';

// The guide texts load only when someone opens the guide.
const GuidePanel = lazy(() => import('../guide/GuidePanel'));

/** Opens the user guide at the page the user is on. Placed next to the language switch. */
export function GuideButton({ app, className = 'btn sm ghost' }: { app: GuideApp; className?: string }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog"><Icon name="book" size={16} /> {t('Guide')}</button>
      {open && <Suspense fallback={null}><GuidePanel app={app} onClose={close} /></Suspense>}
    </>
  );
}
