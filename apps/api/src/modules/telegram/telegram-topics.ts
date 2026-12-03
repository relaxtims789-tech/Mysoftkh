import { Injectable } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, Length } from 'class-validator';
import { AuthUser, requireCompany } from '../../common/auth';
import { badRequest, notFound } from '../../common/errors';
import { Db } from '../../database/db.service';
import { AuditService } from '../audit/audit.service';
import { groupMessages } from '../core/telegram-messages';
import { BotKind, GROUP_EVENTS, GROUP_KINDS, GroupEvent, GroupKind, KIND_EVENT, TelegramService } from '../core/telegram.service';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class NewTopicDto {
  @ApiProperty({ example: 'Leave A' }) @trim() @IsString() @Length(1, 128) name: string;
  @ApiPropertyOptional({ enum: GROUP_KINDS, isArray: true, description: 'What the topic gets (moved here from other topics)' })
  @IsOptional() @IsArray() @ArrayMaxSize(GROUP_KINDS.length) @IsIn(GROUP_KINDS, { each: true }) gets?: GroupKind[];
}

export class TopicDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @Length(1, 128) name?: string;
  @ApiPropertyOptional({ enum: GROUP_KINDS, description: 'Send these messages to this topic' }) @IsOptional() @IsIn(GROUP_KINDS) take?: GroupKind;
}

/** Sent inside a topic by a group admin: the topic gets these messages ("topic" only puts it in the list). */
const COMMANDS: Record<string, GroupKind[]> = { topic: [], attendance: ['check_in', 'check_out'], leave_staff: ['leave_staff'], leave_manager: ['leave_manager'] };

/** True when the topic no longer exists in Telegram. */
export const topicGone = (r: any) => /thread not found|TOPIC_(DELETED|ID_INVALID)/i.test(r?.description ?? '');

/**
 * Topics of a connected Telegram group: names, and which messages each one gets. Messages no topic takes go to General
 * (thread 0). Renaming and adding happen in Telegram too, which needs the bot as an admin with "Manage Topics".
 */
@Injectable()
export class TelegramTopicsService {
  constructor(private readonly db: Db, private readonly tg: TelegramService, private readonly audit: AuditService) {}

  /** Topics per group id, General first; General gets what is switched on and no other topic takes. */
  async listFor(groups: { id: string; events: GroupEvent[] }[]): Promise<Map<string, { id: string; name: string | null; general: boolean; gets: GroupKind[] }[]>> {
    const rows = await this.db.query(
      `SELECT id, group_id, thread_id, name, gets FROM telegram_group_topics WHERE group_id = ANY($1::uuid[]) ORDER BY thread_id <> 0, created_at, thread_id`,
      [groups.map((g) => g.id)],
    );
    return new Map(groups.map((g) => {
      const on = GROUP_KINDS.filter((k) => g.events.includes(KIND_EVENT[k]));
      const mine = rows.filter((r) => r.group_id === g.id);
      const taken = new Set(mine.flatMap((r) => r.gets));
      return [g.id, mine.map((r) => {
        const general = Number(r.thread_id) === 0;
        return { id: r.id, name: r.name, general, gets: on.filter((k) => (general ? !taken.has(k) : r.gets.includes(k))) };
      })];
    }));
  }

  async addGeneral(groupId: string) {
    await this.db.query(`INSERT INTO telegram_group_topics (group_id, thread_id, name) VALUES ($1, 0, 'General') ON CONFLICT DO NOTHING`, [groupId]);
  }

  async own(user: AuthUser, groupId: string, topicId: string) {
    const t = await this.db.maybeOne(
      `SELECT t.*, g.chat_id, g.bot, g.company_id FROM telegram_group_topics t JOIN telegram_groups g ON g.id = t.group_id
        WHERE t.id = $1 AND g.id = $2 AND g.company_id = $3`,
      [topicId, groupId, requireCompany(user)],
    );
    if (!t) throw notFound('Topic');
    return { ...t, thread_id: Number(t.thread_id) };
  }

