// The history of the site: every version that went live, with who put it there and what it changed, and the way back to it; and every single change,
// by person, to take one back. What is not live yet stands in the panel of the bar (shell/Changes.tsx).
import { useEffect, useMemo, useRef, useState } from 'react';
import { liveUrl } from '../lib/address';
import { nameIn } from '../lib/details';
import { useSiteFmt } from '../lib/fmt';
import { langName } from '../lib/langs';
import { useLive } from '../lib/live';
import { placesOf, sayTold, stories, tell, type PendingRecord, type Revision } from '../lib/log';
import { go, replaceRoute, siteHref, useRoute } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { baseOf, piecesOf, stepsOf, timeline, type Back, type Piece, type Span, type Version } from '../lib/versions';
import { directory, isProgram, sameWho, type Who } from '../lib/who';
import { useI18n, useT } from '../i18n';
import { Notes, useNotes } from '../ui/Issues';
import { Btn, Empty, ErrorBox, FieldGroup, Icon, Loading, Modal, PageHead, Tag, useAction, useLoad, useRemarks, useToast } from '../ui/kit';
import { Drawing, Drop, Face, SitePicture, useBeside, useSaid, useWho } from '../ui/parts';
import { Pieces, Story } from '../ui/Pieces';
import { UndoDialog } from '../ui/UndoDialog';
import type { JournalEntry, PageSummary } from './shared';
import './History.css';

interface RestoredRecord extends PendingRecord { slug?: { was: string; now: string }; path?: { was: string; now: string | null }; parent?: { was: string; title?: string } }
interface Restored { restoredFrom: number; kept: RestoredRecord[]; removed: RestoredRecord[]; locales?: string[]; scriptsKept?: string[]; warnings?: string[] }
/** `next`: there are versions before the last one in the list. */
interface Loaded { versions: Version[]; next: boolean; backs: (Omit<Back, 'who'> & { actor: string })[]; pages: PageSummary[]; journal: JournalEntry[] }

const PAGE = 200;
const STEP = 40;

/**
 * The versions, and the revisions as far as they are read: the latest come with the state of the site, older ones when somebody looks at them.
 * `asked`: the version in the address, up to which the list is read.
 */
