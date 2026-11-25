import { FormEvent, useEffect, useState } from 'react';
import { api, login } from '../lib/api';
import { lang, t } from '../lib/i18n';
import { Alert, ErrorText, Field, Loading, useAction } from '../components/ui';
import { PasswordInput } from '../employee/Login';
import { AuthShell } from './AuthShell';

const backLink = <p className="center" style={{ margin: 0 }}><a href="/admin">← {t('Back to sign-in')}</a></p>;

/** /admin/forgot: ask for a reset link by email. */
export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    const ok = await run(() => api('/auth/forgot-password', { method: 'POST', body: { email: address, lang } }));
    if (ok) setSentTo(address);
  }

  if (sentTo) {
    return (
      <AuthShell>
        <div>
          <h1>{t('Check your email')}</h1>
        </div>
        <Alert tone="good">
          {t('If an account uses {email}, a reset link is on its way. The link works for 30 minutes.', { email: sentTo })}
        </Alert>
        <p className="muted" style={{ margin: 0 }}>{t('No email after a few minutes? Check your spam folder, or try again.')}</p>
        <button type="button" className="btn block" onClick={() => setSentTo(null)}>{t('Try again')}</button>
        {backLink}
      </AuthShell>
    );
  }

  return (
    <AuthShell onSubmit={submit}>
      <div>
        <h1>{t('Forgot your password?')}</h1>
        <p className="muted">{t("Enter the email on your account and we'll send you a link to choose a new password.")}</p>
      </div>
      <Field label={t('Email')} htmlFor="fem">
        <input id="fem" className="input lg" type="email" autoCapitalize="none" autoCorrect="off" autoComplete="email" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
      </Field>
      <ErrorText error={error} />
      <button className="btn primary lg block" disabled={busy}>{busy ? t('Sending…') : t('Send reset link')}</button>
      <p className="faint small" style={{ margin: 0 }}>{t('Sign in with a phone number only? Ask your company admin to reset your password. Employees: ask HR.')}</p>
      {backLink}
    </AuthShell>
  );
}

/** /admin/reset#<token>: the link from the email. Choose a new password, then sign in. */
export function ResetPassword() {
  const [token] = useState(() => decodeURIComponent(location.hash.slice(1)));
  const [who, setWho] = useState<{ email: string; name: string } | null>(null);
  const [linkError, setLinkError] = useState<unknown>(null);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const { busy, error, run, setError } = useAction();

  useEffect(() => {
    if (!token) {
      setLinkError(new Error(t('This link has expired or was already used. Ask for a new one.')));
      return;
    }
    api<{ email: string; name: string }>('/auth/reset-password/check', { method: 'POST', body: { token } }).then(setWho, setLinkError);
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== again) return setError(new Error(t('The new passwords do not match.')));
    const r = await run(() => api<{ login: string }>('/auth/reset-password', { method: 'POST', body: { token, password } }));
    if (!r) return;
    // Sign straight in with the new password; the token leaves the address bar.
    await login({ login: r.login, password }).catch(() => undefined);
    location.replace('/admin');
  }

  if (linkError) {
    return (
      <AuthShell>
        <div><h1>{t('Choose a new password')}</h1></div>
        <ErrorText error={linkError} />
        <a className="btn primary lg block" href="/admin/forgot">{t('Ask for a new link')}</a>
        {backLink}
      </AuthShell>
    );
  }
  if (!who) return <Loading />;

  return (
    <AuthShell onSubmit={submit}>
      <div>
        <h1>{t('Choose a new password')}</h1>
        <p className="muted">{t('For {email}', { email: who.email })}</p>
      </div>
      <Field label={t('New password')} htmlFor="np" hint={t('At least 8 characters with a letter and a number.')}>
        <PasswordInput id="np" value={password} onChange={setPassword} autoComplete="new-password" />
      </Field>
      <Field label={t('Type it again')} htmlFor="np2">
        <PasswordInput id="np2" value={again} onChange={setAgain} autoComplete="new-password" />
      </Field>
      <ErrorText error={error} />
      <button className="btn primary lg block" disabled={busy}>{busy ? t('Saving…') : t('Save and sign in')}</button>
      <p className="faint small center" style={{ margin: 0 }}>{t('Saving signs you out on every other device.')}</p>
    </AuthShell>
  );
}
