import { Bilingual, dayLabel, GroupKind, time12, TgButton } from './telegram.service';

/** Texts of the Telegram messages to staff, in English and Khmer. */

const KM_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
const kmDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${KM_MONTHS[m - 1]} ${y}`;
};
const monthEn = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthKm = (month: string) => `${KM_MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

const TYPE: Record<string, Bilingual> = {
  check_in: { en: 'Checked in', km: 'ចុះវត្តមានចូល' },
  check_out: { en: 'Checked out', km: 'ចុះវត្តមានចេញ' },
  lunch_out: { en: 'Lunch out', km: 'ចេញសម្រាកថ្ងៃត្រង់' },
  lunch_in: { en: 'Back from lunch', km: 'ចូលវិញក្រោយសម្រាក' },
};
const TYPE_NOUN: Record<string, Bilingual> = {
  check_in: { en: 'check-in', km: 'ចុះវត្តមានចូល' },
  check_out: { en: 'check-out', km: 'ចុះវត្តមានចេញ' },
  lunch_out: { en: 'lunch-out', km: 'ចេញសម្រាក' },
  lunch_in: { en: 'lunch-in', km: 'ចូលវិញក្រោយសម្រាក' },
};
const LEAVE: Record<string, Bilingual> = {
  annual: { en: 'Annual leave', km: 'ច្បាប់ប្រចាំឆ្នាំ' },
  sick: { en: 'Sick leave', km: 'ច្បាប់ឈឺ' },
  special: { en: 'Special leave', km: 'ច្បាប់ពិសេស' },
  personal: { en: 'Personal leave', km: 'ច្បាប់ផ្ទាល់ខ្លួន' },
  maternity: { en: 'Maternity leave', km: 'ច្បាប់មាតុភាព' },
  paternity: { en: 'Paternity leave', km: 'ច្បាប់សម្រាកលំហែបិតា' },
  unpaid: { en: 'Unpaid leave', km: 'ច្បាប់គ្មានប្រាក់ខែ' },
  other: { en: 'Leave', km: 'ច្បាប់ឈប់សម្រាក' },
};

/** A leave request for the Telegram messages: hours = all its hours (leave by hours, or days x the work-day hours). */
export interface LeaveInfo {
  type: string; start: string; end: string; days: number; hours?: number | null;
  startTime?: string | null; endTime?: string | null; reason?: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The type / date / duration lines of a leave message, in English and Khmer. */
function leaveLines(l: LeaveInfo): { en: string[]; km: string[] } {
  const t = LEAVE[l.type] ?? LEAVE.other;
  const byTime = l.startTime && l.endTime ? ` · ${l.startTime.slice(0, 5)}–${l.endTime.slice(0, 5)}` : '';
  const enDate = (l.start === l.end ? dayLabel(l.start) : `${dayLabel(l.start)} – ${dayLabel(l.end)}`) + byTime;
  const kmDate2 = (l.start === l.end ? kmDate(l.start) : `${kmDate(l.start)} ដល់ ${kmDate(l.end)}`) + byTime;
  const h = l.hours != null ? r2(Number(l.hours)) : null;
  const days = r2(Number(l.days));
  let enDur: string; let kmDur: string;
  if (byTime && h != null) { enDur = `${h} h`; kmDur = `${h} ម៉ោង`; }
  else {
    const dEn = days === 0.5 ? '½ day' : `${days} day${days === 1 ? '' : 's'}`;
    const dKm = days === 0.5 ? '½ ថ្ងៃ' : `${days} ថ្ងៃ`;
    enDur = h != null ? `${dEn} (${h} h)` : dEn;
    kmDur = h != null ? `${dKm} (${h} ម៉ោង)` : dKm;
  }
  return {
    en: [`📋 Type: ${t.en}`, `📅 Date: ${enDate}`, `⏱️ Duration: ${enDur}`],
    km: [`📋 ប្រភេទ៖ ${t.km}`, `📅 កាលបរិច្ឆេទ៖ ${kmDate2}`, `⏱️ រយៈពេល៖ ${kmDur}`],
  };
}

/** Messages to a company's Telegram group. */
const KIND_NAMES: Record<GroupKind, Bilingual> = {
  check_in: { en: 'check-ins', km: 'ចុះវត្តមានចូល' },
  check_out: { en: 'check-outs', km: 'ចុះវត្តមានចេញ' },
  leave_staff: { en: 'leave requests of staff', km: 'សំណើច្បាប់របស់បុគ្គលិក' },
  leave_manager: { en: 'leave requests of managers', km: 'សំណើច្បាប់របស់ប្រធាន' },
  correction: { en: 'fix-scan requests', km: 'សំណើកែការស្កេន' },
};
const kindNames = (kinds: GroupKind[], l: 'en' | 'km') => kinds.map((k) => KIND_NAMES[k][l]).join(l === 'en' ? ', ' : ' · ');

export const groupMessages = {
  punch(p: { name: string; code: string; type: string; time: string; branch: string; status: string; lateMinutes: number; earlyMinutes: number; overtimeMinutes: number }): Bilingual {
    const t = TYPE[p.type] ?? TYPE.check_in;
    const icon = p.type === 'check_out' ? '🔴' : '🟢';
    const extra: Bilingual =
      p.status === 'late' ? { en: ` · ⚠️ late ${p.lateMinutes} min`, km: ` · ⚠️ យឺត ${p.lateMinutes} នាទី` }
      : p.status === 'early_leave' ? { en: ` · ⚠️ left ${p.earlyMinutes} min early`, km: ` · ⚠️ ចេញមុនម៉ោង ${p.earlyMinutes} នាទី` }
      : p.overtimeMinutes > 0 ? { en: ` · ⏱ overtime ${p.overtimeMinutes} min`, km: ` · ⏱ ម៉ោងបន្ថែម ${p.overtimeMinutes} នាទី` }
      : p.type === 'check_in' ? { en: ' · on time', km: ' · ទាន់ម៉ោង' } : { en: '', km: '' };
    return {
      en: `${icon} ${p.name} (${p.code}) · ${t.en} ${time12(p.time)}
📍 ${p.branch}${extra.en}`,
      km: `${icon} ${p.name} (${p.code}) · ${t.km} ${time12(p.time)}
📍 ${p.branch}${extra.km}`,
    };
  },
  connected(company: string, events: string[]): Bilingual {
    const names: Record<string, Bilingual> = {
      check_in: { en: 'check-ins', km: 'ចុះវត្តមានចូល' }, check_out: { en: 'check-outs', km: 'ចុះវត្តមានចេញ' },
      leave: { en: 'leave requests', km: 'សំណើច្បាប់' }, correction: { en: 'fix-scan requests', km: 'សំណើកែការស្កេន' },
    };
    const list = (l: 'en' | 'km') => events.map((e) => names[e]?.[l] ?? e).join(l === 'en' ? ', ' : ' · ');
    return {
      en: `✅ This group is now connected to ${company} (MySoft Attendance).
It will receive: ${list('en')}.`,
      km: `✅ ក្រុមនេះបានភ្ជាប់ជាមួយ ${company} (MySoft Attendance) ហើយ។
នឹងទទួលបាន៖ ${list('km')}។`,
    };
  },
  topicSet(kinds: GroupKind[]): Bilingual {
    if (!kinds.length) return { en: '✅ This topic is now in the list in MySoft Attendance.', km: '✅ ប្រធានបទនេះមានក្នុងបញ្ជីរបស់ MySoft Attendance ហើយ។' };
    return { en: `✅ This topic now receives: ${kindNames(kinds, 'en')}.`, km: `✅ ប្រធានបទនេះនឹងទទួល៖ ${kindNames(kinds, 'km')}។` };
  },
  topicAdminsOnly: { en: 'Only admins of this group can do that.', km: 'មានតែអ្នកគ្រប់គ្រងក្រុមនេះទេ ដែលអាចធ្វើបាន។' } as Bilingual,
  topicNotConnected: {
    en: 'This group is not connected yet. In MySoft Attendance open Settings → Telegram groups and press "Connect a Telegram group" first.',
    km: 'ក្រុមនេះមិនទាន់បានភ្ជាប់ទេ។ សូមបើក Settings → Telegram groups ក្នុង MySoft Attendance ហើយចុច «Connect a Telegram group» ជាមុនសិន។',
  } as Bilingual,
  testTopic(company: string, kinds: GroupKind[]): Bilingual {
    return {
      en: `🔔 Test message for ${company}. Posted here: ${kindNames(kinds, 'en') || 'nothing yet'}.`,
      km: `🔔 សារសាកល្បងសម្រាប់ ${company}។ ទីនេះទទួល៖ ${kindNames(kinds, 'km') || 'មិនទាន់មាន'}។`,
    };
  },
  test(company: string): Bilingual {
    return { en: `🔔 Test message from MySoft Attendance for ${company}. Group alerts work.`, km: `🔔 សារសាកល្បងពី MySoft Attendance សម្រាប់ ${company}។ ការជូនដំណឹងក្នុងក្រុមដំណើរការ។` };
  },
};

export const REVIEW_LEAVE = { text: { en: '📋 Review', km: '📋 ពិនិត្យ' }, path: '/admin/leave' };
export const REVIEW_CORRECTION = { text: { en: '📋 Review', km: '📋 ពិនិត្យ' }, path: '/admin/corrections' };
export const LIVE_LINK = { text: { en: '👀 Live attendance', km: '👀 វត្តមានផ្ទាល់' }, path: '/admin/live' };

export const OPEN_APP: TgButton = { text: { en: '📲 Open attendance', km: '📲 បើកកម្មវិធីវត្តមាន' }, path: '/app' };

const note = (n?: string | null): Bilingual => (n?.trim() ? { en: `\nNote: ${n.trim()}`, km: `\nចំណាំ៖ ${n.trim()}` } : { en: '', km: '' });

/** Title line, then one fact per line (the same layout as the leave messages). */
const card = (en: string[], km: string[]): Bilingual => ({ en: en.filter(Boolean).join('\n'), km: km.filter(Boolean).join('\n') });
/** 105 -> "1 h 45 min" / "1 ម៉ោង 45 នាទី"; 30 -> "30 min". */
const durEn = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
const durKm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} ម៉ោង${m % 60 ? ` ${m % 60} នាទី` : ''}` : `${m} នាទី`);
const noteLines = (n?: string | null): [string, string] => [`💬 Note: ${n?.trim() || '—'}`, `💬 កំណត់សម្គាល់៖ ${n?.trim() || '—'}`];

/** Messages to one staff member (staff bot). */
export const tgMessages = {
  punch(p: { type: string; time: string; branch: string; status: string; lateMinutes: number; earlyMinutes: number; overtimeMinutes: number }): Bilingual {
    const t = TYPE[p.type] ?? TYPE.check_in;
    const extra: [string, string] =
      p.status === 'late' ? [`⚠️ Late: ${durEn(p.lateMinutes)}`, `⚠️ យឺត៖ ${durKm(p.lateMinutes)}`]
      : p.status === 'early_leave' ? [`⚠️ Left early: ${durEn(p.earlyMinutes)}`, `⚠️ ចេញមុនម៉ោង៖ ${durKm(p.earlyMinutes)}`]
      : p.overtimeMinutes > 0 ? [`⏱️ Overtime: ${durEn(p.overtimeMinutes)}`, `⏱️ ម៉ោងបន្ថែម៖ ${durKm(p.overtimeMinutes)}`]
      : ['', ''];
    return card(
      [`✅ ${t.en}`, `🕗 Time: ${time12(p.time)}`, `📍 Branch: ${p.branch}`, extra[0]],
      [`✅ ${t.km}`, `🕗 ម៉ោង៖ ${time12(p.time)}`, `📍 សាខា៖ ${p.branch}`, extra[1]],
    );
  },
  /** The answer to the employee: same layout as the request, with the approver's note. */
  leave(decision: 'approve' | 'reject', l: LeaveInfo, reviewNote?: string | null): Bilingual {
    const lines = leaveLines(l);
    const n = noteLines(reviewNote);
    return decision === 'approve'
      ? card(['✅ Your leave was approved', ...lines.en, n[0]], ['✅ ច្បាប់របស់អ្នកត្រូវបានអនុម័ត', ...lines.km, n[1]])
      : card(['❌ Your leave was not approved', ...lines.en, n[0]], ['❌ ច្បាប់របស់អ្នកមិនត្រូវបានអនុម័តទេ', ...lines.km, n[1]]);
  },
  /** "Forgot to scan" request decided. time = the time asked for (HH:MM), when known. */
  correction(decision: 'approve' | 'reject', date: string, type: string, reviewNote?: string | null, time?: string | null): Bilingual {
    const t = TYPE_NOUN[type] ?? TYPE_NOUN.check_in;
    const typeKm = (TYPE[type] ?? TYPE.check_in).km;
    const typeEn = (TYPE[type] ?? TYPE.check_in).en;
    const n = noteLines(reviewNote);
    const title = decision === 'approve'
      ? [`✅ Your ${t.en} correction was approved`, '✅ សំណើកែការស្កេនត្រូវបានអនុម័ត']
      : [`❌ Your ${t.en} correction was not approved`, '❌ សំណើកែការស្កេនមិនត្រូវបានអនុម័តទេ'];
    return card(
      [title[0], `📋 Type: ${typeEn}`, `📅 Date: ${dayLabel(date)}`, time ? `🕗 Time: ${time12(time)}` : '', n[0]],
      [title[1], `📋 ប្រភេទ៖ ${typeKm}`, `📅 កាលបរិច្ឆេទ៖ ${kmDate(date)}`, time ? `🕗 ម៉ោង៖ ${time12(time)}` : '', n[1]],
    );
  },
  overtime(decision: 'approve' | 'reject', date: string, minutes: number, reviewNote?: string | null): Bilingual {
    const n = noteLines(reviewNote);
    return decision === 'approve'
      ? card(['✅ Your overtime was approved', `📅 Date: ${dayLabel(date)}`, `⏱️ Approved: ${durEn(minutes)}`, n[0]],
        ['✅ ម៉ោងបន្ថែមត្រូវបានអនុម័ត', `📅 កាលបរិច្ឆេទ៖ ${kmDate(date)}`, `⏱️ បានអនុម័ត៖ ${durKm(minutes)}`, n[1]])
      : card(['❌ Your overtime was not approved', `📅 Date: ${dayLabel(date)}`, n[0]],
        ['❌ ម៉ោងបន្ថែមមិនត្រូវបានអនុម័តទេ', `📅 កាលបរិច្ឆេទ៖ ${kmDate(date)}`, n[1]]);
  },
  device(decision: 'approve' | 'reject' | 'revoke', name: string | null): Bilingual {
    const phone: [string, string] = name ? [`📱 Phone: ${name}`, `📱 ទូរស័ព្ទ៖ ${name}`] : ['', ''];
    if (decision === 'approve') {
      return card(['✅ Your phone was approved', phone[0], '👉 You can check in now'], ['✅ ទូរស័ព្ទរបស់អ្នកត្រូវបានអនុម័ត', phone[1], '👉 ឥឡូវអ្នកអាចចុះវត្តមានបានហើយ']);
    }
    return card(['❌ Your phone cannot be used for attendance', phone[0], '👉 Please contact HR'], ['❌ ទូរស័ព្ទរបស់អ្នកមិនអាចប្រើចុះវត្តមានបានទេ', phone[1], '👉 សូមទាក់ទង HR']);
  },
  payslip(month: string, net: number, currency: string): Bilingual {
    const amount = currency === 'KHR' ? `${Math.round(net).toLocaleString('en-US')} ៛` : `${net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
    return card(
      ['💵 Your payslip is ready', `📅 Month: ${monthEn(month)}`, `💰 Net pay: ${amount}`],
      ['💵 ប័ណ្ណបើកប្រាក់ខែរួចរាល់', `📅 ខែ៖ ${monthKm(month)}`, `💰 ប្រាក់ខែសុទ្ធ៖ ${amount}`],
    );
  },
  payslipButton(month: string): TgButton {
    return { text: { en: '💵 View payslip', km: '💵 មើលប័ណ្ណបើកប្រាក់ខែ' }, path: `/app/payslips/${month}` };
  },
  reminder(checkInTime: string): Bilingual {
    return card(
      ["⏰ Don't forget to check out", `🕗 Checked in: ${time12(checkInTime)}`, "📌 You haven't checked out yet"],
      ['⏰ កុំភ្លេចចុះវត្តមានចេញ', `🕗 ចុះវត្តមានចូល៖ ${time12(checkInTime)}`, '📌 មិនទាន់ចុះវត្តមានចេញទេ'],
    );
  },
  welcome: {
    en: '👋 Welcome to MySoft Attendance!\nTap the button below to open the app, sign in once with your company code, and check in with your phone.',
    km: '👋 សូមស្វាគមន៍មកកាន់ MySoft Attendance!\nចុចប៊ូតុងខាងក្រោម ដើម្បីបើកកម្មវិធី ចូលគណនីតែម្តងដោយប្រើលេខកូដក្រុមហ៊ុន ហើយចុះវត្តមានដោយទូរស័ព្ទរបស់អ្នក។',
  } as Bilingual,

  linked(name: string, company: string | null, code?: string | null): Bilingual {
    const who = code ? `${name} (${code})` : name;
    return card(
      ['✅ Telegram is now connected', `👤 Name: ${who}`, company ? `🏢 Company: ${company}` : '', "🔔 You'll get messages about your attendance, approvals and payslips"],
      ['✅ Telegram បានភ្ជាប់ហើយ', `👤 ឈ្មោះ៖ ${who}`, company ? `🏢 ក្រុមហ៊ុន៖ ${company}` : '', '🔔 អ្នកនឹងទទួលបានសារអំពីវត្តមាន ការអនុម័ត និងប្រាក់ខែ'],
    );
  },

  linkExpired: {
    en: '⚠️ This link has expired. Open the attendance app, go to Profile → Connect Telegram and try again.',
    km: '⚠️ តំណនេះផុតកំណត់ហើយ។ សូមបើកកម្មវិធីវត្តមាន ចូលទៅ Profile → Connect Telegram ហើយសាកម្តងទៀត។',
  } as Bilingual,
};

