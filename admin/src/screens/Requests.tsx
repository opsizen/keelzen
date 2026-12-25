// Requests from the forms of the site: the list, and beside it (on a phone: over it) the one that is open, with the ways to answer it.
import { useDeferredValue, useRef, useState } from 'react';
import { shownPath } from '../lib/address';
import { saveOver } from '../lib/editing';
import { useSiteFmt } from '../lib/fmt';
import { useLive } from '../lib/live';
import { whatOf, type Lead } from '../lib/request';
import { go, siteHref } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Btn, Empty, ErrorBox, Icon, Loading, PageHead, Support, Tag, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { Drawing, Drop, Face, useBeside } from '../ui/parts';
import './Requests.css';

const STATUSES = ['new', 'contacted', 'booked', 'done'] as const;
const TAG: Record<string, 'waits' | 'info' | 'ok'> = { new: 'waits', contacted: 'info', booked: 'ok' };
const PAGE = 50;
interface Page { leads: Lead[]; total: number }

export default function Requests({ id }: { id?: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const confirm = useConfirm();
  const { newRequests } = useLive();
  const [status, setStatus] = useState('');
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const [size, setSize] = useState(PAGE);
  const read = (input: Record<string, unknown>) => site.call<Page>('leads.list', { ...(q ? { q } : {}), ...input });
  const list = useLoad(() => read({ limit: size, ...(status ? { status } : {}) }), [site.slug, q, status, size, newRequests]);
  const counts = useLoad(async () => Object.fromEntries(await Promise.all(['', ...STATUSES, 'spam'].map(async (x) => [x, (await read({ limit: 1, ...(x ? { status: x } : {}) })).total] as const))), [site.slug, q, newRequests]);
  const mail = useLoad(() => (s.can('notifications.get') ? site.call<{ unheard: unknown[] }>('notifications.get') : Promise.resolve(null)), [site.slug]);
  const shown = list.data?.leads ?? [];
  const [box, beside] = useBeside();
  const open = id ?? (beside ? shown[0]?.id : undefined);
  /** False: the server refused it, and the list shows again what is stored. */
  const set = async (l: Lead, patch: Record<string, unknown>, text = ''): Promise<boolean> => {
    if (list.data) list.set({ ...list.data, leads: shown.map((x) => (x.id === l.id ? { ...x, ...patch } : x)) });
    const ok = await run(() => site.call('leads.update', { id: l.id, ...patch }), text);
    if (!ok) list.reload();
    if (patch.status) counts.reload();
    return !!ok;
  };
  const gone = () => { go(siteHref(site.slug, 'leads')); list.reload(); counts.reload(); };
  const del = async (l: Lead) => { if (await confirm(t('leads.confirmDelete'), { danger: true, ok: t('common.delete') }) && await run(() => site.call('leads.delete', { ids: [l.id] }), t('leads.deleted'))) gone(); };
  const spam = async (l: Lead) => { if (await set(l, { status: 'spam' }, t('req.isSpam'))) gone(); };
  const save = async () => {
    const file = await run(() => site.call<{ csv: string; filename: string }>('leads.export', { ...(q ? { q } : {}), ...(status ? { status } : {}) }), '');
    if (!file) return;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['\ufeff' + file.csv], { type: 'text/csv;charset=utf-8' })), download: file.filename });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const n = (x: string) => counts.data?.[x] ?? 0;
  let day = '';
  if (counts.data && !n('') && !q) {
    return (
      <>
        <PageHead title={t('nav.requests')} />
        <div className="box nothing"><Drawing of="harbour" /><b>{t('home.noRequests')}</b><p>{t('req.none')}</p>{s.can('forms.update') && <a className="btn" href={siteHref(site.slug, 'forms')}>{t('req.toForms')}</a>}</div>
      </>
    );
  }
  return (
    <div ref={box} className={'with-side inbox' + (id ? ' one' : '')}>
      <div className="stack inbox-l">
        <PageHead title={t('nav.requests')} actions={s.can('leads.export') && <Btn small icon="down" onClick={save}>{t('req.export')}</Btn>} />
        {!!mail.data?.unheard.length && <p className="note warn"><Icon name="mail" /><span>{t('req.unheard')} {s.can('notifications.set') ? <a href={siteHref(site.slug, 'forms')}>{t('mail.setUp')}</a> : t('req.unheardAsk')}</span></p>}
        <div className="picks" role="group" aria-label={t('common.status')}>
          {['', ...STATUSES, ...(n('spam') ? ['spam'] : [])].map((x) => <button key={x} type="button" className={status === x ? 'on' : ''} aria-pressed={status === x} onClick={() => { setStatus(x); setSize(PAGE); }}>{t(x ? 'req.s.' + x : 'req.s.all')}{counts.data && <span>{fmt.number(n(x))}</span>}</button>)}
        </div>
        <label className="find-in"><Icon name="search" size={16} /><input type="search" value={typed} placeholder={t('req.find')} aria-label={t('req.find')} onChange={(e) => setTyped(e.target.value)} /></label>
        {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : !shown.length ? <Empty icon="search" title={t('req.noMatch')} /> : (
          <ul className="inbox-r">{shown.map((l) => {
            const w = whatOf(l, fmt); const d = fmt.dayHead(l.createdAt); const head = d !== day; day = d;
            return (
              <li key={l.id}>{head && <p className="sub day-h">{d}</p>}
                <a className={(open === l.id ? 'on' : '') + (l.status === 'new' ? ' new' : '')} href={siteHref(site.slug, 'leads', l.id)} aria-current={open === l.id || undefined}><Face name={w.name} size={40} /><span className="grow"><span className="row between r1"><b>{w.name}</b><time>{fmt.time(l.createdAt)}</time></span><span className="r2 block ellipsis">{w.what || w.text}</span><span className="sub row wrap r3">{w.when && <><Icon name="calendar" size={14} />{w.when}</>}<Tag kind={TAG[l.status]}>{t('req.s.' + l.status)}</Tag></span></span></a></li>
            );
          })}</ul>
        )}
        {list.data && list.data.total > shown.length && <Btn busy={list.loading} onClick={() => setSize((x) => Math.min(500, x + PAGE))}>{t('req.older')}</Btn>}
      </div>
      <div className="stays inbox-d">{open && <One key={open} id={open} known={shown.find((l) => l.id === open)} set={set} del={s.can('leads.delete') ? del : undefined} spam={spam} />}</div>
    </div>
  );
}