  /** Creates the topic in Telegram, then lists it. */
  async create(user: AuthUser, group: any, dto: NewTopicDto, ip: string) {
    const r = await this.tg.call('createForumTopic', { chat_id: group.chat_id, name: dto.name }, group.bot);
    const thread = Number(r?.result?.message_thread_id);
    if (!r?.ok || !thread) this.fail(r);
    const row = await this.db.one(
      `INSERT INTO telegram_group_topics (group_id, thread_id, name) VALUES ($1, $2, $3)
       ON CONFLICT (group_id, thread_id) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [group.id, thread, dto.name],
    );
    await this.take(group.id, row.id, dto.gets ?? []);
    await this.audit.log({ companyId: group.company_id, userId: user.id, action: 'create_topic', module: 'telegram_groups', recordId: group.id, newValue: { name: dto.name, gets: dto.gets ?? [] }, ip });
  }

  async update(user: AuthUser, groupId: string, topicId: string, dto: TopicDto, ip: string) {
    const t = await this.own(user, groupId, topicId);
    if (dto.name && dto.name !== t.name) await this.rename(t, dto.name);
    if (dto.take) await this.take(groupId, topicId, [dto.take]);
    await this.audit.log({ companyId: t.company_id, userId: user.id, action: 'update_topic', module: 'telegram_groups', recordId: groupId, oldValue: { name: t.name }, newValue: { ...dto }, ip });
  }

  private async rename(t: any, name: string) {
    const r = t.thread_id
      ? await this.tg.call('editForumTopic', { chat_id: t.chat_id, message_thread_id: t.thread_id, name }, t.bot)
      : await this.tg.call('editGeneralForumTopic', { chat_id: t.chat_id, name }, t.bot);
    if (!r?.ok && !/NOT_MODIFIED/i.test(r?.description ?? '')) {
      if (t.thread_id && topicGone(r)) await this.gone(t.id);
      this.fail(r);
    }
    await this.db.query('UPDATE telegram_group_topics SET name = $2 WHERE id = $1', [t.id, name]);
  }

  /** Closes the topic in Telegram (its messages stay) and takes it off the list; its messages go to General. */
  async remove(user: AuthUser, groupId: string, topicId: string, ip: string) {
    const t = await this.own(user, groupId, topicId);
    if (!t.thread_id) throw badRequest('The General topic cannot be removed.', 'GENERAL_TOPIC');
    const r = await this.tg.call('closeForumTopic', { chat_id: t.chat_id, message_thread_id: t.thread_id }, t.bot);
    if (!r?.ok && !topicGone(r) && !/NOT_MODIFIED/i.test(r?.description ?? '')) this.fail(r);
    await this.gone(t.id);
    await this.audit.log({ companyId: t.company_id, userId: user.id, action: 'remove_topic', module: 'telegram_groups', recordId: groupId, oldValue: { name: t.name, gets: t.gets }, ip });
  }

  /** These messages go to this topic and to no other one in the group; they are switched on if they were off. */
  private async take(groupId: string, topicId: string, kinds: GroupKind[]) {
    if (!kinds.length) return;
    await this.db.tx(async (tx) => {
      const g = await tx.one('SELECT events FROM telegram_groups WHERE id = $1 FOR UPDATE', [groupId]);
      await tx.query(
        `UPDATE telegram_group_topics SET gets = ARRAY(SELECT x FROM unnest(gets) x WHERE x <> ALL($2::text[])) || CASE WHEN id = $3 AND thread_id <> 0 THEN $2::text[] ELSE '{}' END
          WHERE group_id = $1`,
        [groupId, [...new Set(kinds)], topicId],
      );
      const events = GROUP_EVENTS.filter((e) => g.events.includes(e) || kinds.some((k) => KIND_EVENT[k] === e));
      await tx.query('UPDATE telegram_groups SET events = $2 WHERE id = $1', [groupId, events]);
    });
  }

  private async gone(topicId: string) {
    await this.db.query('DELETE FROM telegram_group_topics WHERE id = $1 AND thread_id <> 0', [topicId]);
  }

  private fail(r: any): never {
    const d: string = r?.description ?? 'no answer';
    if (/not enough rights|ADMIN_REQUIRED|administrator rights|RIGHT_FORBIDDEN/i.test(d)) {
      throw badRequest('Telegram did not allow it. Make the bot an admin of the group and turn on “Manage Topics”, then try again.', 'TOPIC_RIGHTS');
    }
    if (/not a forum|FORUM_MISSING|CHANNEL_FORUM/i.test(d)) throw badRequest('Topics are off in this group. Turn on Topics in the group settings in Telegram.', 'NOT_A_FORUM');
    if (topicGone(r)) throw badRequest('This topic was deleted in Telegram. Its messages now go to General.', 'TOPIC_GONE');
    throw badRequest(`Telegram said: ${d}`, 'TELEGRAM_FAILED');
  }

  /** Keeps the list in step with Telegram: topics made, renamed or used there (only for connected groups). */
  async observe(bot: BotKind, msg: any) {
    const edited: string | undefined = msg.forum_topic_edited?.name;
    const thread = msg.is_topic_message && Number(msg.message_thread_id) > 1 ? Number(msg.message_thread_id) : 0;
    if (msg.forum_topic_closed || (!thread && !edited)) return;
    const current = edited ?? msg.forum_topic_created?.name ?? null;
    // The message that opened the topic carries the name it had when it was made: used only while no name is known.
    const name = current ?? msg.reply_to_message?.forum_topic_created?.name ?? null;
    await this.db.query(
      `INSERT INTO telegram_group_topics AS t (group_id, thread_id, name)
       SELECT id, $3, $4 FROM telegram_groups WHERE chat_id = $1 AND bot = $2
       ON CONFLICT (group_id, thread_id) DO UPDATE SET name = EXCLUDED.name
         WHERE EXCLUDED.name IS NOT NULL AND ($5 OR t.name IS NULL)`,
      [msg.chat.id, bot, thread, name, current !== null],
    );
  }

  /** "/leave_staff" etc. inside a topic, by an admin of the group (in General: General again). True when it was one of ours. */
  async command(bot: BotKind, msg: any): Promise<boolean> {
    const m = /^\/([a-z_]+)(?:@(\w+))?$/i.exec(typeof msg.text === 'string' ? msg.text.trim() : '');
    const name = m?.[1].toLowerCase() ?? '';
    if (!m || !Object.hasOwn(COMMANDS, name)) return false;
    if (m[2]) {
      const s = await this.db.one('SELECT telegram_bot_username AS staff, telegram_admin_bot_username AS admin FROM platform_settings WHERE id = 1');
      if (s[bot] && s[bot].toLowerCase() !== m[2].toLowerCase()) return true; // meant for another bot in the group
    }
    const thread = msg.is_topic_message && Number(msg.message_thread_id) > 1 ? Number(msg.message_thread_id) : 0;
    const reply = (text: { en: string; km: string }) =>
      this.tg.call('sendMessage', { chat_id: msg.chat.id, ...(thread ? { message_thread_id: thread } : {}), text: `${text.km}\n\n${text.en}` }, bot);
    const groups = await this.db.query('SELECT id, company_id FROM telegram_groups WHERE chat_id = $1 AND bot = $2 AND active', [msg.chat.id, bot]);
    if (!groups.length) {
      if (m[2]) await reply(groupMessages.topicNotConnected); // a bare "/attendance" may be another bot's command
      return true;
    }
    // An admin who posts anonymously writes as the group itself.
    const anonymous = msg.sender_chat && String(msg.sender_chat.id) === String(msg.chat.id);
    if (!anonymous) {
      const who = msg.from?.id ? await this.tg.call('getChatMember', { chat_id: msg.chat.id, user_id: msg.from.id }, bot) : null;
      if (!['creator', 'administrator'].includes(who?.result?.status)) {
        await reply(groupMessages.topicAdminsOnly);
        return true;
      }
    }
    const kinds = COMMANDS[name];
    for (const g of groups) {
      await this.addGeneral(g.id);
      const t = await this.db.maybeOne('SELECT id FROM telegram_group_topics WHERE group_id = $1 AND thread_id = $2', [g.id, thread]);
      if (!t) continue;
      await this.take(g.id, t.id, kinds);
      await this.audit.log({ companyId: g.company_id, userId: null, action: 'assign_topic', module: 'telegram_groups', recordId: g.id, newValue: { command: name, thread, telegramUserId: msg.from?.id ?? null }, ip: 'telegram' });
    }
    await reply(groupMessages.topicSet(kinds));
    return true;
  }
}
