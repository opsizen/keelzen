// A page: how it looks, and beside it what can be changed. A click on a section opens its texts, pictures and links; without one there is the
// list of the sections, or the details of the page. What is typed in several sections and in the details is saved with one button.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../lib/api';
import { saveOver, useSaveKey, useTyped, useUnsaved } from '../lib/editing';
import { useSiteFmt } from '../lib/fmt';
import type { Issue } from '../lib/issues';
import { langName } from '../lib/langs';
import { useLiveMaybe, useViewed } from '../lib/live';
import { isAbout } from '../lib/log';
import { partName } from '../lib/own';
import { go, siteHref } from '../lib/router';
import { copyOf, isHidden, layout, nameOf, sourcesOf, type Stored } from '../lib/sections';
import { editsFit, textPatch } from '../lib/sectionText';
import { useSession, useSite } from '../lib/session';
import { useI18n, useT } from '../i18n';
import { Btn, Empty, ErrorBox, Icon, Loading, Modal, PageHead, Saver, Tag, fieldErrors, useAction, useConfirm, useLoad, useRefusal, useToast } from '../ui/kit';
import { useTargets } from '../ui/LinkPick';
import { MediaPicker } from '../ui/Pictures';
import { Face, NotLive, useWho } from '../ui/parts';
import { useUndoBar } from '../ui/UndoBar';
import { PageDetails, pageForm, pagePatch, type PageFull } from './PageDetails';
import { PageView } from './PageView';
import { TranslatePage } from './PageDialogs';
import { changesIn, groupsOf, SectionPanel, type Work } from './SectionEditor';
import { SectionList, SectionMenu, type SectionAct, type SectionRow } from './SectionList';
import { loc, moveItem, type Localized, type PageSummary } from './shared';
import './PageEdit.css';

export default function PageEdit({ id, section }: { id: string; section?: string }) {
  return <Open key={id} id={id} section={section} />;
}

type Sections = Record<string, Stored | undefined>;

