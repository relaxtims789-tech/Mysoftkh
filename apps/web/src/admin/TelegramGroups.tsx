import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { dateTime } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Alert, Badge, Empty, ErrorText, Field, Loading, Modal, Switch, useAction, useConfirm, useLoad, useToast } from '../components/ui';

type GroupEvent = 'check_in' | 'check_out' | 'leave' | 'correction';
type GroupKind = 'check_in' | 'check_out' | 'leave_staff' | 'leave_manager' | 'correction';
interface Topic { id: string; name: string | null; general: boolean; gets: GroupKind[] }
interface Group {
  topics: Topic[];
  id: string; title: string | null; events: GroupEvent[]; lang: 'km' | 'en' | 'both'; branchId: string | null; branchName: string | null;
  active: boolean; statusNote: string | null; createdAt: string;
}
interface State { available: boolean; botUsername: string | null; groups: Group[] }

const EVENTS: { key: GroupEvent; label: string; hint: string }[] = [
  { key: 'check_in', label: t('Check-ins'), hint: t('Who checked in, when, where, late or on time') },
  { key: 'check_out', label: t('Check-outs'), hint: t('Who checked out, early leave and overtime') },
  { key: 'leave', label: t('Leave requests'), hint: t('New requests, with a button to review them') },
  { key: 'correction', label: t('Fix-scan requests'), hint: t('“Forgot to scan” requests from staff') },
];

const KINDS: { key: GroupKind; label: string }[] = [
  { key: 'check_in', label: t('Check-ins') },
  { key: 'check_out', label: t('Check-outs') },
  { key: 'leave_staff', label: t('Leave: staff') },
  { key: 'leave_manager', label: t('Leave: managers') },
  { key: 'correction', label: t('Fix-scan requests') },
];

/**
 * Settings: the company's Telegram groups. The bot posts check-ins, check-outs, leave and fix-scan requests there.
 * "Connect" opens Telegram, where the admin picks the group; the bot joins and the group shows up here by itself.
 */
