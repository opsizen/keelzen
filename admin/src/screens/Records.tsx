// The entries of a list of the site, like the prices of a salon: a sheet where names, prices and notes are typed one after the other, a way to
// change many prices at once, and beside it the page as it will look. A changed price shows the one that visitors see, from the first key until it is
// published, and a row that waits for that says so. What does not fit into the sheet is in the dialog of the entry.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { siteMedia } from '../../../src/core/media';
import { ApiError } from '../lib/api';
import { useSaveKey, useUnsaved } from '../lib/editing';
import { toMarked } from '../lib/focus';
import { useSiteFmt } from '../lib/fmt';
import { useLiveMaybe, useViewed } from '../lib/live';
import { listIcon } from '../lib/nav';
import { allEntries, asTree, batch, inOrder, nests, place, shownElsewhere, sortOf, type Shown } from '../lib/records';
import { told } from '../lib/refused';
import { useRoute } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { useI18n, useT } from '../i18n';
import { BlogTabs } from '../ui/BlogTabs';
import { DateInput } from '../ui/DateInput';
import { PriceInput } from '../ui/FieldInput';
import { Btn, ErrorBox, Icon, Loading, PageHead, Saver, Switch, useAction, useLoad, useRefusal, useToast } from '../ui/kit';
import { Drawing, Drop, NotLive, SitePicture, StillShown, Tile } from '../ui/parts';
import { useCommand } from '../ui/UndoBar';
import RecordForm from './RecordForm';
import { coerceField, loc, type Entry, type ItemType, type ShownOn, type TypeField } from './shared';
import './Records.css';

/** Typed and not saved: for each entry the cells that differ. */
type Edits = Record<string, Record<string, string>>;
const IN_SHEET = new Set(['money', 'number', 'text', 'select', 'date', 'url']);
const STEP = 50;
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, ' '); // from a paste; Enter goes to the next line of the sheet

/** The fields that have a column: the price, and the first of the others. `rank`: 0 always stays, the highest gives way first where there is no room. */
export const columns = (type: ItemType): (TypeField & { rank: number })[] => {
  const all = type.fields.filter((f) => IN_SHEET.has(f.type));
  const first = [...all].sort((a, b) => Number(b.type === 'money') - Number(a.type === 'money')).slice(0, 4);
  return all.filter((f) => first.includes(f)).map((f) => ({ ...f, rank: first.indexOf(f) }));
};
const columnOf = (f: { type: string; rank: number }) => `c-${f.type} r${f.rank}`;

/** The page where visitors read the list, for somebody who changed a price and wants to see it there; undefined when there are several. One that only offers the entries in a form counts when no page lists them. */
export function pageOfList(type: ItemType, locale: string): ShownOn | undefined {
  const all = (type.usedOn ?? []).filter((x) => x.path && x.locale === locale && x.status === 'published'), lists = all.filter((x) => !x.form);
  const pages = lists.length ? lists : all;
  return pages.length === 1 ? pages[0] : undefined;
}

/** What the server has in a cell, as text. */
const stored = (e: Entry, k: string) => (k === 'title' ? e.title : k === 'status' ? e.status : k === 'order' ? String(e.order) : e.fields[k] === undefined ? '' : String(e.fields[k]));

