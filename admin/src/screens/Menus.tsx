// Menus: the header and the foot of the site as they look, and under them their items as rows. An item moves by its handle, with the mouse, a
// finger or the arrow keys; its link is chosen from the pages by name. One menu for each language; a language without one shows that of the
// default language. What is not saved yet stands in the pictures at once; it stays when somebody goes to another menu or language.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { writeFooter, writeHeader } from '../lib/chrome';
import { useClash } from '../lib/clash';
import { useSaveKey, useUnsaved } from '../lib/editing';
import { toMarked } from '../lib/focus';
import { langName } from '../lib/langs';
import { endOf, inLanguage, itemsOf, newRow, place, removeRow, rowsOf, shownMenus, step, type Row, type Way } from '../lib/menu';
import { idAsWords } from '../lib/own';
import { useRoute } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { useSteps } from '../lib/steps';
import type { StillPage } from '../lib/still';
import { useI18n } from '../i18n';
import { FormModal } from '../ui/FormModal';
import { Grip, Btn, Card, ErrorBox, Field, Icon, Loading, PageHead, Saver, Tag, fieldErrors, useLoad, useToast } from '../ui/kit';
import { goodHref, leadsNowhere, LinkPick, targetOf, useTargets, type Target } from '../ui/LinkPick';
import { LivePage, useStillPage } from '../ui/LivePage';
import { Drop } from '../ui/parts';
import { Tabs } from '../ui/Tabs';
import { useUndoBar } from '../ui/UndoBar';
import { Waiting } from '../ui/Waiting';
import { same, type MenuItem } from './shared';
import './Menus.css';

interface Menu { name: string; locale: string; items: MenuItem[] }
type Edits = Record<string, Row[]>;
/** What is wrong with a row, by its number. */
type Mistakes = Record<number, { label?: string; href?: string }>;
const keyOf = (m: { name: string; locale: string }) => `${m.name}:${m.locale}`;
const partsOf = (key: string) => key.split(':') as [name: string, locale: string];