function Open({ id, section }: { id: string; section?: string }) {
  const t = useT();
  const site = useSite();
  const load = useCallback(async () => {
    const page = await site.call<PageFull>('pages.get', { id });
    const list = await Promise.all(page.sections.map(async (sid) => [sid, await site.call<Stored>('sections.get', { id: sid }).catch(() => undefined)] as const));
    return { page, sections: Object.fromEntries(list) as Sections };
  }, [site.call, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useLoad(load, [site.slug, id]);
  if (data.error instanceof ApiError && data.error.code === 'page_not_found') return <div className="box"><Empty icon="page" title={t('pages.gone')} action={<a className="btn" href={siteHref(site.slug, 'pages')}>{t('nav.pages')}</a>} /></div>;
  if (data.error) return <ErrorBox error={data.error} onRetry={data.reload} />;
  if (!data.data) return <Loading />;
  return <Editor {...data.data} set={data.set} load={load} open={section} />;
}

/** Whether the screen has room for the page and the fields side by side. */
function useRoom(): [React.RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(() => window.innerWidth >= 1100);
  useLayoutEffect(() => {
    const el = ref.current!;
    const fit = () => { if (el.clientWidth) setRoom(el.clientWidth >= 860); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, room];
}

type Loaded = { page: PageFull; sections: Sections };
type Tab = 'look' | 'list' | 'details';

function Editor({ page: p, sections, set: setData, load, open }: Loaded & { set: (x: Loaded) => void; load: () => Promise<Loaded>; open?: string }) {
  const { id } = p;
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const refusal = useRefusal();
  const confirm = useConfirm();
  const fmt = useSiteFmt();
  const who = useWho();
  const live = useLiveMaybe();
  useViewed(`page:${id}`, p.path, p.status === 'published');
  const changes = useMemo(() => (live?.pending?.live ? live.changes : []), [live?.pending?.live, live?.changes]);
  const pages = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list'), [site.slug]).data?.pages;
  const targets = useTargets();
  const [ref, room] = useRoom();
  const [tab, setTab] = useState<Tab>('look');
  const [work, setWork] = useState<Record<string, Work>>({});
  const [errors, setErrors] = useState<Record<string, unknown>>({});
  const [field, setField] = useState<{ id: string; key: string }>();
  const [goTo, setGoTo] = useState<{ key: string; n: number }>();
  const [hint, setHint] = useState<string>();
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<number>();
  const [translating, setTranslating] = useState<string>();
  const { form: f, set, dirty: typedDetails, clash, saved, reset } = useDetails(p);
  const [errs, setErrs] = useState<Record<string, string>>({});
  // The version that the form is based on. It stays the older one while the page has a newer text for a field that was changed here
  // too, so that saving asks first.
  const known = useRef(p.updatedAt);
  if (!clash) known.current = p.updatedAt;
  const canEdit = s.can('pages.update');
  const canText = s.can('sections.update') && s.can('sections.patch');
  const n = Object.values(work).reduce((sum, w) => sum + changesIn(w), 0) + typedDetails;
  // The page and its sections are one form with several addresses.
  const here = siteHref(site.slug, 'pages', id);
  useUnsaved(n > 0, (to) => to === here || to.startsWith(here + '/sections/'));

  const latest = useRef(load);
  latest.current = load;
  /** Show what is stored now. What was typed and not saved stays. */
  const refresh = useCallback(async () => {
    const now = await run(() => latest.current(), '');
    if (now) setData(now);
    setVersion((v) => v + 1);
    return now;
  }, [run, setData]);
  const { offer, bar } = useUndoBar(refresh);

  // Somebody else, or an assistant, changed this page while it is open: show it. What is typed here stays.
  const theirs = live?.revisions.find((r) => r.who?.id !== s.me.id && ((r.entity === 'page' && r.entityId === id) || (r.entity === 'section' && p.sections.includes(r.entityId))))?.id;
  const seen = useRef<number | undefined | null>(null);
  useEffect(() => {
    if (!live?.pending) return;
    if (seen.current !== null && seen.current !== theirs && theirs) void refresh();
    seen.current = theirs;
  }, [theirs, live?.pending, refresh]);

  // The choice of a language over the screen goes to this page in that language. And a page that opens sets the choice to its own.
  const synced = useRef(false);
  useEffect(() => {
    if (!synced.current) { synced.current = true; if (site.locale !== p.locale) site.setLocale(p.locale); return; }
    const other = site.locale !== p.locale && p.translations.find((x) => x.locale === site.locale);
    if (other) go(siteHref(site.slug, 'pages', other.id));
  }, [site.locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const lacks = synced.current && site.locale !== p.locale && !p.translations.some((x) => x.locale === site.locale) ? site.locale : undefined;

  /** The address says which section is open. */
  const openSection = (sid: string | undefined, key?: string) => {
    go(siteHref(site.slug, 'pages', id, ...(sid ? ['sections', sid] : [])));
    setHint(undefined);
    setField(undefined);
    if (key) setGoTo((x) => ({ key, n: (x?.n ?? 0) + 1 }));
    if (!room) window.scrollTo({ top: 0 });
  };

  const rows = useMemo<SectionRow[]>(() => p.sections.map((sid) => {
    const html = sections[sid]?.html;
    const from = html === undefined ? undefined : sourcesOf(html)[0];
    const name = (html !== undefined && nameOf(groupsOf(html))) || (from?.kind === 'list' ? partName(t, site.types?.find((x) => x.id === from.name)?.name ?? from.name) : from?.kind === 'form' ? t('sections.fromForm', { name: from.name }) : from?.kind === 'business' ? t('nav.business') : sid);
    return {
      id: sid, name, hidden: html !== undefined && isHidden(html), missing: html === undefined, shared: (sections[sid]?.usedBy?.length ?? 1) > 1,
      unsaved: changesIn(work[sid]) > 0, change: changes.find((c) => c.key === `section:${sid}`),
    };
  }), [p.sections, sections, work, changes, site.types, t]);
  const at = rows.findIndex((r) => r.id === open);
  const row = rows[at];
  const shown = useMemo(() => p.sections.flatMap((sid) => { const x = work[sid]?.base ?? sections[sid]; return x ? [{ id: sid, name: rows.find((r) => r.id === sid)!.name, groups: groupsOf(x.html) }] : []; }), [p.sections, sections, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const typed = useMemo(() => Object.fromEntries(Object.entries(work).filter(([, w]) => w.code === undefined).map(([k, w]) => [k, w.edits])), [work]);
  const can = { move: canEdit, add: s.can('sections.create') && canEdit, change: canText, delete: s.can('sections.delete') };

  // ---- saving ----
  const put = (sid: string, fn: (w: Work) => Work) => setWork((all) => (all[sid] || sections[sid] ? { ...all, [sid]: fn(all[sid] ?? { base: sections[sid]!, edits: {} }) } : all));
  const saveSection = async (sid: string, w: Work): Promise<boolean> => {
    const now = () => site.call<Stored>('sections.get', { id: sid });
    const groups = groupsOf(w.base.html);
    let ops = textPatch(groups, w.edits);
    const done = await saveOver<Stored, unknown>({
      known: w.base.version, changed: 'section_changed', read: now, versionOf: (x) => x.version,
      write: (ifVersion) => (w.code !== undefined ? site.call('sections.update', { id: sid, html: w.code, ifVersion }) : site.call('sections.patch', { id: sid, ops, ifVersion })),
      // Somebody else saved this section meanwhile. Edits of texts that they left alone go into their version.
      mayOverwrite: async (x) => {
        if (w.code !== undefined) return confirm(t('sections.confirmOverwrite'), { danger: true, ok: t('common.overwrite') });
        const fresh = groupsOf(x.html);
        if (editsFit(groups, fresh, w.edits)) { ops = textPatch(fresh, w.edits); return true; }
        if (await confirm(t('sections.confirmLoad'), { danger: true, ok: t('sections.load') })) drop(sid);
        return false;
      },
    });
    if (!done) return false;
    const stored = await now();
    // What was typed while it was saved stays, and is unsaved.
    setWork((all) => {
      const { [sid]: mine, ...rest } = all;
      if (!mine) return all;
      const edits = Object.fromEntries(Object.entries(mine.edits).filter(([k, v]) => v !== w.edits[k]));
      if (mine.code !== undefined) return { ...rest, [sid]: { base: stored, edits: {}, code: mine.code === w.code ? stored.html : mine.code } };
      return Object.keys(edits).length ? { ...rest, [sid]: { base: stored, edits } } : rest;
    });
    return true;
  };
  const saveDetails = async (): Promise<boolean> => {
    const r = await saveOver<PageFull, unknown>({
      known: known.current, changed: 'page_changed', versionOf: (now) => now.updatedAt,
      read: () => site.call('pages.get', { id }),
      mayOverwrite: (now) => confirm(t('pages.confirmOverwrite', { when: fmt.date(now.updatedAt) }), { danger: true, ok: t('common.overwrite') }),
      write: (ifUpdatedAt) => site.call('pages.update', { id, ifUpdatedAt, ...pagePatch(f) }),
    });
    if (r) saved(f);
    return !!r;
  };
  // ---- the order of the sections: it is stored by itself, a moment after the last step with the keyboard ----
  const moving = useRef(false);
  const later = useRef<ReturnType<typeof setTimeout>>(undefined);
  const waiting = useRef<() => void>(undefined), storing = useRef<Promise<void>>(undefined);
  /** Stores an order that still waits, and is done when it is stored. */
  const moved = useCallback(async () => {
    clearTimeout(later.current);
    const go = waiting.current;
    waiting.current = undefined;
    go?.();
    await storing.current;
  }, []);
  useEffect(() => () => void moved(), [moved]); // also when somebody leaves in that moment
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!n || busy) return;
    setBusy(true);
    setErrs({});
    setErrors({});
    await moved();
    let ok = 0, all = 0;
    for (const [sid, w] of Object.entries(work)) {
      if (!changesIn(w)) continue;
      all++;
      try { if (await saveSection(sid, w)) ok++; } catch (x) { setErrors((was) => ({ ...was, [sid]: x })); refusal(x); }
    }
    if (typedDetails) {
      all++;
      try { if (await saveDetails()) ok++; } catch (x) { setErrs(fieldErrors(x, t)); refusal(x); }
    }
    if (ok === all) toast(t('list.saved'));
    await refresh();
    setBusy(false);
  };
  useSaveKey(() => void save());
  const drop = (sid: string) => setWork(({ [sid]: _, ...rest }) => rest);
  const discard = async () => { if (await confirm(t('sections.confirmRevert'), { danger: true, ok: t('list.drop') })) { setWork({}); setErrors({}); setErrs({}); reset(); void refresh(); } };
  const view = async (sid: string, to: 'text' | 'html') => {
    if (changesIn(work[sid]) > 0 && !(await confirm(t('sections.confirmView'), { danger: true, ok: t('list.drop') }))) return;
    if (to === 'text') return drop(sid);
    setWork((all) => ({ ...all, [sid]: { base: sections[sid]!, edits: {}, code: sections[sid]!.html } }));
  };

  // ---- the sections of the page ----
  const store = async (ids: string[], done?: string) => {
    if (moving.current) return;
    moving.current = true;
    // This sends the whole list: over a newer version of the page it would drop a section that somebody else added.
    if (await run(() => site.call('pages.update', { id, sections: ids, ifUpdatedAt: p.updatedAt }), '') && done) offer(done);
    const now = await refresh(); // what is stored, also when it was refused
    // What is saved right after this comes before the screen has drawn it, and is based on it when only the order is new.
    if (now && known.current === p.updatedAt && JSON.stringify(pageForm(now.page)) === JSON.stringify(pageForm(p))) known.current = now.page.updatedAt;
    moving.current = false;
  };
  /** `wait`: more steps may come from the keyboard, and the last one is saved. */
  const order = (ids: string[], sid: string, wait?: boolean) => {
    if (moving.current) return;
    setData({ page: { ...p, sections: ids }, sections });
    clearTimeout(later.current);
    waiting.current = () => { storing.current = store(ids, t('sections.moved', { name: rows.find((r) => r.id === sid)?.name ?? sid })); };
    if (wait) later.current = setTimeout(() => void moved(), 700); else void moved();
  };
  const create = async (html: string, position: number, done: string) => {
    const r = await run(() => site.call<{ id: string }>('sections.create', { page: id, position, html }), '');
    if (!r) return;
    await refresh();
    offer(done);
    openSection(r.id);
  };
  const act = async (what: SectionAct, sid: string) => {
    const i = p.sections.indexOf(sid);
    const { name } = rows[i]!;
    const mine = sections[sid];
    if (what === 'up' || what === 'down') return order(moveItem(p.sections, i, what === 'up' ? -1 : 1), sid);
    if (what === 'below') return setAdding(i + 1);
    if (what === 'copy') return create(copyOf(mine!.html, Object.values(sections).map((x) => x?.html ?? '')), i + 1, t('sections.copied', { name }));
    if (what === 'off') { if (open === sid) openSection(undefined); return store(p.sections.filter((x) => x !== sid), t('sections.takenOff', { name })); }
    if (what === 'hide' || what === 'show') {
      const op = what === 'hide' ? { op: 'setAttr', path: '', name: 'hidden', value: '' } : { op: 'removeAttr', path: '', name: 'hidden' };
      if (await run(() => site.call('sections.patch', { id: sid, ops: [op], ifVersion: mine!.version }), '')) offer(t(what === 'hide' ? 'sections.nowHidden' : 'sections.nowShown', { name }));
      return refresh();
    }
    const others = titlesOf(mine);
    if (!(await confirm(others.length ? t('sections.confirmDeleteAlso', { name, pages: others }) : t('sections.confirmDelete', { name }), { danger: true, ok: t('common.delete') }))) return;
    if (!(await run(() => site.call('sections.delete', { id: sid }), ''))) return;
    drop(sid);
    if (open === sid) openSection(undefined);
    await refresh();
    offer(t('sections.deleted', { name }));
  };
  /** The other pages that show a section. */
  const titlesOf = (x: Stored | undefined) => (x?.usedBy ?? []).filter((u) => u !== `page:${id}`).map((u) => pages?.find((y) => y.id === u.slice(5))?.title ?? u.replace(/^\w+:/, ''));
  const remove = async () => {
    if (!(await confirm(t('pages.confirmDelete', { title: p.title }), { danger: true, ok: t('common.delete') }))) return;
    if (!(await run(() => site.call('pages.delete', { id }), t('pages.deleted')))) return;
    setWork({});
    reset();
    setTimeout(() => go(siteHref(site.slug, 'pages'))); // after the form has let go of what was typed
  };

  const change = changes.find((c) => isAbout(c, `page:${id}`)) ?? rows.find((r) => r.change)?.change ?? changes.find((c) => c.on === `page:${id}`);
  const inThis = (list: Issue[] = []) => list.filter((x) => x.data?.at?.section === open);
  const stops = inThis(live?.errors), issues = [...stops, ...inThis(live?.warnings)];
  const now: Tab = room && tab === 'look' ? 'list' : tab;
  const lookAt = room || (now === 'look' && !row) || !!row;
  const head = row && (
    <header className="row wrap sec-h">
      <button type="button" className="back link" onClick={() => openSection(undefined)}><Icon name="back" size={16} />{t('sections.all')}</button>
      <span className="grow" />
      <button type="button" className="icon-btn flip" disabled={at === 0} title={t('sections.prev')} aria-label={t('sections.prev')} onClick={() => openSection(rows[at - 1]!.id)}><Icon name="fold" size={18} /></button>
      <button type="button" className="icon-btn" disabled={at === rows.length - 1} title={t('sections.next')} aria-label={t('sections.next')} onClick={() => openSection(rows[at + 1]!.id)}><Icon name="fold" size={18} /></button>
      <SectionMenu row={row} at={at} of={rows.length} can={can} act={(what, sid) => void act(what, sid)} />
      <h2>{row.name}</h2>
      {(row.hidden || row.change) && <p className="row wrap">{row.hidden && <Tag>{t('sections.hidden')}</Tag>}{row.change && <><NotLive of={row.change.key} />{row.change.at && <span className="sub row"><Face who={row.change.who} size={20} />{t('pages.lastBy', { who: who(row.change.who), when: fmt.relative(row.change.at) })}</span>}</>}</p>}
    </header>
  );
  return (
    <div ref={ref} className={'pe' + (room ? ' two' : '') + (row ? ' one' : '')}>
      <div className="stack pe-a">
        <PageHead back={siteHref(site.slug, 'pages')} title={p.title} sub={<><span>{p.path ?? t('view.none')}</span>{p.status === 'draft' && <Tag>{t('status.draft')}</Tag>}{change && <NotLive of={change.key} />}</>} />
        {lacks && <div className="note"><Icon name="globe" /><span className="grow">{t('pages.lacks', { language: langName(lacks, lang) })}</span>{s.can('pages.translate') && <Btn small onClick={() => setTranslating(lacks)}>{t('pages.translate')}</Btn>}</div>}
        {!room && !row && <div className="seg pe-t" role="tablist">{(['look', 'list', 'details'] as const).map((x) => <button key={x} type="button" role="tab" aria-selected={tab === x} className={tab === x ? 'on' : ''} onClick={() => setTab(x)}>{t('pages.tab.' + x)}</button>)}</div>}
        {lookAt && (p.path ? <PageView path={p.path} version={version} sections={shown} open={row?.id} hint={hint} field={field} typed={typed} full={!room && !row} onOpen={(sid, key) => openSection(sid, key)} /> : <div className="box"><Empty icon="page" title={t('view.none')}>{t(site.info!.settings.locales.includes(p.locale) ? 'view.noneHint' : 'check.language')}</Empty></div>)}
      </div>
      <div className="stack pe-b">
        {row ? (
          row.missing || !sections[row.id] ? <section className="box stack sec">{head}<Empty icon="layers" title={t('sections.missing')}>{t('sections.missingHint')}</Empty></section>
            : <SectionPanel key={row.id} id={row.id} head={head} stored={sections[row.id]!} work={work[row.id]} readOnly={!canText} targets={targets} error={errors[row.id]} issues={issues} stops={stops.length > 0} also={titlesOf(sections[row.id])} goTo={goTo}
              onEdit={(k, v) => put(row.id, (w) => ({ ...w, edits: { ...w.edits, [k]: v } }))} onCode={(code) => put(row.id, (w) => ({ ...w, code }))} onView={(to) => void view(row.id, to)} onField={(k) => setField(k ? { id: row.id, key: k } : undefined)} />
        ) : (
          <>
            {room && <div className="tabs" role="tablist">{(['list', 'details'] as const).map((x) => <button key={x} type="button" role="tab" aria-selected={now === x} className={now === x ? 'on' : ''} onClick={() => setTab(x)}>{t('pages.tab.' + x)}</button>)}</div>}
            {open && <p className="note warn"><Icon name="info" /><span>{t('sections.notHere')}</span></p>}
            {now === 'list' && (
              <section className="box" aria-label={t('pages.sections')}>
                {!rows.length ? <Empty icon="layers" title={t('sections.empty')}>{t('sections.emptyHint')}</Empty> : <SectionList page={id} rows={rows} can={can} onOpen={openSection} onOrder={order} act={(what, sid) => void act(what, sid)} onPoint={setHint} onChanges={(k) => live?.openPanel(true, k)} />}
                {can.add && <div className="secs-f"><Btn icon="plus" onClick={() => setAdding(p.sections.length)}>{t('sections.add')}</Btn></div>}
              </section>
            )}
            {now === 'details' && <PageDetails page={p} form={f} set={set} errs={errs} readOnly={!canEdit} onSubmit={save} onDelete={s.can('pages.delete') ? () => void remove() : undefined} onTranslate={setTranslating} />}
          </>
        )}
        {n > 0 ? <Saver text={t('pages.unsaved', { n })} busy={busy} onDrop={() => void discard()} onSave={() => void save()} /> : bar}
      </div>
      {adding !== undefined && <AddSection onClose={() => setAdding(undefined)} onAdd={(more) => { const to = adding; setAdding(undefined); void create(layout(more), to, t('sections.created')); }} />}
      {translating && <TranslatePage page={p} locale={translating} onClose={() => setTranslating(undefined)} onDone={(to) => { setTranslating(undefined); go(siteHref(site.slug, 'pages', to)); }} />}
    </div>
  );
}

/** The form of the details. `dirty`: how many of its fields are typed and not saved. */
function useDetails(p: PageFull) {
  const stored = useMemo(() => pageForm(p), [p]);
  const typed = useTyped(stored);
  const { form, set, saved } = typed;
  const count = typed.dirty ? Math.max(1, (Object.keys(stored) as (keyof typeof stored)[]).filter((k) => form[k] !== stored[k]).length) : 0;
  return { form, set, clash: typed.clash, saved, dirty: count, reset: () => { set(stored); saved(stored); } };
}

/** What a new section starts with. */
function AddSection({ onAdd, onClose }: { onAdd: (more: Parameters<typeof layout>[0]) => void; onClose: () => void }) {
  const t = useT();
  const site = useSite();
  const [pick, setPick] = useState(false);
  const cta = (site.info!.settings.header as { cta?: { label?: Localized; href?: string } } | undefined)?.cta;
  const label = loc(cta?.label, site.locale);
  if (pick) return <MediaPicker onClose={() => setPick(false)} onPick={(picture) => onAdd({ picture })} />;
  return (
    <Modal title={t('sections.addTitle')} onClose={onClose}>
      <div className="grid g2 lay">
        <button type="button" className="choice" onClick={() => onAdd({})}><Sketch of="text" /><b>{t('sections.layText')}</b></button>
        <button type="button" className="choice" onClick={() => setPick(true)}><Sketch of="picture" /><b>{t('sections.layPicture')}</b></button>
        {label && cta?.href && <button type="button" className="choice" onClick={() => onAdd({ button: { label, href: cta.href! } })}><Sketch of="button" /><b>{t('sections.layButton', { button: label })}</b></button>}
      </div>
      <p className="hint">{t('sections.addHint')}</p>
    </Modal>
  );
}
const Sketch = ({ of }: { of: 'text' | 'picture' | 'button' }) => (
  <svg viewBox="0 0 96 54" aria-hidden="true"><path className="sk-h" d="M12 16h34" /><path d={of === 'picture' ? 'M12 27h32M12 35h26' : 'M12 27h62M12 35h48'} />{of === 'picture' && <path className="sk-p" d="M54 10h32v34H54zM54 37l10-10 8 8 5-4 9 8" />}{of === 'button' && <path className="sk-b" d="M14 45h18" />}</svg>
);