export default function Records({ type }: { type: ItemType }) {
  const t = useT();
  const { lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const toast = useToast();
  const refusal = useRefusal();
  const erase = useCommand();
  // `type`, not its id: it comes anew with each reading of the site. After an undo beside typed cells the other cells then show what is stored now.
  const load = useLoad(() => allEntries(site.call, type.id), [site.slug, type]);
  const { query } = useRoute();
  const [q, setQ] = useState(query.get('find') ?? '');
  useEffect(() => { const x = query.get('find'); if (x) setQ(x); }, [query]); // from the search over everything
  const [typed, setTyped] = useState<Edits>({});
  /** What of it is not stored, in the entries that are there. When an undo took one away, its text is there again once somebody puts it back. */
  const edits = useMemo(() => {
    const here = new Map(load.data?.map((e) => [e.id, e])), out: Edits = {};
    for (const [id, cells] of Object.entries(typed)) {
      const row = Object.entries(cells).filter(([k, v]) => here.has(id) && v !== stored(here.get(id)!, k));
      if (row.length) out[id] = Object.fromEntries(row);
    }
    return out;
  }, [load.data, typed]);
  const [open, setOpen] = useState<string>(); // the id of an entry, or "" for a new one
  const [max, setMax] = useState(STEP);
  const [busy, setBusy] = useState(false);
  /** Counts what was read, for the picture of the page. */
  const read = useRef({ data: load.data, nr: 0 });
  if (read.current.data !== load.data) read.current = { data: load.data, nr: read.current.nr + 1 };
  const box = useRef<HTMLDivElement>(null), wasOn = useRef(new Set<string>());
  const live = useLiveMaybe();
  const waits = live?.pending?.live ? live.changes : []; // before the first publish everything waits, and no row says so
  const waiting = (e: Entry) => waits.find((c) => c.key === `entry:${e.id}`);
  /** What visitors see in a cell that was changed and not published; undefined: the same as here, or nothing. */
  const liveOf = (e: Entry, field: string) => waiting(e)?.details.find((d) => d.field === field)?.before;
  /** Whether visitors see the entry now, with its old price. */
  const isLive = (e: Entry) => !!live?.pending?.live && (waiting(e) ? waiting(e)!.act !== 'added' : e.status === 'published');
  const readOn = pageOfList(type, site.locale);
  useViewed(`${readOn?.kind}:${readOn?.id}`, readOn?.path, !!readOn);
  const can = s.can('entries.update');
  const cols = useMemo(() => columns(type), [type]);
  const image = type.fields.find((f) => f.type === 'image');
  const money = cols.find((f) => f.type === 'money');
  const byHand = sortOf(type) === 'order';
  const value = (e: Entry, k: string) => edits[e.id]?.[k] ?? stored(e, k);
  /** Several cells at once: [entry, cell, text]. A cell that is as it was is no change. */
  const put = (...cells: [Entry, string, string][]) => setTyped((all) => {
    const next = { ...all };
    for (const [e, k, v] of cells) {
      const { [k]: _, ...row } = next[e.id] ?? {};
      if (v !== stored(e, k)) row[k] = v;
      if (Object.keys(row).length) next[e.id] = row; else delete next[e.id];
    }
    return next;
  });
  const entries = useMemo(() => {
    const here = new Map((load.data ?? []).filter((e) => e.locale === site.locale).map((e) => [e.id, e]));
    return inOrder(type, [...here.values()].map((e) => (edits[e.id]?.order === undefined ? e : { ...e, order: Number(edits[e.id]!.order) }))).map((e) => here.get(e.id)!);
  }, [load.data, site.locale, type, byHand && edits]);
  /** As the table shows them: categories stand below those that they belong to, unless a person gave each its place. */
  const tree = useMemo(() => (nests(type) && !byHand ? asTree(entries) : entries.map((entry) => ({ entry, depth: 0 }))), [type, byHand, entries]);
  const missing = useMemo(() => {
    const here = new Set(entries.map((e) => e.group)), out = new Map<string, Entry>();
    for (const e of inOrder(type, load.data ?? [])) if (!here.has(e.group) && (!out.has(e.group) || e.locale === site.info!.settings.defaultLocale)) out.set(e.group, e);
    return [...out.values()];
  }, [entries, load.data, type, site.info]);
  /** Each entry in all its languages, and which were on at some time since the sheet opened: a copy that waits for its translation is off from the start, and nobody asks about it. */
  const groups = useMemo(() => {
    const out = new Map<string, Entry[]>();
    for (const e of load.data ?? []) { out.set(e.group, [...(out.get(e.group) ?? []), e]); if (e.status === 'published') wasOn.current.add(e.id); }
    return out;
  }, [load.data]);
  /** Where an entry that was on is shown besides, and the cells that switch it off there too, or leave it on. */
  const elsewhere = (e: Entry) => (wasOn.current.has(e.id) ? shownElsewhere(groups.get(e.group)!, e.locale, site.info!.settings.locales) : []);
  const offToo = (e: Entry, off: boolean) => elsewhere(e).map((x): [Entry, string, string] => [x, 'status', off ? 'draft' : 'published']);
  /** On again, it is not switched off in the others either. */
  const turn = (e: Entry, on: boolean) => put([e, 'status', on ? 'published' : 'draft'], ...(on ? offToo(e, false) : []));
  const shownAs = (e: Entry): Shown => (value(e, 'status') === 'published' ? 'published' : elsewhere(e).some((x) => value(x, 'status') === 'draft') ? 'draftAll' : 'draft');
  const changed = Object.values(edits).filter((row) => Object.keys(row).some((k) => k !== 'order')).length;
  const dirty = Object.keys(edits).length > 0;
  useUnsaved(dirty);
  /** "5o" in a cell for a price or a number. */
  const wrong = (f: TypeField, v: string) => (f.type === 'money' || f.type === 'number') && typeof coerceField(f, v) === 'string';
  const save = async () => {
    if (!dirty || busy) return;
    if (box.current?.querySelector('[aria-invalid=true]') || Object.values(edits).some((row) => cols.some((f) => wrong(f, row[f.name] ?? '')))) { toMarked(box.current); return toast(t('refused.number'), 'bad'); }
    setBusy(true);
    const sent = Object.entries(edits);
    await run(async () => {
      const results = await batch(site.call, sent.map(([id, { title, status, order, ...cells }]) => ({ cmd: 'entries.update', input: {
        id, ifUpdatedAt: load.data!.find((x) => x.id === id)!.updatedAt, ...(title !== undefined ? { title } : {}), ...(status !== undefined ? { status } : {}), ...(order !== undefined ? { order: Number(order) } : {}),
        ...(Object.keys(cells).length ? { fields: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, coerceField(type.fields.find((f) => f.name === k)!, v)])) } : {}) } })));
      // Read before the typed cells go: in between, each would show its old value again.
      const fresh = await allEntries(site.call, type.id).catch(() => undefined);
      if (fresh) load.set(fresh); else load.reload();
      // What was typed while it was saved stays, and so does what the server refused.
      setTyped((now) => {
        const next = { ...now };
        sent.forEach(([id, row], i) => {
          if (!results[i]?.ok) return;
          const rest = Object.fromEntries(Object.entries(now[id] ?? {}).filter(([k, v]) => v !== row[k]));
          if (Object.keys(rest).length) next[id] = rest; else delete next[id];
        });
        return next;
      });
      const at = results.findIndex((r) => !r.ok), bad = results[at];
      if (!bad || bad.ok) return toast(t('list.saved'));
      const name = load.data!.find((x) => x.id === sent[at]![0])!.title;
      const e = new ApiError(bad.error);
      refusal(e, e.code === 'entry_changed' ? t('list.meanwhile', { name }) : t('common.pair', { label: name, value: told(e, t, Object.fromEntries(type.fields.map((f) => [`fields.${f.name}`, f.label]))) }));
    }, '');
    setBusy(false);
  };
  useSaveKey(() => void save());
  const forget = (e: Entry) => { put(...offToo(e, false)); setTyped(({ [e.id]: _, ...rest }) => rest); };
  const del = async (e: Entry) => {
    if (!(await erase(['entries.delete', { id: e.id }], { goes: [`entry:${e.id}`], name: e.title, ask: t('items.confirmDelete', { title: e.title }) }))) return;
    toast(t('items.deleted'));
    setOpen(undefined);
    forget(e);
    load.reload();
  };
  const step = (e: Entry, by: -1 | 1) => {
    const list = entries.map((x) => ({ id: x.id, order: Number(value(x, 'order')) }));
    const from = list.findIndex((x) => x.id === e.id);
    list.splice(from + by, 0, ...list.splice(from, 1));
    put(...Object.entries(place(list, from + by)).map(([id, order]): [Entry, string, string] => [entries.find((x) => x.id === id)!, 'order', String(order)]));
  };
  /** The entries of the other languages, as hidden copies that wait for their translation. */
  const copyHere = async () => {
    setBusy(true);
    await run(async () => {
      const results = await batch(site.call, missing.map((e) => ({ cmd: 'entries.create', input: { type: type.id, locale: site.locale, title: e.title, status: 'draft', fields: e.fields, order: e.order, translationOf: e.id, ...(e.date ? { date: e.date } : {}) } })));
      load.reload();
      const bad = results.find((r) => !r.ok);
      if (bad && !bad.ok) throw new ApiError(bad.error);
      toast(t('list.copied'));
    }, '');
    setBusy(false);
  };
  /** Enter and the arrows go up and down a column, like in a spreadsheet. */
  const move = (ev: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const by = ev.key === 'Enter' || ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    ev.preventDefault();
    const col = [...box.current!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[data-col="${ev.currentTarget.dataset.col}"]`)];
    const to = col[col.indexOf(ev.currentTarget) + by];
    to?.focus(); to?.select();
  };
  const find = q.trim().toLowerCase();
  const shown = tree.filter(({ entry: e }) => !find || (e.title + ' ' + Object.values(e.fields).join(' ')).toLowerCase().includes(find));
  const priced = money ? shown.map((x) => x.entry).filter((e) => Number(stored(e, money.name)) > 0) : [];
  const cents = priced.some((e) => Number(stored(e, money!.name)) % 1);
  const many = (by: number, how: 'percent' | 'amount') => put(...priced.map((e): [Entry, string, string] => {
    const was = Number(stored(e, money!.name)), to = Math.max(0, how === 'percent' ? was * (1 + by / 100) : was + by);
    return [e, money!.name, String(cents ? Math.round(to * 100) / 100 : Math.round(to))];
  }));
  const sign = useMemo(() => new Intl.NumberFormat(lang, { style: 'currency', currency: (site.info?.settings.currency as string) || 'USD', currencyDisplay: 'narrowSymbol' }).formatToParts(1), [lang, site.info]);
  const before = sign.findIndex((x) => x.type === 'currency') < sign.findIndex((x) => x.type === 'integer');
  const cur = sign.find((x) => x.type === 'currency')?.value;
  const cell = (e: Entry, f: (typeof cols)[number]) => {
    const v = value(e, f.name), moved = v !== stored(e, f.name);
    const was = f.type === 'money' ? String(liveOf(e, f.name) ?? (moved ? stored(e, f.name) : '')) : '';
    const common = { 'aria-invalid': wrong(f, v) || undefined, 'data-col': f.name, 'aria-label': t('common.pair', { label: f.label, value: e.title }), readOnly: !can, value: v, onKeyDown: move, onChange: (x: { target: { value: string } }) => put([e, f.name, x.target.value]) };
    return (
      <td key={f.name} className={columnOf(f) + (moved ? ' moved' : '')}>
        {f.type === 'select' ? <select className="cell" aria-label={common['aria-label']} disabled={!can} value={v} onChange={common.onChange}><option value="">–</option>{f.options?.map((o) => <option key={o.slug} value={o.slug}>{loc(o.name, site.locale)}</option>)}</select>
          : f.type === 'money' ? <span className="priced"><small className="was">{was && was !== v ? <><span className="vh">{t('list.was', { value: '' })}</span><del title={isLive(e) ? t('list.visitors') : undefined}>{fmt.money(Number(was))}</del></> : null}</small><label className={'cell money' + (before ? '' : ' after')}><i>{cur}</i><PriceInput className="bare" {...common} onChange={(x) => put([e, f.name, x])} onFocus={(x) => x.target.select()} /></label></span>
          : f.type === 'text' ? <textarea className="cell" rows={1} {...common} onChange={(x) => put([e, f.name, oneLine(x.target.value)])} />
          : f.type === 'date' ? <DateInput {...common} className="cell" />
          : <input className="cell" inputMode={f.type === 'number' ? 'decimal' : undefined} {...common} />}
      </td>
    );
  };
  if (load.error) return <ErrorBox error={load.error} onRetry={load.reload} />;
  if (!load.data) return <Loading />;
  const page = type.usedOn?.find((x) => x.path && x.locale === site.locale);
  const canNew = s.can('entries.create');
  const add = canNew && <Btn kind="pri" icon="plus" onClick={() => setOpen('')}>{t('list.new')}</Btn>;
  const row = open ? entries.find((e) => e.id === open) : undefined;
  return (
    <div className="with-side">
      <div className="main-c">
        <PageHead title={type.kind ? t('nav.blog') : <><Tile kind="item" icon={listIcon(type)} size={40} />{type.name}</>} sub={type.kind ? t('blog.sub') : entries.length > 0 && t(money ? 'list.prices' : 'home.records', { n: entries.length })}
          actions={entries.length > 0 && <>{can && priced.length > 1 && <Drop className="btn" label={<><Icon name="sliders" size={17} />{t('list.many')}</>}>{(close) => <Many cur={cur ?? ''} n={priced.length} cents={cents} onGo={(...x) => { many(...x); close(); }} />}</Drop>}{add}</>} />
        {type.kind && <BlogTabs on={type.id} />}
        {missing.length > 0 && <div className="note"><Icon name="globe" /><span className="grow">{t('list.missing', { n: missing.length })}</span>{canNew && <Btn small busy={busy} onClick={copyHere}>{t('list.copyHere')}</Btn>}</div>}
        {entries.length > 12 && <label className="find-in"><Icon name="search" size={16} /><input type="search" value={q} placeholder={t('list.find')} aria-label={t('list.find')} onChange={(e) => setQ(e.target.value)} /></label>}
        {!entries.length ? <div className="box nothing"><Drawing of="harbour" /><p>{t('list.empty')}</p>{add}</div> : !shown.length ? <p className="box nothing">{t('palette.none')}</p> : (
          <div ref={box} className="box">
            <table className="tbl sheet-t">
              <thead><tr>{image && <th className="c-pic"><span className="vh">{image.label}</span></th>}<th>{t('list.name')}</th>{cols.map((f) => <th key={f.name} className={columnOf(f)}>{f.label}</th>)}<th className="c-on">{t('list.shown')}</th><th className="c-more"><span className="vh">{t('req.more')}</span></th></tr></thead>
              <tbody>{shown.slice(0, max).map(({ entry: e, depth }) => {
                const on = value(e, 'status') === 'published';
                const pic = image && e.fields[image.name];
                const at = entries.indexOf(e), still = on || !can ? [] : elsewhere(e);
                return (<Fragment key={e.id}>
                  <tr className={on ? '' : 'off'}>
                    {image && <td className="c-pic"><span className="thumb">{typeof pic === 'string' ? <img src={siteMedia(pic, site.slug)} alt="" loading="lazy" /> : <Icon name="image" size={16} />}</span></td>}
                    <td className={'c-title' + (edits[e.id]?.title !== undefined ? ' moved' : '')} style={depth && !find ? { paddingInlineStart: 4 + depth * 24 } : undefined}><textarea className="cell" rows={1} maxLength={200} data-col="title" aria-label={t('common.pair', { label: t('list.name'), value: e.title })} readOnly={!can} value={value(e, 'title')} onKeyDown={move} onChange={(x) => put([e, 'title', oneLine(x.target.value)])} />{!on && <span className="tag only-phone">{t('list.hidden')}</span>}{waits.length > 0 && <NotLive of={`entry:${e.id}`} />}</td>
                    {cols.map((f) => cell(e, f))}
                    <td className="c-on"><Switch on={on} disabled={!can} label={t('common.pair', { label: t('list.shown'), value: e.title })} onChange={(x) => turn(e, x)} /></td>
                    <td className="c-more"><Drop className="icon-btn" label={<><Icon name="dots" /><span className="vh">{t('list.moreOf', { name: e.title })}</span></>}>{(close) => <>
                      <button type="button" className="drop-i" onClick={() => { close(); setOpen(e.id); }}><Icon name={can ? 'edit' : 'eye'} size={17} />{t('list.openAll')}</button>
                      {can && <div className="only-phone"><button type="button" className="drop-i" onClick={() => { close(); turn(e, !on); }}><Icon name="eye" size={17} />{t(on ? 'sections.do.hide' : 'sections.do.show')}</button></div>}
                      {can && byHand && !find && <>
                        {at > 0 && <button type="button" className="drop-i" onClick={() => step(e, -1)}><Icon name="up" size={17} />{t('list.up')}</button>}
                        {at < entries.length - 1 && <button type="button" className="drop-i" onClick={() => step(e, 1)}><Icon name="down" size={17} />{t('list.down')}</button>}
                      </>}
                      {s.can('entries.delete') && <button type="button" className="drop-i bad" onClick={() => { close(); void del(e); }}><Icon name="trash" size={17} />{t('common.delete')}</button>}
                    </>}</Drop></td>
                  </tr>
                  {still.length > 0 && <tr className="elsewhere-r"><td colSpan={cols.length + (image ? 4 : 3)}><StillShown at={still} is={shownAs(e)} onChange={(x) => put(...offToo(e, x === 'draftAll'))} /></td></tr>}
                </Fragment>);
              })}</tbody>
            </table>
            {shown.length > max && <button type="button" className="more-rows" onClick={() => setMax((x) => x + STEP)}>{t('list.showMore', { n: Math.min(STEP, shown.length - max) })}</button>}
          </div>
        )}
        {dirty && <Saver text={changed ? t('list.changed', { n: changed }) : t('list.moved')} busy={busy} onDrop={() => setTyped({})} onSave={save} />}
      </div>
      {page?.path && entries.length > 0 && <aside className="side-c"><div className="look"><p className="look-h"><b>{t('list.onPage', { page: page.title })}</b><span>{t(dirty ? 'list.after' : 'list.draft')}</span></p><SitePicture path={page.path} width={390} ratio={0.56} version={read.current.nr} as={page.status === 'draft' ? undefined : 'visitor'} /></div></aside>}
      {open !== undefined && (row || !open) && <RecordForm type={type} entry={row} all={entries} typed={row && edits[row.id] && { ...row, title: value(row, 'title'), fields: { ...row.fields, ...Object.fromEntries(cols.map((f) => [f.name, value(row, f.name)])) } }}
        elsewhere={row ? elsewhere(row) : []} shown={row && shownAs(row)}
        onClose={() => setOpen(undefined)} onDone={() => { if (row) forget(row); setOpen(undefined); load.reload(); }} onDelete={row && s.can('entries.delete') ? () => void del(row) : undefined} />}
    </div>
  );
}

function Many({ cur, n, cents, onGo }: { cur: string; n: number; cents: boolean; onGo: (by: number, how: 'percent' | 'amount') => void }) {
  const t = useT();
  const [by, setBy] = useState('5');
  const [how, setHow] = useState<'percent' | 'amount'>('percent');
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.select(), []);
  return (
    <form className="many" onSubmit={(e) => { e.preventDefault(); onGo(Number(by.replace(',', '.')) || 0, how); }}>
      <b>{t('list.manyTitle', { n })}</b>
      <div className="row"><input ref={first} className="inp" inputMode="decimal" aria-label={t('list.manyBy')} value={by} onChange={(e) => setBy(e.target.value)} /><div className="seg" role="group">{(['percent', 'amount'] as const).map((x) => <button key={x} type="button" className={how === x ? 'on' : ''} aria-pressed={how === x} onClick={() => setHow(x)}>{x === 'percent' ? '%' : cur}</button>)}</div></div>
      <p className="hint">{t(cents ? 'list.manyCents' : 'list.manyHint')}</p>
      <Btn kind="pri" type="submit">{t('list.manyGo')}</Btn>
    </form>
  );
}
