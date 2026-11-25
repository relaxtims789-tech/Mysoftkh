-- Forgot password: one-time links sent by email, and the email (SMTP) account used to send them.

-- Only a hash of each link's token is kept; a link works once, for 30 minutes.
CREATE TABLE password_resets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  ip_address  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id, created_at);

-- Set by the super admin in Platform settings. smtp_password is encrypted (common/crypto sealSecret).
ALTER TABLE platform_settings ADD COLUMN smtp_host text;
ALTER TABLE platform_settings ADD COLUMN smtp_port integer;
ALTER TABLE platform_settings ADD COLUMN smtp_user text;
ALTER TABLE platform_settings ADD COLUMN smtp_password text;
ALTER TABLE platform_settings ADD COLUMN mail_from_name text;
ALTER TABLE platform_settings ADD COLUMN mail_from_address text;
