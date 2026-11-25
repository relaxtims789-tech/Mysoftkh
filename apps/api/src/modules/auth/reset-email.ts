import { escapeHtml } from '../../common/html';
import type { MailMessage } from '../core/mail.service';

/** The forgot-password email, in the language the person chose on the sign-in page. */
export function resetEmail(lang: 'en' | 'km', to: string, name: string, link: string, minutes: number): MailMessage {
  const km = lang === 'km';
  const T = km
    ? {
        subject: 'កំណត់ពាក្យសម្ងាត់ថ្មី MySoft Attendance',
        hello: `សួស្តី ${name},`,
        asked: `មាននរណាម្នាក់បានស្នើសុំកំណត់ពាក្យសម្ងាត់ឡើងវិញ សម្រាប់គណនី MySoft Attendance របស់អ្នក (${to})។`,
        button: 'ជ្រើសរើសពាក្យសម្ងាត់ថ្មី',
        once: `តំណនេះប្រើបានតែម្តង ក្នុងរយៈពេល ${minutes} នាទី។ ប្រសិនបើអ្នកមិនបានស្នើសុំទេ សូមកុំខ្វល់ពីអ៊ីមែលនេះ ពាក្យសម្ងាត់របស់អ្នកនៅដដែល។`,
        copy: 'ប្រសិនបើប៊ូតុងមិនដំណើរការ សូមចម្លងតំណនេះទៅកម្មវិធីរុករក៖',
      }
    : {
        subject: 'Reset your MySoft Attendance password',
        hello: `Hello ${name},`,
        asked: `Someone asked to reset the password for your MySoft Attendance account (${to}).`,
        button: 'Choose a new password',
        once: `The link works once, for ${minutes} minutes. If you didn't ask for this, ignore this email; your password stays the same.`,
        copy: "If the button doesn't work, copy this link into your browser:",
      };
  const font = km ? "'Kantumruy Pro', 'Khmer OS', Arial, sans-serif" : 'Arial, Helvetica, sans-serif';
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px;background:#f3f6fb;font-family:${font};color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;border:1px solid #e5e7eb">
<tr><td style="padding:24px 28px 0"><div style="font-size:20px;font-weight:bold;color:#1e3a8a">MySoft Attendance</div></td></tr>
<tr><td style="padding:16px 28px 0;font-size:15px;line-height:1.6">
<p style="margin:0 0 10px">${escapeHtml(T.hello)}</p>
<p style="margin:0 0 20px">${escapeHtml(T.asked)}</p>
<a href="${escapeHtml(link)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px">${escapeHtml(T.button)}</a>
<p style="margin:20px 0 0;font-size:13px;color:#6b7280">${escapeHtml(T.once)}</p>
</td></tr>
<tr><td style="padding:18px 28px 24px;font-size:12px;color:#9ca3af;line-height:1.5">${escapeHtml(T.copy)}<br><a href="${escapeHtml(link)}" style="color:#1d4ed8;word-break:break-all">${escapeHtml(link)}</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = `${T.hello}\n\n${T.asked}\n\n${T.button}:\n${link}\n\n${T.once}\n`;
  return { to, subject: T.subject, text, html };
}