function useHistory(asked?: number) {
  const s = useSession();
  const site = useSite();
  const live = useLive();
  const { look } = live;
  useEffect(() => look(), [look]);
  const [older, setOlder] = useState<Revision[]>([]);
  const [end, setEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState(1);
  const [far] = useState(asked);
  const readVersions = async () => {
    const versions: Version[] = [];
    for (let n = 0, before: number | null | undefined; ; n++) {
      const r = await site.call<{ snapshots: Version[]; next?: number | null }>('history.list', { limit: PAGE, ...(before ? { before } : {}) });
      versions.push(...r.snapshots);
      before = r.next;
      if (!before || (n + 1 >= answers && !(far && far < before))) return { versions, next: !!before };
    }
  };
  const load = useLoad(async (): Promise<Loaded> => {
    const log = (command: string) => (s.can('journal.list') ? site.call<{ entries: JournalEntry[] }>('journal.list', { command, limit: 500 }).then((r) => r.entries, () => []) : Promise.resolve([]));
    const [hist, pages, publishes, rollbacks] = await Promise.all([
      readVersions(),
      site.call<{ pages: PageSummary[] }>('pages.list').then((r) => r.pages, () => []),
      log('publish'), log('rollback'),
    ]);
    return { ...hist, pages, journal: [...publishes, ...rollbacks], backs: rollbacks.filter((e) => e.ok).map((e) => ({ at: e.at, id: Number((e.args as { snapshot?: number } | null)?.snapshot), actor: e.actor })) };
  }, [site.slug, live.live?.id, live.snapshots[0]?.id, answers]);
  const data = useMemo(() => {
    if (!load.data) return undefined;
    const have = new Set(live.revisions.map((r) => r.id));
    const revisions = [...live.revisions, ...older.filter((r) => !have.has(r.id))].sort((a, b) => b.id - a.id);
    const known = directory(load.data.journal, revisions);
    // A version has only the name of its maker, for an app with that of the person behind it: "ChatGPT (Ann Miller)".
    const who = (actor: string, by?: Revision['by']): Who => { const w = known(actor, by); return w.bot ? { ...w, name: w.name.replace(/\s+\([^()]*\)$/, '') } : w; };
    return {
      versions: load.data.versions.map((v) => ({ ...v, who: who(v.actor) })), next: load.data.next,
      line: timeline(load.data.versions.map((v) => ({ ...v, who: who(v.actor) })), load.data.backs.map((b) => ({ ...b, who: who(b.actor) }))),
      revisions: revisions.map((r) => ({ ...r, who: r.who ?? who(r.actor, r.by) })),
      places: placesOf(revisions, load.data.pages),
    };
  }, [load.data, live.revisions, older]);
  const complete = end || live.revisions.length < PAGE;
  const oldest = data?.revisions.at(-1);
  const more = async () => {
    if (busy || complete || !oldest) return;
    setBusy(true);
    try {
      const r = await site.call<{ revisions: Revision[]; next?: number | null }>('revisions.list', { limit: PAGE, withBodies: true, before: oldest.id });
      setOlder((x) => [...x, ...r.revisions]);
      if (!r.next) setEnd(true);
    } catch { setEnd(true); } finally { setBusy(false); }
  };
  return { ...load, data, complete, more, busy, oldest: oldest?.at, olderVersions: () => setAnswers((x) => x + 1) };
}
type Read = ReturnType<typeof useHistory>;
type All = NonNullable<Read['data']>;

export default function History() {
  const t = useT();
  const site = useSite();
  const live = useLive();
  const { parts: [, , , arg], query } = useRoute();
  const h = useHistory(Number(arg) || undefined);
  const [undoing, setUndoing] = useState<Piece | null>(null);
  const saves = arg === 'changes';
  const seg = (on: boolean, to: string, text: string) => <button type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => go(to)}>{text}</button>;
  return (
    <>
      <div className="list-h"><PageHead title={t('nav.history')} sub={t(saves ? 'hist.subChanges' : 'hist.sub')} actions={(
        <div className="seg" role="group" aria-label={t('nav.history')}>{seg(!saves, siteHref(site.slug, 'history'), t('hist.versions'))}{seg(saves, siteHref(site.slug, 'history', 'changes'), t('hist.changes'))}</div>
      )} /></div>
      {live.errors.length > 0 && <Stops />}
      {!saves && live.live && <OldCopy live={live.live.id} />}
      {h.error ? <ErrorBox error={h.error} onRetry={h.reload} /> : !h.data ? <Loading /> : saves ? <Saves all={h.data} h={h} person={query.get('who') ?? ''} undo={setUndoing} /> : !h.data.versions.length ? (
        <div className="box nothing"><Drawing of="ship" /><b>{t('state.never')}</b><p>{t('hist.none')}</p></div>
      ) : <Versions all={h.data} h={h} asked={Number(arg) || undefined} undo={setUndoing} />}
      {undoing && h.data && <UndoDialog piece={undoing} revisions={h.data.revisions} places={h.data.places} onClose={() => setUndoing(null)} onDone={() => setUndoing(null)} />}
    </>
  );
}

/** What stops a publish, with the way out of it. */
function Stops() {
  const t = useT();
  const { errors, reload } = useLive();
  const [busy, setBusy] = useState(false);
  const again = async () => { setBusy(true); await reload(true); setBusy(false); };
  const notes = useNotes(errors);
  return <div className="note bad" role="alert"><Icon name="warn" /><div className="grow"><b>{t('panel.stops', { n: notes.length })}</b><Notes of={notes} /></div><Btn small busy={busy} onClick={again}>{t('hist.check')}</Btn></div>;
}

/** Whoever serves the website from Cloudflare updates the copy there after a publish. */
function OldCopy({ live }: { live: number }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const can = s.can('deploy.cloudflare.get') && s.can('deploy.cloudflare.publish');
  const load = useLoad(() => (can ? site.call<{ lastSnapshot?: number }>('deploy.cloudflare.get').then((x) => x.lastSnapshot, () => undefined) : Promise.resolve(undefined)), [site.slug, can]);
  if (load.data === undefined || load.data === live) return null;
  return <div className="note warn"><Icon name="warn" /><span>{t('cf.old')}</span><a className="btn sm" href={siteHref(site.slug, 'settings', 'cloudflare')}>{t('cf.toCopy')}</a></div>;
}

function useTold() {
  const t = useT();
  return (pieces: Piece[] = []) => tell(pieces).map((x) => sayTold(t, x));
}