export default function Menus() {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const toast = useToast();
  const mayOverwrite = useClash();
  const targets = useTargets();
  const st = site.info?.settings;
  const { top, foot } = shownMenus(st);
  const main = st?.defaultLocale ?? site.locale;
  const canEdit = s.can('menus.set');
  const data = useLoad(async () => ({ menus: newest((await site.call<{ menus: Menu[] }>('menus.list')).menus) }), [site.slug]);
  const [name, setName] = useState(top);
  // A link names the menu that somebody should look at, like the one from what stops a publish.
  const { parts: [, , , asked, askedIn] } = useRoute();
  useEffect(() => {
    if (asked) setName(asked);
    if (askedIn && askedIn !== site.locale) site.setLocale(askedIn);
  }, [asked, askedIn]); // eslint-disable-line react-hooks/exhaustive-deps
  const { command, bar } = useUndoBar(data.reload);
  /** Changed menus by name and language, so that another tab does not lose them. */
  const edits = useSteps<Edits>({});
  const [wrong, setWrong] = useState<Mistakes>({});
  const [refusal, setRefusal] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);
  /** The row that somebody works at: its item shows its sub-items in the picture of the header. */
  const [atRow, setAtRow] = useState<number>();
  const [wide, setWide] = useState(false);
  /** The row that was just added: its link opens and takes the focus, and the page that is chosen there gives the label. */
  const [fresh, setFresh] = useState<number>();
  const add = (row: Row, next: (rows: Row[]) => Row[]) => { setFresh(row.id); setRows(next); };
  const all = data.data?.menus ?? [];
  /** The menus as the server has them `now`. One that is changed here stays as it was read, so that Save notices what somebody else did to it since. */
  const newest = (now: Menu[]): Menu[] => [...now.filter((m) => !edits.now[keyOf(m)]), ...all.filter((m) => edits.now[keyOf(m)])];
  const at = keyOf({ name, locale: site.locale });
  /** Brings up a menu, also one of another language. */
  const show = (key: string) => { const [n, l] = partsOf(key); setName(n); if (l !== site.locale) site.setLocale(l); };
  const storedOf = (key: string) => all.find((m) => keyOf(m) === key)?.items;
  // The numbers of the rows stay the same while the stored menu does.
  const kept = useRef(new Map<string, { items: MenuItem[]; rows: Row[] }>());
  const rowsAt = (key: string) => {
    const items = storedOf(key) ?? NONE, was = kept.current.get(key);
    if (was && same(was.items, items)) return was.rows;
    const rows = rowsOf(items);
    kept.current.set(key, { items, rows });
    return rows;
  };
  const rows = edits.now[at] ?? rowsAt(at);
  const nth = rows.findIndex((r) => r.id === atRow);
  // Always one open: the picture keeps its height, and nothing moves away under the pointer when somebody goes to another row.
  const worked = rows.slice(0, nth + 1).filter((r) => !r.depth).length - 1, tops = itemsOf(rows);
  const open = tops[worked]?.children ? worked : tops.findIndex((x) => x.children);
  const setRows = (next: Row[] | ((rows: Row[]) => Row[]), what?: string) => edits.set((e) => ({ ...e, [at]: typeof next === 'function' ? next(e[at] ?? rowsAt(at)) : next }), what && `${at}/${what}`);
  const unsaved = (key: string) => !!edits.now[key] && !same(itemsOf(edits.now[key]), itemsOf(rowsAt(key)));
  const changed = Object.keys(edits.now).filter(unsaved);
  useUnsaved(changed.length > 0);
  /** The languages with something that is not saved, in the order of the website. */
  const langs = [...new Set(changed.map((k) => partsOf(k)[1]))].sort((a, b) => (st?.locales.indexOf(a) ?? 0) - (st?.locales.indexOf(b) ?? 0));
  const others = langs.some((l) => l !== site.locale);
  useEffect(() => { setRefusal(undefined); setAtRow(undefined); }, [at]);
  // A step back or forth in another menu than the one that shows, maybe of another language: that one comes up. A new beginning, as after Save, goes nowhere.
  const before = useRef(edits.now);
  useEffect(() => {
    const was = before.current;
    before.current = edits.now;
    const moved = Object.keys({ ...was, ...edits.now }).filter((k) => was[k] !== edits.now[k]);
    if ((edits.canUndo || edits.canRedo) && moved[0] && !moved.includes(at)) show(moved[0]);
  }, [edits.now]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (busy || !changed.length || !canEdit) return;
    setRefusal(undefined);
    for (const key of [at, ...changed.filter((k) => k !== at)]) {
      const bad = edits.now[key] ? mistakesOf(edits.now[key], t) : {};
      if (Object.keys(bad).length) { show(key); return setWrong(bad); }
    }
    setBusy(true);
    try {
      const now = (await site.call<{ menus: Menu[] }>('menus.list')).menus;
      let menus = newest(now);
      for (const key of changed) {
        const [n, locale] = partsOf(key);
        const items = itemsOf(edits.now[key]!), theirs = now.find((m) => keyOf(m) === key)?.items;
        if (!same(theirs, storedOf(key)) && !same(theirs, items) && !(await mayOverwrite('menu', key))) return;
        try { await site.call('menus.set', { name: n, locale, items }); } catch (e) {
          const errs = fieldErrors(e, t);
          const bad = Object.entries(errs).flatMap(([f, text]) => { const r = rowAt(edits.now[key]!, f); return r ? [[r.id, { [f.endsWith('label') ? 'label' : 'href']: text }] as const] : []; });
          if (!bad.length) throw e;
          show(key);
          return setWrong(Object.fromEntries(bad));
        }
        // It is saved, also when the next one is refused.
        menus = [...menus.filter((m) => keyOf(m) !== key), { name: n, locale, items }];
        data.set({ menus });
      }
      edits.start({});
      setWrong({});
      toast(t('list.saved'));
    } catch (e) { setRefusal(e); } finally { setBusy(false); }
  };
  useSaveKey(() => void save());
  /** Takes back what is typed in the language that shows. That of another one, which nobody sees here, stays. */
  const drop = () => { edits.start(Object.fromEntries(Object.entries(edits.now).filter(([k]) => partsOf(k)[1] !== site.locale))); setWrong({}); setRefusal(undefined); data.reload(); };

  // ---- the pictures ----
  const page = useStillPage(site.locale === main ? '/' : `/${site.locale}`, 0, 'visitor');
  // The foot is written anew from the menu that the page was made with.
  const made = useRef<{ page?: StillPage; menus: Menu[] }>({ menus: [] });
  if (data.data && made.current.page !== page.data) made.current = { page: page.data, menus: all };
  const shownIn = (menus: Menu[], n: string) => menus.find((m) => m.name === n && m.locale === site.locale)?.items ?? menus.find((m) => m.name === n && m.locale === main)?.items ?? [];
  const look = name === top || name === foot;
  const what = useMemo(() => JSON.stringify([edits.now[at] || storedOf(at) ? itemsOf(rows).map((x) => ({ ...x, label: x.label || '…' })) : shownIn(all, name), shownIn(made.current.menus, name), open]), [rows, all, name, open, page.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const write = useCallback((doc: Document) => {
    const [items, was, open] = JSON.parse(what) as [MenuItem[], MenuItem[], number];
    if (name === top) writeHeader(doc, items, open < 0 ? items.findIndex((x) => x.children) : open);
    if (name === foot) writeFooter(doc, items, was);
    const phone = doc.querySelector<HTMLDetailsElement>('.kzh-menu');
    if (phone) phone.open = name === top;
  }, [what, name, top, foot]);

  const head = <PageHead title={t('nav.menus')} sub={t('menus.sub')} unsavedIn={langs} />;
  if (data.error || !data.data) return <>{head}{data.error ? <ErrorBox error={data.error} onRetry={data.reload} /> : <Loading />}</>;
  const names = [...new Set([top, foot, ...all.map((m) => m.name), ...Object.keys(edits.now).map((k) => partsOf(k)[0]), name])];
  const nameOf = (n: string) => (n === top ? t('menus.top') : n === foot ? t('menus.foot') : idAsWords(n));
  const own = !!storedOf(at);
  const other = !own && site.locale !== main ? storedOf(keyOf({ name, locale: main })) : undefined;
  const del = async () => {
    const what = nameOf(name);
    if (!(await command(['menus.delete', { name, locale: site.locale }], t('menus.deleted'), { goes: [`menu:${at}`], name: what, ask: t('menus.confirmDelete', { name: what }) }))) return;
    const { [at]: _gone, ...rest } = edits.now;
    edits.start(rest);
    data.reload();
  };
  const sub = Math.max(0, ...(own || edits.now[at] ? tops : other ?? []).map((x) => x.children?.length ?? 0));
  const only = name === top ? `main,.kzf,.kz-announce{display:none}body{min-height:${sub ? 6 + sub * 2.9 : 0}rem}.kzh{position:relative!important}.kzh-nav>.is-open>ul{display:block!important}.kzh-nav>.is-open>ul,.kzh-menu>nav{max-height:none!important}` : 'main,.kzh,.kz-announce{display:none}';
  return (
    <>
      {head}
      <Tabs label={t('nav.menus')} panel="menu" on={name} onChange={setName} tabs={names.map((n) => ({ id: n, text: <>{nameOf(n)}{n !== name && unsaved(keyOf({ name: n, locale: site.locale })) ? <> <Tag kind="warn">{t('sections.unsaved')}</Tag></> : !storedOf(keyOf({ name: n, locale: site.locale })) && <> <Tag>{t('menus.notSet')}</Tag></>}</> }))} />
      <div className="with-side" role="tabpanel" id="menu" aria-labelledby={`menu-${name}`}>
        <div className="main-c">
          {look && <div className="look menu-look"><LivePage page={page} width={1240} title={nameOf(name)} css={only} edit={write} onWide={setWide} /></div>}
          {look && wide && name === top && <p className="menu-look note warn"><Icon name="warn" /><span>{t('menus.tooWide')}</span></p>}
          {!look && <p className="note"><Icon name="info" /><span>{t('menus.unused')}</span></p>}
          {other && <p className="note"><Icon name="globe" /><span>{t('menus.fromOther', { language: langName(main, lang) })}</span></p>}
          {refusal ? <ErrorBox error={refusal} /> : null}
          <Card title={t('menus.items')} pad={false} actions={<><Waiting of={[`menu:${at}`]} />{canEdit && (edits.canUndo || edits.canRedo) && <span className="row">
            <button type="button" className="icon-btn" disabled={!edits.canUndo} aria-label={t('body.undo')} title={t('body.undo')} onClick={edits.undo}><Icon name="undo" size={17} /></button>
            <button type="button" className="icon-btn" disabled={!edits.canRedo} aria-label={t('body.redo')} title={t('body.redo')} onClick={edits.redo}><Icon name="redo" size={17} /></button>
          </span>}{canEdit && <Drop className="icon-btn" label={<><Icon name="dots" size={17} /><span className="vh">{t('menus.more')}</span></>}>{(close) => <>
            <button type="button" className="drop-i" onClick={() => { close(); setNaming(true); }}><Icon name="plus" size={16} />{t('menus.new')}</button>
            {own && s.can('menus.delete') && <button type="button" className="drop-i bad" onClick={() => { close(); void del(); }}><Icon name="trash" size={16} />{t('menus.delete')}</button>}
          </>}</Drop>}</>}>
            {rows.length === 0
              ? <div className="nothing"><Icon name="menu" size={28} /><b>{t('menus.empty')}</b>{canEdit && other && <Btn icon="copy" onClick={() => setRows(rowsOf(inLanguage(other, targets ?? [], site.info!.settings, site.locale)))}>{t('menus.start', { language: langName(main, lang) })}</Btn>}</div>
              : <Rows rows={rows} setRows={setRows} targets={targets} locale={site.locale} wrong={wrong} canEdit={canEdit} onAt={setAtRow} fresh={fresh} setFresh={setFresh} add={add} />}
            {canEdit && <AddRow full={rows.filter((r) => !r.depth).length >= 30} onAdd={() => { const r = newRow(); add(r, (x) => [...x, r]); }} />}
          </Card>
          <p className="hint">{t(name === foot ? 'menus.hintFoot' : 'menus.hintTop')}</p>
          {!changed.length && bar}
          {changed.length > 0 && canEdit && <Saver text={others ? t('menus.unsavedIn', { languages: langs.map((l) => langName(l, lang)) }) : t('sections.unsaved')} busy={busy} drop={others ? t('menus.dropHere') : undefined} onDrop={langs.includes(site.locale) ? drop : undefined} onSave={() => void save()} />}
        </div>
        {look && <aside className="side-c"><div className="look menu-phone"><p className="look-h"><b>{t('menus.phone')}</b><span>{t('list.draft')}</span></p><LivePage fill="most" page={page} width={390} title={t('menus.phone')} css={only.replace(/body\{[^}]*\}/, '')} edit={write} /></div></aside>}
      </div>
      {naming && <NewMenu taken={names} onClose={() => setNaming(false)} onDone={(n) => { setName(n); setNaming(false); }} />}
    </>
  );
}
const NONE: MenuItem[] = [];