export function TelegramGroupsCard() {
  const { data, error, loading, reload, setData } = useLoad(() => api<State>('/telegram-groups'), []);
  const branches = useLoad(() => api<{ id: string; name: string; status: string }[]>('/branches'), []);
  const [connect, setConnect] = useState<{ url: string; command: string; botUsername: string; minutes: number; before: number } | null>(null);
  const { busy, error: actionError, run } = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  const timer = useRef<number | undefined>(undefined);

  // While the connect window is open, look for the new group every few seconds.
  useEffect(() => {
    if (!connect) return;
    let tries = 0;
    timer.current = window.setInterval(async () => {
      if (++tries > 60) return window.clearInterval(timer.current);
      const s = await api<State>('/telegram-groups').catch(() => null);
      if (s && s.groups.length > connect.before) {
        setData(s);
        setConnect(null);
        toast(t('Telegram group connected'));
      }
    }, 3000);
    return () => window.clearInterval(timer.current);
  }, [connect]);

  if (loading && !data) return <div className="card card-pad"><Loading /></div>;
  if (!data) return <ErrorText error={error} />;

  async function start() {
    const r = await run(() => api<{ url: string; command: string; botUsername: string; minutes: number }>('/telegram-groups/connect-link', { method: 'POST' }));
    if (!r) return;
    setConnect({ ...r, before: data!.groups.length });
    window.open(r.url, '_blank', 'noopener');
  }

  async function save(g: Group, patch: Partial<Pick<Group, 'events' | 'lang' | 'branchId' | 'active'>>) {
    const r = await run(() => api<State>(`/telegram-groups/${g.id}`, { method: 'PUT', body: patch }), t('Saved'));
    if (r) setData(r);
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2><Icon name="send" size={18} /> {t('Telegram groups')}</h2>
        {data.available && <button className="btn primary" disabled={busy} onClick={start}><Icon name="plus" size={16} /> {t('Connect a Telegram group')}</button>}
      </div>
      <div className="card-body stack">
        <p className="muted small" style={{ margin: 0 }}>
          {t("The bot posts to your company's Telegram group when staff check in or out, and when they ask for leave or to fix a scan.")}
          {' '}{t('Connect as many groups as you like, e.g. one for HR and one per branch, and choose what each group gets.')}
        </p>
        {!data.available && <Alert tone="info">{t('Telegram is not set up on this server yet. Please ask MySoft to set up the bot.')}</Alert>}
        <ErrorText error={actionError} />
        {data.groups.length === 0 && data.available && <Empty icon="send">{t('No group connected yet. Press “Connect a Telegram group”.')}</Empty>}
        {data.groups.map((g) => (
          <div key={g.id} className="card card-pad stack" style={{ boxShadow: 'none', gap: 12 }}>
            <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
              <div>
                <b>{g.title ?? t('Telegram group')}</b>{' '}
                {g.active ? <Badge tone="good">{t('Active')}</Badge> : <Badge tone="bad">{t('Stopped')}</Badge>}
                <div className="faint small">{g.branchName ? t('Connected {date} · {branch} only', { date: dateTime(g.createdAt), branch: g.branchName }) : t('Connected {date} · all branches', { date: dateTime(g.createdAt) })}</div>
                {!g.active && g.statusNote && <div className="small" style={{ color: 'var(--bad)' }}>{g.statusNote}</div>}
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                <button className="btn sm" disabled={busy || !g.active} onClick={() => run(() => api(`/telegram-groups/${g.id}/test`, { method: 'POST' }), t('Test message sent'))}>{t('Send a test')}</button>
                <button className="btn sm" disabled={busy} onClick={() => save(g, { active: !g.active })}>{g.active ? t('Pause') : t('Resume')}</button>
                <button className="btn sm danger" disabled={busy} onClick={async () => {
                  if ((await confirm({ title: t('Remove {name}?', { name: g.title ?? t('this group') }), message: t('The bot leaves the group and stops posting there.'), confirm: t('Remove'), danger: true })) === false) return;
                  const r = await run(() => api<State>(`/telegram-groups/${g.id}`, { method: 'DELETE' }), t('Group removed'));
                  if (r) setData(r);
                }}>{t('Remove')}</button>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
              {EVENTS.map((ev) => {
                const on = g.events.includes(ev.key);
                return (
                  <Switch key={ev.key} checked={on} disabled={busy} label={ev.label} hint={ev.hint}
                    onChange={() => save(g, { events: on ? g.events.filter((x) => x !== ev.key) : [...g.events, ev.key] })} />
                );
              })}
            </div>
            <div className="row wrap" style={{ gap: 14 }}>
              <label className="small muted">{t('Language')}{' '}
                <select className="select" value={g.lang} disabled={busy} onChange={(e) => save(g, { lang: e.target.value as Group['lang'] })} style={{ width: 'auto', marginLeft: 6 }}>
                  <option value="km">ខ្មែរ (Khmer)</option>
                  <option value="en">English</option>
                  <option value="both">{t('Khmer + English')}</option>
                </select>
              </label>
              <label className="small muted">{t('Branch')}{' '}
                <select className="select" value={g.branchId ?? ''} disabled={busy} onChange={(e) => save(g, { branchId: e.target.value || null })} style={{ width: 'auto', marginLeft: 6 }}>
                  <option value="">{t('All branches')}</option>
                  {(branches.data ?? []).filter((b) => b.status === 'active' || b.id === g.branchId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
            </div>
            <TopicsPart group={g} botUsername={data.botUsername} onChanged={setData} />
          </div>
        ))}
      </div>

      {connect && (
        <Modal title={t('Connect a Telegram group')} onClose={() => { setConnect(null); reload(); }} footer={<button className="btn" onClick={() => { setConnect(null); reload(); }}>{t('Close')}</button>}>
          <div className="stack">
            <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7 }}>
              <li>{t('Telegram opens. Choose your group and confirm')} <b>Add @{connect.botUsername}</b>{t('.')} {t('You must be an admin of the group.')}</li>
              <li>{t('The bot posts “✅ This group is now connected…” in the group, and the group appears here.')}</li>
              <li>{t('Nothing happened? Send this message in the group:')}
                <div className="row" style={{ gap: 8, marginTop: 6 }}>
                  <code className="code-box" style={{ flex: 1, margin: 0 }}>{connect.command}</code>
                  <button className="btn sm" onClick={() => { navigator.clipboard?.writeText(connect.command); toast(t('Copied')); }}>{t('Copy')}</button>
                </div>
              </li>
            </ol>
            <div className="row" style={{ gap: 10 }}>
              <a className="btn primary" href={connect.url} target="_blank" rel="noreferrer"><Icon name="send" size={16} /> {t('Open Telegram again')}</a>
              <span className="faint small">{t('Waiting for the group… This code works for {n} minutes.', { n: connect.minutes })}</span>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Groups with Topics: names and what each topic gets. Names and new topics are changed in Telegram too. */
function TopicsPart({ group, botUsername, onChanged }: { group: Group; botUsername: string | null; onChanged: (s: State) => void }) {
  const [open, setOpen] = useState(group.topics.length > 1);
  const [adding, setAdding] = useState(false);
  const toast = useToast();

  // Topics made, renamed or assigned in Telegram show up here soon after.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      const s = await api<State>('/telegram-groups').catch(() => null);
      const now = s?.groups.find((x) => x.id === group.id);
      if (s && now && JSON.stringify([now.topics, now.events]) !== JSON.stringify([group.topics, group.events])) onChanged(s);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [open, group]);

  if (!open) return <div><button className="btn sm" onClick={() => setOpen(true)}>{t('Topics in this group')}</button></div>;
  const command = `/topic${botUsername ? `@${botUsername}` : ''}`;
  return (
    <div className="stack" style={{ gap: 14, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
        <b>{t('Topics in this group')}</b>
        <button className="btn sm primary" disabled={!group.active} onClick={() => setAdding(true)}><Icon name="plus" size={16} /> {t('Add topic')}</button>
      </div>
      <span className="muted small">{t('Click a message to send it to that topic. To rename or add topics, the bot must be an admin of the group with “Manage Topics” on.')}</span>
      {group.topics.map((x) => <TopicRow key={x.id} group={group} topic={x} onChanged={onChanged} />)}
      <div className="row wrap muted small" style={{ gap: 8 }}>
        <span>{t('A topic made in Telegram is missing here? Send this inside it (admins only):')}</span>
        <code className="code-box" style={{ margin: 0, overflowWrap: 'anywhere' }}>{command}</code>
        <button className="btn sm" onClick={() => { navigator.clipboard?.writeText(command); toast(t('Copied')); }}>{t('Copy')}</button>
      </div>
      {adding && <AddTopic group={group} onClose={() => setAdding(false)} onAdded={(s) => { setAdding(false); onChanged(s); }} />}
    </div>
  );
}

function TopicRow({ group, topic, onChanged }: { group: Group; topic: Topic; onChanged: (s: State) => void }) {
  const [name, setName] = useState(topic.name ?? '');
  const { busy, error, run } = useAction();
  const confirm = useConfirm();
  useEffect(() => setName(topic.name ?? ''), [topic.name]);
  const url = `/telegram-groups/${group.id}/topics/${topic.id}`;
  const label = topic.name ?? t('Topic');

  async function put(body: object) {
    const s = await run(() => api<State>(url, { method: 'PUT', body }), t('Saved'));
    if (s) onChanged(s);
  }

  return (
    <div className="stack" style={{ gap: 8, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <form className="row wrap" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (name.trim() && name.trim() !== topic.name) put({ name: name.trim() }); }}>
        <input className="input" style={{ flex: '1 1 200px' }} aria-label={t('Topic name')} placeholder={t('Topic name')} maxLength={128} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn sm" disabled={busy || !group.active || !name.trim() || name.trim() === topic.name}>{t('Save name')}</button>
        <button type="button" className="btn sm" disabled={busy || !group.active} onClick={() => run(() => api(`/telegram-groups/${group.id}/test`, { body: { topicId: topic.id } }), t('Test message sent'))}>{t('Send a test')}</button>
        {!topic.general && <button type="button" className="btn sm danger" disabled={busy} onClick={async () => {
          if ((await confirm({ title: t('Remove {name}?', { name: label }), message: t('The topic is closed in Telegram and its old messages stay. New messages go to General.'), confirm: t('Remove'), danger: true })) === false) return;
          const s = await run(() => api<State>(url, { method: 'DELETE' }), t('Topic removed'));
          if (s) onChanged(s);
        }}>{t('Remove')}</button>}
      </form>
      <div className="chips">
        {KINDS.map((k) => {
          const on = topic.gets.includes(k.key);
          // Clicking again in its own topic sends it back to General; to stop it, use the switch above.
          const back = group.topics.find((x) => x.general);
          return (
            <button type="button" key={k.key} aria-pressed={on} className={`chip${on ? ' on' : ''}`} disabled={busy}
              title={on && topic.general ? t('To stop these messages, use the switches above.') : undefined}
              onClick={async () => {
                if (!on) return put({ take: k.key });
                if (topic.general || !back) return;
                const s = await run(() => api<State>(`/telegram-groups/${group.id}/topics/${back.id}`, { method: 'PUT', body: { take: k.key } }), t('Saved'));
                if (s) onChanged(s);
              }}>{k.label}</button>
          );
        })}
      </div>
      <ErrorText error={error} />
    </div>
  );
}

function AddTopic({ group, onClose, onAdded }: { group: Group; onClose: () => void; onAdded: (s: State) => void }) {
  const [name, setName] = useState('');
  const [gets, setGets] = useState<GroupKind[]>([]);
  const [missing, setMissing] = useState(false);
  const { busy, error, run } = useAction();

  async function save() {
    if (!name.trim()) return setMissing(true);
    const s = await run(() => api<State>(`/telegram-groups/${group.id}/topics`, { body: { name: name.trim(), gets } }), t('Topic created in Telegram'));
    if (s) onAdded(s);
  }

  return (
    <Modal title={t('Add topic')} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn primary" disabled={busy} onClick={save}>{busy ? t('Saving…') : t('Create in Telegram')}</button>
      </>
    }>
      <div className="stack">
        <Field label={t('Topic name')} htmlFor="topic-name">
          <input id="topic-name" className="input" maxLength={128} autoFocus value={name} onChange={(e) => { setName(e.target.value); setMissing(false); }} />
        </Field>
        {missing && <Alert tone="bad">{t('Enter a name.')}</Alert>}
        <div className="field">
          <span className="label">{t('What it gets')}</span>
          <div className="chips">
            {KINDS.map((k) => (
              <button type="button" key={k.key} aria-pressed={gets.includes(k.key)} className={`chip${gets.includes(k.key) ? ' on' : ''}`}
                onClick={() => setGets(gets.includes(k.key) ? gets.filter((x) => x !== k.key) : [...gets, k.key])}>{k.label}</button>
            ))}
          </div>
          <span className="faint small">{t('Each kind of message goes to one topic. Choosing it here moves it.')}</span>
        </div>
        <ErrorText error={error} />
      </div>
    </Modal>
  );
}