function One({ id, known, set, del, spam }: { id: string; known?: Lead; set: (l: Lead, patch: Record<string, unknown>, text?: string) => Promise<boolean>; del?: (l: Lead) => void; spam: (l: Lead) => void }) {
  const t = useT();
  const site = useSite();
  const fmt = useSiteFmt();
  const s = useSession();
  const run = useAction();
  const toast = useToast();
  const load = useLoad(() => site.call<Lead>('leads.get', { id }), [id]);
  if (load.error) return <ErrorBox error={load.error} onRetry={load.reload} />;
  if (!load.data) return <Loading />;
  const l = { ...load.data, status: known?.status ?? load.data.status };
  const w = whatOf(l, fmt);
  const phone = w.phone.replace(/[^+\d]/g, '');
  const used = new Set(['name', 'phone', 'email', 'service', 'message', 'notes', 'date', 'time']);
  const more = (l.rows ?? []).filter((r) => !used.has(r.name) && r.value);
  const can = s.can('leads.update');
  const failed = l.notify?.error ? (l.notify.status === 'failed' ? 'leads.notifyFailed' : l.notify.status === 'sent' ? 'leads.notifyPartly' : 'leads.notifyWaiting') : undefined;
  const resend = async () => {
    const r = await run(() => site.call<{ summary: { sent: number } }>('leads.renotify', { id: l.id, force: l.notify?.status === 'sent' }), '');
    if (r) { toast(t(r.summary.sent ? 'req.resent' : 'leads.notifyFailed'), r.summary.sent ? 'ok' : 'bad'); load.reload(); }
  };
  return (
    <article className="box stack req">
      <a className="back" href={siteHref(site.slug, 'leads')}><Icon name="back" size={17} />{t('nav.requests')}</a>
      <header className="row req-h"><Face name={w.name} size={56} /><div className="grow"><h2>{w.name}</h2><p className="sub">{t('req.asked', { when: fmt.relative(l.createdAt) })}</p></div>
        {can && <Drop className="icon-btn" label={<><Icon name="dots" /><span className="vh">{t('req.more')}</span></>}>{(close) => <>
          {l.status !== 'spam' && <button type="button" className="drop-i" onClick={() => { close(); spam(l); }}><Icon name="x" size={17} />{t('req.toSpam')}</button>}
          {del && <button type="button" className="drop-i bad" onClick={() => { close(); del(l); }}><Icon name="trash" size={17} />{t('common.delete')}</button>}
        </>}</Drop>}
      </header>
      <div className="row wrap">
        {phone && <a className="btn pri" href={`tel:${phone}`}><Icon name="call" size={17} />{w.phone}</a>}
        {w.email && <a className="btn" href={`mailto:${w.email}`}><Icon name="mail" size={17} />{t('req.write')}</a>}
      </div>
      {failed && <div className="note warn"><Icon name="mail" /><div className="grow"><b>{t(failed)}</b><Support text={l.notify!.error!} /></div>{s.can('leads.renotify') && <Btn small onClick={resend}>{t('leads.resend')}</Btn>}</div>}
      {(w.what || w.when) && <div className="grid g3 wish"><div><small>{t('req.wants')}</small><b>{w.what || '–'}</b></div>{w.when && <div><small>{t('req.when')}</small><b>{w.when}</b></div>}</div>}
      {w.text && <blockquote className="said">{w.text}</blockquote>}
      {more.length > 0 && <dl className="meta">{more.map((r) => <div key={r.name}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>}
      <div className="track" role="group" aria-label={t('common.status')}>{STATUSES.map((x, i) => <button key={x} type="button" disabled={!can} className={(x === l.status ? 'on' : '') + (i < STATUSES.indexOf(l.status as never) ? ' past' : '')} aria-pressed={x === l.status} onClick={() => set(l, { status: x })}><span className="mid track-d">{i < STATUSES.indexOf(l.status as never) ? <Icon name="check" size={12} /> : null}</span>{t('req.s.' + x)}</button>)}</div>
      <Notes id={l.id} known={l.notes ?? ''} can={can} />
      <p className="hint">{t('req.from', { page: shownPath(site.info, l.page ?? '/') })}{l.source?.utm_source ? ` · ${l.source.utm_source}` : ''}</p>
    </article>
  );
}

/** What the team notes on a request. Leaving the field saves it, without a question: what a colleague wrote there meanwhile stays, and stands above it. */
function Notes({ id, known, can }: { id: string; known: string; can: boolean }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const [text, setText] = useState(known);
  /** What is stored, and the last saving: the next one waits for it, so that nobody meets his own words as those of a colleague. */
  const stored = useRef(known), last = useRef<Promise<unknown>>(Promise.resolve());
  const save = async (typed: string) => {
    const was = stored.current;
    if (typed === was) return;
    let theirs: string | undefined;
    const under = (mine: string) => (theirs === undefined ? mine : [theirs, (mine.startsWith(was) ? mine.slice(was.length) : mine).trim()].filter(Boolean).join('\n'));
    const r = await run(() => saveOver<Lead, Lead>({
      known: was, changed: 'notes_changed', versionOf: (now) => now.notes, read: () => site.call('leads.get', { id }),
      write: (ifNotes) => site.call('leads.update', { id, notes: under(typed), ifNotes }),
      mayOverwrite: (now) => { theirs = now.notes ?? ''; return true; },
    }), '');
    if (!r) return;
    stored.current = under(typed);
    setText(under); // somebody may have gone on typing
    toast(t(!theirs ? 'common.saved' : stored.current === theirs ? 'refused.changed' : 'req.bothNotes'), theirs ? 'info' : 'ok');
  };
  return <label className="field"><span className="lbl">{t('leads.notes')}</span><textarea className="inp grows" rows={3} maxLength={4000} readOnly={!can} placeholder={t('req.notesPh')} value={text} onChange={(e) => setText(e.target.value)} onBlur={(e) => { const typed = e.target.value; last.current = last.current.then(() => save(typed)); }} /></label>;
}