function Versions({ all, h, asked, undo }: { all: All; h: Read; asked?: number; undo: (p: Piece) => void }) {
  const t = useT();
  const site = useSite();
  const fmt = useSiteFmt();
  const who = useWho();
  const told = useTold();
  const [size, setSize] = useState(STEP);
  const { changes, live, openPanel } = useLive();
  const [box, beside] = useBeside();
  /** What a version changed against the one that visitors saw before it; undefined: not read that far yet, or not kept. */
  const piecesFor = useMemo(() => {
    const known = new Map<number, Piece[] | undefined>();
    return (v: Version) => {
      if (!known.has(v.id)) {
        const was = baseOf(v, all.line, all.versions), from = was?.createdAt ?? '';
        const read = (was || !all.next) && (h.complete || (!!from && !!h.oldest && h.oldest <= from));
        known.set(v.id, read ? piecesOf(all.revisions.filter((x) => x.at > from && x.at <= v.createdAt), site.types ?? [], all.places) : undefined);
      }
      return known.get(v.id);
    };
  }, [all, h.complete, h.oldest, site.types]);
  const titleOf = (v: Version) => v.message || told(piecesFor(v))[0] || t('hist.noNote');
  const shown = all.versions.slice(0, Math.max(size, all.versions.findIndex((v) => v.id === asked) + 1));
  const open = all.versions.find((v) => v.id === (asked ?? (beside ? all.versions[0]!.id : undefined)));
  let day = '';
  return (
    <div ref={box} className={'with-side inbox' + (asked ? ' one' : '')}>
      <div className="stack inbox-l">
        {changes.length > 0 && live && <button type="button" className="hist-w row" onClick={() => openPanel(true)}><Icon name="clock" size={20} /><span className="grow">{t('state.changes', { n: changes.length })}<small>{t('hist.look')}</small></span><Icon name="chev" size={17} /></button>}
        <ol className="inbox-r">{shown.map((v) => {
          const d = fmt.dayHead(v.createdAt), head = d !== day; day = d;
          const lines = told(piecesFor(v));
          const rest = v.message ? lines : lines.slice(1);
          return (
            <li key={v.id}>{head && <p className="sub day-h">{d}</p>}
              <a className={open?.id === v.id ? 'on' : ''} aria-current={open?.id === v.id || undefined} href={siteHref(site.slug, 'history', v.id)}>
                <Face who={v.who} size={36} />
                <span className="grow">
                  <span className="row between low hl-t"><b>{titleOf(v)}</b><time>{fmt.time(v.createdAt)}</time></span>
                  {rest.length > 0 && <span className="clamp">{rest.slice(0, 2).join(' · ')}</span>}
                  <span className="sub row wrap">{who(v.who)}{v.published && <Tag kind="ok">{t('hist.now')}</Tag>}</span>
                </span>
              </a></li>
          );
        })}</ol>
        {(all.next || shown.length < all.versions.length) && <Btn busy={h.loading} onClick={() => { if (all.next && shown.length + STEP > all.versions.length) h.olderVersions(); setSize(shown.length + STEP); }}>{t('hist.older')}</Btn>}
      </div>
      <div className="inbox-d stays">{open && <One key={open.id} v={open} title={titleOf(open)} all={all} pieces={piecesFor(open)} h={h} undo={undo} />}</div>
    </div>
  );
}

