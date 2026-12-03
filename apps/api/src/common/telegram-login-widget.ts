import * as crypto from 'crypto';

/**
 * "Log in with Telegram" button (Telegram Login Widget) data is signed by Telegram with the bot token:
 *   secret = SHA256(bot token)
 *   hash   = hex(HMAC_SHA256(key = secret, message = "key=value" lines of every other field, sorted, joined by "\n"))
 * https://core.telegram.org/widgets/login#checking-authorization
 * (Mini App launch data uses a different key: see telegram-init-data.ts.)
 */

export interface TelegramLoginData {
  id: number | string;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number | string;
  hash: string;
}

export interface VerifiedTelegramLogin {
  id: number;
  username: string | null;
  firstName: string | null;
  authDate: number;
}

const FIELDS = ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date'] as const;

export function signTelegramLogin(fields: Record<string, string | number>, botToken: string): string {
  const check = Object.keys(fields).filter((k) => k !== 'hash' && fields[k] !== undefined && fields[k] !== null).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const secret = crypto.createHash('sha256').update(botToken).digest();
  return crypto.createHmac('sha256', secret).update(check).digest('hex');
}

/** Null unless the data is signed with this bot's token and not older than `maxAgeSeconds` (default 1 hour). */
export function verifyTelegramLogin(data: TelegramLoginData, botToken: string, maxAgeSeconds = 3600, now = Date.now()): VerifiedTelegramLogin | null {
  if (!data || !botToken || typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) return null;
  const fields: Record<string, string> = {};
  for (const k of FIELDS) {
    const v = (data as any)[k];
    if (v !== undefined && v !== null && v !== '') fields[k] = String(v);
  }
  const id = Number(fields.id);
  const authDate = Number(fields.auth_date);
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(authDate)) return null;
  const expected = signTelegramLogin(fields, botToken);
  if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(data.hash, 'hex'))) return null;
  const age = now / 1000 - authDate;
  if (age > maxAgeSeconds || age < -300) return null;
  return { id, username: fields.username ?? null, firstName: fields.first_name ?? null, authDate };
}