function mistakesOf(rows: Row[], t: (key: string) => string): Mistakes {
  return Object.fromEntries(rows.flatMap((r, i) => {
    const label = r.label.trim() ? undefined : t('menus.errLabel');
    const heading = endOf(rows, i) > i + 1 || !!r.more;
    const href = !r.href ? (heading ? undefined : t('menus.errLink')) : goodHref(r.href) ? undefined : t('business.errHref');
    return label || href ? [[r.id, { label, href }]] : [];
  }));
}
/** The row that the server means with "items.2.children.0.href". */
function rowAt(rows: Row[], field: string): Row | undefined {
  const [i, j] = [...field.matchAll(/\d+/g)].map((m) => Number(m[0]));
  const head = rows.filter((r) => !r.depth)[i ?? -1];
  return head && (j === undefined ? head : rows[rows.indexOf(head) + 1 + j]);
}

const AddRow = ({ full, onAdd }: { full: boolean; onAdd: () => void }) => { const { t } = useI18n(); return <div className="row wrap menu-add"><Btn icon="plus" disabled={full} onClick={onAdd}>{t('menus.addItem')}</Btn>{full && <span className="hint">{t('menus.full')}</span>}</div>; };

interface Held { id: number; from: number; dy: number; x: number; y: number; next: Row[] }
function Rows({ rows, setRows, targets, locale, wrong, canEdit, onAt, fresh, setFresh, add }: { rows: Row[]; setRows: (next: Row[] | ((rows: Row[]) => Row[]), what?: string) => void; targets: Target[] | undefined; locale: string; wrong: Mistakes; canEdit: boolean; onAt: (id: number) => void; fresh?: number; setFresh: (id: number | undefined) => void; add: (row: Row, next: (rows: Row[]) => Row[]) => void }) {
  const { t } = useI18n();
  const { info } = useSite();
  const list = useRef<HTMLUListElement>(null);
  const [said, setSaid] = useState('');
  /** On a phone a row opens when somebody taps it. */
  const [wide, setWide] = useState<number>();
  const focus = useRef<{ id: number; on: string }>(undefined);
  useEffect(() => {
    if (!focus.current) return;
    const { id, on } = focus.current;
    focus.current = undefined;
    const el = list.current?.querySelector<HTMLInputElement>(`[data-row="${id}"] ${on}`);
    el?.focus();
    if (el?.matches('input')) el.select();
  }, [rows]);
  // The first mistake: on a phone it can be out of sight.
  useEffect(() => toMarked(list.current), [wrong]);

  const nameOf = (r: Row) => r.label.trim() || t('menus.nameless');
  const say = (next: Row[], id: number) => {
    const i = next.findIndex((r) => r.id === id), me = next[i]!;
    let head = i;
    while (me.depth && next[head]!.depth) head--;
    const n = me.depth ? i - head : next.slice(0, i).filter((r) => !r.depth).length + 1;
    setSaid(me.depth ? t('menus.movedUnder', { name: nameOf(me), nr: n, parent: nameOf(next[head]!) }) : t('menus.moved', { name: nameOf(me), nr: n }));
  };
  const go = (id: number, way: Way) => {
    const next = step(rows, id, way);
    if (next === rows) return;
    focus.current = { id, on: '.grab' };
    setRows(next);
    say(next, id);
  };
  const change = (id: number, x: Partial<Row>, what?: string) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...x } : r)), what && `${what}${id}`);

  // ---- dragging ----
  const [held, setHeld] = useState<Held>();
  const heldNow = useRef(held);
  heldNow.current = held;
  const mids = useRef<{ id: number; mid: number }[]>([]);
  const start = (e: React.PointerEvent<HTMLButtonElement>, r: Row) => {
    if (e.button || !list.current) return;
    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const i = rows.indexOf(r), mine = new Set(rows.slice(i, endOf(rows, i)).map((x) => x.id));
    mids.current = [...list.current.children].map((el) => { const b = el.getBoundingClientRect(); return { id: Number((el as HTMLElement).dataset.row), mid: b.top + b.height / 2 + scrollY }; }).filter((x) => !mine.has(x.id));
    setHeld({ id: r.id, from: r.depth, dy: 0, x: e.clientX, y: e.clientY + scrollY, next: rows });
  };
  const drag = (x: number, y: number) => {
    const h = heldNow.current;
    if (!h) return;
    const at = mids.current.filter((m) => m.mid < y + scrollY).length;
    const rest = rows.filter((r) => mids.current.some((m) => m.id === r.id));
    const by = (x - h.x) * (getComputedStyle(list.current!).direction === 'rtl' ? -1 : 1);
    // Between two sub-items it is one of them; behind the last one, the way to the side says which it is.
    const depth = rest[at]?.depth ? 1 : h.from * 32 + by > 20 ? 1 : 0;
    setHeld({ ...h, dy: y + scrollY - h.y, next: place(rows, h.id, at, depth) });
  };
  const letGo = (keep: boolean) => {
    const h = heldNow.current;
    setHeld(undefined);
    if (!h || !keep || same(itemsOf(h.next), itemsOf(rows))) return;
    setRows(h.next);
    say(h.next, h.id);
  };
  const pointer = useRef<[number, number]>([0, 0]);
  const dragging = !!held;
  useEffect(() => {
    if (!dragging) return;
    // Near the edge of the window the page goes on under the finger.
    const timer = setInterval(() => { const [x, y] = pointer.current; const by = y < 110 ? -14 : y > innerHeight - 110 ? 14 : 0; if (by && y) { scrollBy(0, by); drag(x, y); } }, 16);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); letGo(false); } };
    window.addEventListener('keydown', esc);
    return () => { clearInterval(timer); window.removeEventListener('keydown', esc); };
  }, [dragging]); // eslint-disable-line react-hooks/exhaustive-deps
  // Where the held item would land: before this row, or behind the last one.
  const lands = held && held.next.findIndex((r) => r.id === held.id);
  const landing = held && lands !== undefined ? { depth: held.next[lands]!.depth, before: held.next[endOf(held.next, lands)]?.id } : undefined;
  const block = held ? new Set(rows.slice(rows.findIndex((r) => r.id === held.id), endOf(rows, rows.findIndex((r) => r.id === held.id))).map((r) => r.id)) : undefined;

  return (
    <>
      <p className={'sub menu-cols' + (canEdit ? '' : ' still')} aria-hidden="true"><span>{t('menus.label')}</span><span>{t('menus.href')}</span></p>
      <ul ref={list} className={'rows menu-rows' + (canEdit ? '' : ' still') + (held ? ' dragging' : '')}>
        {rows.map((r, i) => {
          const end = endOf(rows, i), subs = r.depth ? r.more?.length ?? 0 : end - i - 1;
          const err = wrong[r.id];
          const lost = !err?.href && leadsNowhere(r.href, targets, info);
          const why = `why-${r.id}`;
          const mine = block?.has(r.id);
          const line = landing && !mine ? (landing.before === r.id ? ' to-before' : landing.before === undefined && rows.filter((x) => !block!.has(x.id)).at(-1) === r ? ' to-after' : '') : '';
          const page = targetOf(r.href, targets)?.title;
          const go1 = (way: Way) => step(rows, r.id, way) !== rows;
          return (
            <li key={r.id} data-row={r.id} aria-label={nameOf(r)} className={(r.depth ? 'child' : '') + (mine ? ' held' : '') + line + (landing?.depth ? ' to-child' : '') + (wide === r.id || fresh === r.id || err ? ' open' : '')} style={mine ? { transform: `translateY(${held!.dy}px)` } : undefined} onFocus={() => onAt(r.id)}>
              {canEdit && <button type="button" className="mid grab" aria-label={t('menus.move', { name: nameOf(r) })} aria-describedby="menu-how" title={t('menus.how')} onPointerDown={(e) => start(e, r)} onPointerMove={(e) => { if (held) { pointer.current = [e.clientX, e.clientY]; drag(e.clientX, e.clientY); } }} onPointerUp={() => letGo(true)} onPointerCancel={() => letGo(false)}
                onKeyDown={(e) => { const way = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowRight: 'in', ArrowLeft: 'out' } as Record<string, Way>)[e.key]; if (way && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); go(r.id, way); } }}><Grip /></button>}
              <button type="button" className="opener" aria-expanded={wide === r.id} onClick={() => setWide(wide === r.id ? undefined : r.id)}><span className="grow"><b>{nameOf(r)}</b><small className={lost ? 'warn-t' : ''}>{page && page !== r.label ? page : r.href}</small></span><Icon name="fold" size={16} /></button>
              <span className="menu-f">
                <span className="lbl" aria-hidden="true">{t('menus.label')}</span>
                <input className="inp" value={r.label} maxLength={80} aria-label={t('menus.label')} aria-invalid={!!err?.label || undefined} aria-describedby={err ? why : undefined} placeholder={t('menus.label')} readOnly={!canEdit} onChange={(e) => change(r.id, { label: e.target.value }, 'label')} />
                <span className="lbl" aria-hidden="true">{t('menus.href')}</span>
                <LinkPick autoOpen={fresh === r.id} label={t('menus.href')} value={r.href} targets={targets} locale={locale} disabled={!canEdit} invalid={!!err?.href} describedBy={err || lost ? why : undefined} placeholder={subs ? t('menus.noHref') : undefined}
                  onChange={(href, page) => { if (fresh === r.id) { setFresh(undefined); setWide(r.id); } if (page && !r.label.trim()) { focus.current = { id: r.id, on: 'input' }; change(r.id, { href, label: page.title.slice(0, 80) }); } else change(r.id, { href }); }} />
                {(err || lost) && <span id={why} className={err ? 'err' : 'hint warn-t'}>{err ? [err.label, err.href].filter(Boolean).join(' ') : t('menus.lost')}</span>}
              </span>
              {!!r.more && <Tag>{t('menus.deeper', { n: subs })}</Tag>}
              {canEdit && <Drop className="icon-btn" label={<><Icon name="dots" size={17} /><span className="vh">{t('menus.moreOf', { name: nameOf(r) })}</span></>}>{(close) => {
                const act = (icon: string, text: string, fn: () => void, on = true) => on && <button type="button" className="drop-i" onClick={() => { close(); fn(); }}><Icon name={icon} size={16} />{text}</button>;
                return <>
                  {act('up', t('common.moveUp'), () => go(r.id, 'up'), go1('up'))}
                  {act('down', t('common.moveDown'), () => go(r.id, 'down'), go1('down'))}
                  {act('turn', t('menus.in'), () => go(r.id, 'in'), go1('in'))}
                  {act('back', t('menus.out'), () => go(r.id, 'out'), !!r.depth)}
                  {act('plus', t('menus.addChild'), () => { const one = newRow(1); add(one, () => [...rows.slice(0, end), one, ...rows.slice(end)]); }, !r.depth && subs < 30)}
                  {act('trash', t('common.remove'), () => setRows(removeRow(rows, r.id)))}
                </>;
              }}</Drop>}
            </li>
          );
        })}
      </ul>
      <span id="menu-how" hidden>{t('menus.how')}</span>
      <span className="vh" role="status">{said}</span>
    </>
  );
}

/** The name of a menu is for assistants and for the settings of the site; small letters and digits, as the server wants them. */
function NewMenu({ taken, onClose, onDone }: { taken: string[]; onClose: () => void; onDone: (name: string) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const name = text.trim().toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  const error = taken.includes(name) ? t('menus.taken') : undefined;
  const done = () => { if (name && !error) onDone(name); };
  return (
    <FormModal dirty={false} title={t('menus.new')} onClose={onClose} footer={<Btn kind="pri" disabled={!name || !!error} onClick={done}>{t('common.create')}</Btn>}>
      <Field label={t('menus.newName')} hint={t('menus.newHint')} error={error}><input className="inp" autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') done(); }} /></Field>
    </FormModal>
  );
}
