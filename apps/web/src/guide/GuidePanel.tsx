import { Fragment, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import './guide.css';
import { api } from '../lib/api';
import { isAdmin, isSuperAdmin, useAuth } from '../lib/auth';
import { lang, t } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Empty, Modal } from '../components/ui';
import { GUIDE, GuideApp, Topic, Txt } from './topics';

const text = (x: Txt) => (lang === 'km' ? x[1] : x[0]);
const LABEL = /\[\[(.+?)\]\]/g;

/** A guide text with its [[button names]] in bold, as they read on the screen. */
function Rich({ x }: { x: Txt }) {
  return <>{text(x).split(LABEL).map((part, i) => (i % 2 ? <b key={i}>{t(part)}</b> : <Fragment key={i}>{part}</Fragment>))}</>;
}

const path = (to: string) => to.split(/[?#]/)[0];
const tabOf = (to: string) => new URLSearchParams(to.split('?')[1] ?? '').get('tab');

/** The topic about the page the user is on. */
function topicFor(topics: Topic[], pathname: string, tab: string | null): Topic | undefined {
  const here = pathname.replace(/\/+$/, '') || '/';
  const pages = topics.filter((x) => !x.to.includes('#') && path(x.to) === here);
  return pages.find((x) => tabOf(x.to) === tab) ?? pages[0] ?? topics.find((x) => x.also?.test(here));
}

export default function GuidePanel({ app, onClose }: { app: GuideApp; onClose: () => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Leave approvers are chosen by name, so the staff app asks the server (as its home page does).
  const [approver, setApprover] = useState(false);
  useEffect(() => {
    if (app === 'staff') api<{ isApprover: boolean }>('/leave/approvals/summary').then((r) => setApprover(r.isApprover)).catch(() => undefined);
  }, [app]);

  // A page that everyone may look at stays in the guide for managers too (it has its own "who" text).
  const may = (x: Topic) => (x.who === 'everyone' ? true : x.who === 'approver' ? approver : x.who === 'super' ? isSuperAdmin(user)
    : isAdmin(user) || (!!x.whoText && !path(x.to).startsWith('/admin/payroll')));
  const groups = GUIDE[app].map((g) => ({ ...g, topics: g.topics.filter(may) })).filter((g) => g.topics.length);
  const topics = groups.flatMap((g) => g.topics);
  const tab = new URLSearchParams(location.search).get('tab');
  // In the phone apps the button is on one screen only, so they start with the list.
  const here = app === 'admin' ? topicFor(topics, location.pathname, tab) : undefined;

  const [chosen, setChosen] = useState<string | null>(null);
  // On a phone the list and the topic take turns.
  const [list, setList] = useState(!here);
  const [search, setSearch] = useState('');
  const topic = topics.find((x) => x.to === chosen) ?? here ?? topics[0];
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.scrollTo({ top: 0 }); }, [topic?.to]);
  // Keep the open topic in sight in the list.
  const listRef = useRef<HTMLElement>(null);
  useEffect(() => { listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }); }, [topic?.to, list]);

  const q = search.trim().toLowerCase();
  const found = groups
    .map((g) => ({ ...g, topics: g.topics.filter((x) => !q || [t(x.title), x.title, ...x.steps.map((s) => text(s).replace(LABEL, (_, l) => t(l)))].some((s) => s.toLowerCase().includes(q))) }))
    .filter((g) => g.topics.length);
  const who = (x: Topic): Txt => x.whoText ?? {
    everyone: (app === 'staff' ? ['Every employee', 'បុគ្គលិកគ្រប់រូប'] : ['Company admin, HR and managers', 'អ្នកគ្រប់គ្រងក្រុមហ៊ុន HR និងអ្នកគ្រប់គ្រង']) as Txt,
    admin: ['Company admin and HR', 'អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR'] as Txt,
    super: ['Company admin', 'អ្នកគ្រប់គ្រងក្រុមហ៊ុន'] as Txt,
    approver: ['Leave approvers', 'អ្នកអនុម័តច្បាប់'] as Txt,
  }[x.who];
  // The open page needs no button; "First set-up" is about many pages.
  const link = topic && !topic.to.endsWith('#start') && topic !== here ? topic.to.split('#')[0] : null;

  return createPortal(
    <Modal title={<span className="row"><Icon name="book" /> {t('Guide')}</span>} onClose={onClose} wide>
      <div className={`guide${list ? ' show-list' : ''}`}>
        <nav className="guide-list" ref={listRef} aria-label={t('Guide')}>
          <input className="input" type="search" value={search} onChange={(e) => { setSearch(e.target.value); setList(true); }} placeholder={t('Search the guide')} aria-label={t('Search the guide')} />
          {found.length === 0 && <p className="faint small" style={{ padding: 8 }}>{t('No topic found.')}</p>}
          {found.map((g) => (
            <div key={g.title}>
              <div className="guide-group">{t(g.title)}</div>
              {g.topics.map((x) => (
                <button key={x.to} type="button" className="guide-item" aria-current={x === topic} onClick={() => { setChosen(x.to); setList(false); }}>{t(x.title)}</button>
              ))}
            </div>
          ))}
        </nav>
        <div className="guide-body" ref={body}>
          <button type="button" className="btn sm ghost guide-back" onClick={() => setList(true)}><Icon name="left" size={16} /> {t('All topics')}</button>
          {!topic ? <Empty icon="book">{t('No topic found.')}</Empty> : (
            <>
              <h2>{t(topic.title)}</h2>
              <p className="muted small">{t('Who can use it:')} <Rich x={who(topic)} /></p>
              <ol className="guide-steps">
                {topic.steps.map((s, i) => <li key={i}><span className="n" aria-hidden="true">{i + 1}</span><span><Rich x={s} /></span></li>)}
              </ol>
              {topic.note && <div className="alert warn"><Icon name="info" /><div><b>{t('Good to know:')}</b> <Rich x={topic.note} /></div></div>}
              {link && <button type="button" className="btn" onClick={() => { onClose(); navigate(link); }}>{t('Open this page')} <Icon name="right" size={16} /></button>}
            </>
          )}
        </div>
      </div>
    </Modal>,
    document.body,
  );
}