function One({ v, title, all, pieces, h, undo }: { v: Version; title: string; all: All; pieces?: Piece[]; h: Read; undo: (p: Piece) => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const said = useSaid();
  const run = useAction();
  const toast = useToast();
  const remarks = useRemarks();
  const [asking, setAsking] = useState<'back' | 'draft'>();
  const [restored, setRestored] = useState<Restored>();
  // Changes from further back are read when somebody opens a version of that time.
  const wait = !pieces && !h.complete;
  const more = useRef(h.more);
  more.current = h.more;
  useEffect(() => { if (wait && !h.busy) void more.current(); }, [wait, h.busy]);
  /** `said`: another message says it already. */
  const toDraft = async (said = false) => {
    const r = await run(() => site.call<Restored>('history.restore', { snapshot: v.id }), said ? '' : t('hist.draftIsBack'));
    if (!r) return;
    remarks(r);
    if (r.kept.length || r.removed.length || r.scriptsKept || r.locales) setRestored(r);
  };
  const goBack = async (draftToo: boolean) => {
    const r = await run(() => site.call<{ scriptsKept?: string[] }>('rollback', { snapshot: v.id }), t(v.id === all.versions[0]?.id ? 'hist.newestBack' : 'hist.isBack'));
    if (!r) return;
    if (r.scriptsKept) toast(t('hist.scriptsKept', { names: r.scriptsKept }), 'info');
    if (draftToo) await toDraft(true);
    h.reload();
  };
  const told = pieces && stories(pieces);
  return (
    <article className="box stack hist-d">
      <a className="back" href={siteHref(site.slug, 'history')}><Icon name="back" size={17} />{t('nav.history')}</a>
      <header className="row"><Face who={v.who} size={48} /><div className="grow"><h2>{title}</h2><p className="sub">{said('hist.by', v.who, { when: fmt.date(v.createdAt) })}</p></div>
        {s.can('history.restore') && <Drop className="icon-btn" label={<><Icon name="dots" /><span className="vh">{t('hist.more')}</span></>}>{(close) => <button type="button" className="drop-i" onClick={() => { close(); setAsking('draft'); }}><Icon name="edit" size={17} /><span>{t('hist.toDraft')}<small>{t('hist.toDraftHint')}</small></span></button>}</Drop>}
      </header>
      {v.published && <div className="look"><SitePicture as="live" ratio={2.6} version={v.id} /></div>}
      <div className="row wrap between">
        <Seen spans={all.line.filter((x) => x.id === v.id)} />
        {v.published ? <a className="btn" href={liveUrl(site.info)} target="_blank" rel="noopener"><Icon name="ext" size={17} />{t('shell.view')}</a>
          : s.can('rollback') && <Btn kind="pri" icon="history" onClick={() => setAsking('back')}>{t('hist.goBack')}</Btn>}
      </div>
      <h3>{t('hist.what')}</h3>
      {!told ? (h.complete ? <p className="sub">{t('hist.notKept')}</p> : <Loading />) : !told.length ? <p className="sub">{t(baseOf(v, all.line, all.versions) ? 'hist.same' : 'hist.notKept')}</p> : told.map((story, i) => (
        <Story key={i} who={story.who} at={story.at && fmt.date(story.at)}><Pieces of={story.changes as Piece[]} undo={undo} /></Story>
      ))}
      {asking && <GoBack v={v} only={asking === 'draft'} onClose={() => setAsking(undefined)} onGo={async (draftToo) => { await (asking === 'draft' ? toDraft() : goBack(draftToo)); setAsking(undefined); }} />}
      {restored && <After r={restored} onClose={() => setRestored(undefined)} />}
    </article>
  );
}

/** When visitors saw this version. */
function Seen({ spans }: { spans: Span[] }) {
  const t = useT();
  const fmt = useSiteFmt();
  const said = useSaid();
  return <ul className="sub hist-t">{spans.map((x) => {
    const when = { from: fmt.date(x.from), to: x.to ? fmt.date(x.to) : '' };
    return <li key={x.from}>{x.back ? said(x.to ? 'hist.again' : 'hist.againSince', x.who, when) : t(x.to ? 'hist.seen' : 'hist.seenSince', when)}</li>;
  })}</ul>;
}

/** The question before an older version comes back, with what happens to everything that was changed after it. */
function GoBack({ v, only, onClose, onGo }: { v: Version; only: boolean; onClose: () => void; onGo: (draftToo: boolean) => Promise<void> }) {
  const t = useT();
  const s = useSession();
  const fmt = useSiteFmt();
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const start = async () => { setBusy(true); await onGo(draft); };
  const choice = (on: boolean, title: string, hint: string) => <label className="choice"><input type="radio" name="after" checked={draft === on} onChange={() => setDraft(on)} /><span><b>{title}</b><span className="sub">{hint}</span></span></label>;
  return (
    <Modal title={t(only ? 'hist.askDraft' : 'hist.ask')} onClose={onClose} footer={<><Btn onClick={onClose}>{t('common.cancel')}</Btn><Btn kind={only ? 'bad' : 'live'} busy={busy} onClick={start}>{t(only ? 'hist.toDraft' : 'hist.goBack')}</Btn></>}>
      <p>{t(only ? 'hist.askDraftText' : 'hist.askText', { when: fmt.date(v.createdAt) })}</p>
      {only ? null : s.can('history.restore') ? <FieldGroup label={t('hist.after')}>{choice(false, t('hist.keepNewer'), t('hist.keepNewerHint'))}{choice(true, t('hist.dropNewer'), t('hist.dropNewerHint'))}</FieldGroup> : <p className="sub">{t('hist.keepNewerHint')}</p>}
    </Modal>
  );
}

/** What did not come back the way it was. */
function After({ r, onClose }: { r: Restored; onClose: () => void }) {
  const { t, lang } = useI18n();
  const moved = ({ path, slug }: RestoredRecord) => {
    const at = path ?? slug;
    return at && <span className="block warn-t">{at.now === null ? t('blog.addressNone') : t('hist.newSlug', { was: at.was || '/', now: at.now })}</span>;
  };
  const nameOf = (x: PendingRecord) => { const kind = t('kind.' + x.kind), title = x.title ?? nameIn(x.kind, x.id, null); return title ? t('common.pair', { label: kind, value: title }) : kind; };
  return (
    <Modal title={t('hist.draftIsBack')} onClose={onClose} footer={<Btn kind="pri" onClick={onClose}>{t('common.ok')}</Btn>}>
      <div className="stack">
        {r.locales && <p className="note warn">{t('hist.keptLocales', { locales: r.locales.map((l) => langName(l, lang)) })}</p>}
        {r.scriptsKept && <p className="note warn">{t('hist.scriptsKept', { names: r.scriptsKept })}</p>}
        {(['kept', 'removed'] as const).map((what) => r[what].length > 0 && (
          <section key={what}><h3 className="lbl">{t('hist.' + what)}</h3>
            <ul className="rows flush">{r[what].map((x) => <li key={`${x.kind}:${x.id}:${x.locale ?? ''}`}><span className="grow">{nameOf(x)}{moved(x)}{x.parent && <span className="block warn-t">{t('hist.newParent', { was: x.parent.title ?? x.parent.was })}</span>}</span></li>)}</ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}

const keyOf = (w: Who) => w.id ?? w.name;
/** Every change, the latest first: who, what, old and new value. One command is one line. */
function Saves({ all, h, person, undo }: { all: All; h: Read; person: string; undo: (p: Piece) => void }) {
  const t = useT();
  const site = useSite();
  const fmt = useSiteFmt();
  const who = useWho();
  const told = useTold();
  const { live, changes } = useLive();
  /** The changes that wait for a publish. One that was taken back, or replaced by what visitors see, does not. */
  const waits = useMemo(() => new Set(live && changes.flatMap((c) => c.made)), [live, changes]);
  const [size, setSize] = useState(STEP);
  const people = useMemo(() => all.revisions.reduce<Who[]>((out, r) => (out.some((x) => sameWho(x, r.who)) ? out : [...out, r.who]), []).sort((a, b) => Number(isProgram(a)) - Number(isProgram(b))), [all]);
  const steps = useMemo(() => stepsOf(all.revisions).filter((x) => !person || keyOf(x[0]!.who!) === person), [all, person]);
  const rows = useMemo(() => steps.slice(0, size).map((revs) => ({ r: revs[0]!, waits: revs.some((r) => waits.has(r.id)), pieces: piecesOf(revs, site.types ?? [], all.places, false) })).filter((x) => x.pieces.length), [steps, size, waits, site.types, all.places]);
  const choose = (w?: Who) => { setSize(STEP); replaceRoute(siteHref(site.slug, 'history', 'changes') + (w ? `?who=${encodeURIComponent(keyOf(w))}` : '')); };
  const days = rows.reduce<{ day: string; rows: typeof rows }[]>((out, x) => { const day = fmt.dayHead(x.r.at); if (out.at(-1)?.day === day) out.at(-1)!.rows.push(x); else out.push({ day, rows: [x] }); return out; }, []);
  return (
    <div className="stack hist-c">
      <div className="picks" role="group" aria-label={t('hist.who')}>
        {[undefined, ...people].map((w) => { const on = (w ? keyOf(w) : '') === person; return <button key={w ? keyOf(w) : ''} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => choose(w)}>{w ? who(w) : t('hist.everybody')}</button>; })}
      </div>
      {!rows.length && (h.busy ? <Loading /> : <div className="box"><Empty icon="history" title={t('hist.noChanges')} /></div>)}
      {days.map(({ day, rows: list }) => (
        <section key={day}><h2 className="sub day-h">{day}</h2>
          <ul className="box rows">{list.map(({ r, waits: waiting, pieces }) => (
            <li key={r.id}><Face who={r.who} size={34} />
              <div className="grow"><p className="row between hl-t"><b>{who(r.who)}</b><span className="row">{waiting && <span className="not-live">{t('state.notLive')}</span>}<time>{fmt.time(r.at)}</time></span></p>
                {pieces.length > 4 ? <details><summary>{told(pieces).join(' · ')}</summary><Pieces of={pieces} undo={undo} /></details> : <Pieces of={pieces} undo={undo} />}</div>
            </li>
          ))}</ul>
        </section>
      ))}
      {(steps.length > size || !h.complete) && <Btn busy={h.busy} onClick={() => { setSize((x) => x + STEP); if (steps.length <= size + STEP) void h.more(); }}>{t('hist.older')}</Btn>}
    </div>
  );
}