// ---------- admin bot ----------

const LEAVE_EN = (t: string) => (LEAVE[t] ?? LEAVE.other).en;
const LEAVE_KM = (t: string) => (LEAVE[t] ?? LEAVE.other).km;
const who = (name: string, code: string) => `${name} (${code})`;

export const MANAGE_APP: TgButton = { text: { en: '🗂 Open admin app', km: '🗂 បើកកម្មវិធីគ្រប់គ្រង' }, path: '/manage' };
export const REVIEW: TgButton = { text: { en: '✅ Review now', km: '✅ ពិនិត្យឥឡូវ' }, path: '/manage/approvals' };
export const LIVE: TgButton = { text: { en: '👥 Live attendance', km: '👥 វត្តមានផ្ទាល់' }, path: '/manage/live' };

/** Names, at most `max`, then "and N more". */
function list(names: string[], max = 15, more: Bilingual = { en: 'and {n} more', km: 'និង {n} នាក់ទៀត' }): Bilingual {
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  const tail = (t: string) => (rest > 0 ? `\n• ${t.replace('{n}', String(rest))}` : '');
  const body = shown.map((n) => `• ${n}`).join('\n');
  return { en: body + tail(more.en), km: body + tail(more.km) };
}

export const adminMessages = {
  newDevice(name: string, code: string, device: string | null): Bilingual {
    const d = device ? ` – ${device}` : '';
    return { en: `📱 New phone waiting for approval\n${who(name, code)}${d}`, km: `📱 ទូរស័ព្ទថ្មីកំពុងរង់ចាំការអនុម័ត\n${who(name, code)}${d}` };
  },
  /** New leave request: name, type, date, duration and reason, one per line. */
  newLeave(name: string, code: string, l: LeaveInfo): Bilingual {
    const lines = leaveLines(l);
    const reason = l.reason?.trim() || '—';
    return {
      en: ['🌴 New leave request', `👤 Name: ${who(name, code)}`, ...lines.en, `📝 Reason: ${reason}`].join('\n'),
      km: ['🌴 សំណើច្បាប់ថ្មី', `👤 ឈ្មោះ៖ ${who(name, code)}`, ...lines.km, `📝 មូលហេតុ៖ ${reason}`].join('\n'),
    };
  },
  newCorrection(name: string, code: string, date: string, type: string, time: string | null, reason: string): Bilingual {
    const t = TYPE_NOUN[type] ?? TYPE_NOUN.check_in;
    const at = time ? ` ${time12(time)}` : '';
    return {
      en: `🛠 Correction request: ${who(name, code)}\n${t.en}${at} on ${dayLabel(date)}\n“${reason}”`,
      km: `🛠 សំណើកែតម្រូវ៖ ${who(name, code)}\n${t.km}${at} ថ្ងៃ ${kmDate(date)}\n“${reason}”`,
    };
  },
  newOvertime(name: string, code: string, date: string, minutes: number): Bilingual {
    return {
      en: `⏱ Overtime to approve: ${who(name, code)}\n${minutes} min on ${dayLabel(date)}`,
      km: `⏱ ម៉ោងបន្ថែមត្រូវអនុម័ត៖ ${who(name, code)}\n${minutes} នាទី ថ្ងៃ ${kmDate(date)}`,
    };
  },
  late(name: string, code: string, time: string, minutes: number, branch: string): Bilingual {
    return {
      en: `⏰ Late: ${who(name, code)}\nChecked in ${time12(time)} (${minutes} min late) at ${branch}`,
      km: `⏰ មកយឺត៖ ${who(name, code)}\nចុះវត្តមានចូលម៉ោង ${time12(time)} (យឺត ${minutes} នាទី) នៅ ${branch}`,
    };
  },
  rejectedScan(name: string, code: string, reason: string, detail: string | null): Bilingual {
    const d = detail ? `\n${detail}` : '';
    return { en: `🚫 Scan refused: ${who(name, code)}\n${reason}${d}`, km: `🚫 ការស្កេនត្រូវបានបដិសេធ៖ ${who(name, code)}\n${reason}${d}` };
  },
  absent(date: string, names: string[]): Bilingual {
    const l = list(names);
    return {
      en: `❗ Not checked in yet on ${dayLabel(date)} (${names.length}):\n${l.en}`,
      km: `❗ មិនទាន់ចុះវត្តមាននៅថ្ងៃ ${kmDate(date)} (${names.length} នាក់)៖\n${l.km}`,
    };
  },
  summary(date: string, c: { scheduled: number; present: number; late: number; absent: number; leave: number; notYet: number }, late: string[], absent: string[]): Bilingual {
    const lateL = late.length ? list(late, 10) : null;
    const absL = absent.length ? list(absent, 10) : null;
    return {
      en: `📊 Attendance ${dayLabel(date)}\n✅ Present ${c.present}/${c.scheduled}  ⏰ Late ${c.late}  ❗ Absent ${c.absent}  🌴 Leave ${c.leave}${c.notYet ? `  ⌛ Not yet ${c.notYet}` : ''}`
        + (lateL ? `\n\nLate:\n${lateL.en}` : '') + (absL ? `\n\nAbsent:\n${absL.en}` : ''),
      km: `📊 វត្តមាន ${kmDate(date)}\n✅ មកធ្វើការ ${c.present}/${c.scheduled}  ⏰ យឺត ${c.late}  ❗ អវត្តមាន ${c.absent}  🌴 ច្បាប់ ${c.leave}${c.notYet ? `  ⌛ មិនទាន់មក ${c.notYet}` : ''}`
        + (lateL ? `\n\nមកយឺត៖\n${lateL.km}` : '') + (absL ? `\n\nអវត្តមាន៖\n${absL.km}` : ''),
    };
  },
  welcome: {
    en: '👋 MySoft Attendance for admins, HR and managers.\nTap the button below, sign in once with your email or phone, and you will get approvals, a morning summary and alerts here.',
    km: '👋 MySoft Attendance សម្រាប់អ្នកគ្រប់គ្រង HR និងប្រធានផ្នែក។\nចុចប៊ូតុងខាងក្រោម ចូលគណនីតែម្តងដោយអ៊ីមែល ឬលេខទូរស័ព្ទ ហើយអ្នកនឹងទទួលបានការអនុម័ត សេចក្តីសង្ខេបពេលព្រឹក និងការជូនដំណឹងនៅទីនេះ។',
  } as Bilingual,
};
