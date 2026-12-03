import { signTelegramLogin, verifyTelegramLogin } from './telegram-login-widget';

const TOKEN = '123456:ABC-test';
const now = Date.UTC(2026, 10, 27, 3, 0, 0);
const fields = { id: 4242, first_name: 'Dara', username: 'dara', auth_date: Math.floor(now / 1000) - 60 };
const signed = { ...fields, hash: signTelegramLogin(fields, TOKEN) };

describe('verifyTelegramLogin (Log in with Telegram button)', () => {
  it('accepts data signed with the bot token', () => {
    expect(verifyTelegramLogin(signed, TOKEN, 3600, now)).toEqual({ id: 4242, username: 'dara', firstName: 'Dara', authDate: fields.auth_date });
  });
  it('rejects another bot, a changed field or a bad hash', () => {
    expect(verifyTelegramLogin(signed, '999:other', 3600, now)).toBeNull();
    expect(verifyTelegramLogin({ ...signed, id: 4243 }, TOKEN, 3600, now)).toBeNull();
    expect(verifyTelegramLogin({ ...signed, hash: 'x'.repeat(64) }, TOKEN, 3600, now)).toBeNull();
  });
  it('rejects old or future-dated data', () => {
    const old = { ...fields, auth_date: Math.floor(now / 1000) - 7200 };
    expect(verifyTelegramLogin({ ...old, hash: signTelegramLogin(old, TOKEN) }, TOKEN, 3600, now)).toBeNull();
    const future = { ...fields, auth_date: Math.floor(now / 1000) + 3600 };
    expect(verifyTelegramLogin({ ...future, hash: signTelegramLogin(future, TOKEN) }, TOKEN, 3600, now)).toBeNull();
  });
  it('uses a different key from Mini App data (the two cannot be swapped)', async () => {
    const { signInitData } = await import('./telegram-init-data');
    const mini = signInitData(Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v)])), TOKEN);
    expect(verifyTelegramLogin({ ...fields, hash: mini }, TOKEN, 3600, now)).toBeNull();
  });
});
