import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, loginWithTelegram, SessionResponse } from '../lib/api';
import { t } from '../lib/i18n';
import { isMiniApp } from '../lib/telegram';
import { ErrorText } from './ui';

const FIELDS = ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date', 'hash'] as const;

/**
 * "Log in with Telegram" (Telegram Login Widget) for the web sign-in pages, in redirect mode: after the person
 * confirms in Telegram, the browser comes back to this page with Telegram's signed data in the address, which the
 * server checks (no script callback, so the page's strict security policy stays as it is).
 * Shown only when the staff bot is set up, and not inside the Telegram Mini App (there Telegram signs in by itself).
 * Works for accounts that connected Telegram once in their profile; Telegram only shows the button on the domain set
 * for the bot in @BotFather (/setdomain).
 */
export function TelegramLoginButton({ onSignedIn }: { onSignedIn: (s: SessionResponse) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [bot, setBot] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const loc = useLocation();

  // Coming back from Telegram: sign in with the data in the address, then remove it from the address.
  useEffect(() => {
    const q = new URLSearchParams(loc.search);
    if (!q.get('hash') || !q.get('id') || !q.get('auth_date')) return;
    const data: Record<string, string | number> = {};
    for (const k of FIELDS) {
      const v = q.get(k);
      if (v !== null) data[k] = k === 'id' || k === 'auth_date' ? Number(v) : v;
      q.delete(k);
    }
    // Remove Telegram's data from the address (and the browser history) right away.
    navigate({ pathname: loc.pathname, search: q.toString() ? `?${q}` : '', hash: loc.hash }, { replace: true });
    setBusy(true);
    loginWithTelegram(data)
      .then(onSignedIn)
      .catch((e) => setError(e instanceof Error ? e : new Error(t('Telegram sign-in failed.'))))
      .finally(() => setBusy(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isMiniApp()) return;
    api<{ botUsername: string | null }>('/auth/telegram/login-config').then((r) => setBot(r.botUsername)).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!bot || !box.current) return;
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-widget.js?22';
    s.async = true;
    s.setAttribute('data-telegram-login', bot);
    s.setAttribute('data-size', 'large');
    s.setAttribute('data-radius', '10');
    s.setAttribute('data-request-access', 'write');
    s.setAttribute('data-auth-url', `${location.origin}${location.pathname}`);
    box.current.innerHTML = '';
    box.current.appendChild(s);
  }, [bot]);

  if (!bot && !busy && !error) return null;
  return (
    <div className="tg-login">
      <div className="tg-or"><span>{t('or')}</span></div>
      {bot && <div ref={box} className="tg-widget" aria-label={t('Log in with Telegram')} />}
      {busy && <div className="faint small center">{t('Signing in…')}</div>}
      <ErrorText error={error} />
      {bot && <div className="faint small center">{t('Connect Telegram once in your profile, then sign in with it.')}</div>}
    </div>
  );
}
