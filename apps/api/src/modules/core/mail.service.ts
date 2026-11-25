import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { config } from '../../config';
import { openSecret } from '../../common/crypto';
import { Db } from '../../database/db.service';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

interface SmtpSettings {
  host: string;
  port: number;
  user: string | null;
  password: string | null;
  fromName: string;
  fromAddress: string;
}

/**
 * Sends email through the SMTP account the super admin sets in Platform settings (Gmail with an app password,
 * Brevo, Zoho...). Used for forgot-password links. In tests nothing is sent: messages are kept in `outbox`.
 */
@Injectable()
export class MailService {
  private readonly log = new Logger('Mail');
  /** Test mode only: every message that would have been sent. */
  readonly outbox: MailMessage[] = [];

  constructor(private readonly db: Db) {}

  private async settings(): Promise<SmtpSettings | null> {
    const r = await this.db.one('SELECT smtp_host, smtp_port, smtp_user, smtp_password, mail_from_name, mail_from_address FROM platform_settings WHERE id = 1');
    if (!r.smtp_host || !r.mail_from_address) return null;
    return {
      host: r.smtp_host,
      port: r.smtp_port || 587,
      user: r.smtp_user,
      password: openSecret(config.jwtSecret, r.smtp_password),
      fromName: r.mail_from_name || 'MySoft Attendance',
      fromAddress: r.mail_from_address,
    };
  }

  /** True when an SMTP server and a from-address are saved. */
  async ready(): Promise<boolean> {
    return !!(await this.settings());
  }

  /** Sends one message; throws with the mail server's answer when it fails. */
  async send(msg: MailMessage): Promise<void> {
    const s = await this.settings();
    if (!s) throw new Error('Email is not set up.');
    if (config.isTest) {
      this.outbox.push(msg);
      return;
    }
    const transport = nodemailer.createTransport({
      host: s.host,
      port: s.port,
      secure: s.port === 465, // 465 = TLS from the start; 587 / 25 upgrade with STARTTLS
      auth: s.user ? { user: s.user, pass: s.password ?? '' } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 20_000,
    });
    await transport.sendMail({ from: { name: s.fromName, address: s.fromAddress }, to: msg.to, subject: msg.subject, text: msg.text, html: msg.html });
    this.log.log(`Sent "${msg.subject}" to ${msg.to.replace(/^(.).*(@.*)$/, '$1***$2')}`);
  }
}
