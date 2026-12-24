// Search engines: how every page looks in search results and as a shared link, what is missing, and the texts of many pages in one table.
import { useEffect, useMemo, useRef, useState } from 'react';
import { siteMedia, SHARE_TYPES } from '../../../src/core/media';
import { ApiError, hasScope } from '../lib/api';
import { useSaveKey, useSaveSettings, useTyped, useUnsaved } from '../lib/editing';
import { langName } from '../lib/langs';
import { useLiveMaybe, type Issue } from '../lib/live';
import { siteHref, useRoute } from '../lib/router';
import { headOf, isHome, lacksOf, placeOf, plainText, plainTitle, roomFor, seoOps, TEXT_MAX, TEXT_MIN, TITLE_MAX, titleBy, widthOf, withEdits, type Seo, type SeoEdits, type SeoField, type SeoLack, type SeoRow } from '../lib/seo';
import { useSession, useSite } from '../lib/session';
import { useI18n, useT } from '../i18n';
import { Btn, Empty, ErrorBox, Field, FieldGroup, Icon, Loading, PageHead, Saver, Switch, Tag, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { FormModal } from '../ui/FormModal';
import { NotLive, SidePanel, Tile } from '../ui/parts';
import { PictureInput } from '../ui/Pictures';
import { Serp } from '../ui/Serp';
import { liveUrl } from '../shell/Shell';
import { loc, type Entry, type Localized, type PageSummary } from './shared';
import './Seo.css';

type OpResult = { ok: true } | { ok: false; error: ConstructorParameters<typeof ApiError>[0] };
/** So many pages are read at a time: every one is a question to the server. */
const READ = 200, STEP = 50;
const PICKS = ['', 'noText', 'long', 'hidden'] as const;

/** Every page of the open language with its search texts. */
function useRows(max: number) {
  const site = useSite();
  return useLoad(async (): Promise<{ rows: SeoRow[]; total: number; sections: Map<string, string> }> => {
    const [pages, ...lists] = await Promise.all([
      site.call<{ pages: PageSummary[] }>('pages.list', { locale: site.locale }).then((r) => r.pages),
      ...(site.types ?? []).filter((x) => x.url).map((x) => site.call<{ entries: Entry[] }>('entries.list', { type: x.id, locale: site.locale, limit: 1000 }).then((r) => r.entries)),
    ]);
    const all = [...pages.map((p) => ({ kind: 'page' as const, x: p })), ...lists.flat().map((x) => ({ kind: 'entry' as const, x }))].filter(({ x }) => x.path);
    const rows: SeoRow[] = [];
    const todo = all.slice(0, max).map((x, i) => ({ ...x, i }));
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let one = todo.shift(); one; one = todo.shift()) {
        const { kind, x, i } = one;
        const r = await site.call<Entry>(kind === 'page' ? 'pages.get' : 'entries.get', { id: x.id });
        rows[i] = { key: `${kind}:${x.id}`, kind, id: x.id, title: r.title, path: x.path!, draft: r.status === 'draft', home: isHome(x.path!, site.locale), seo: (r.seo ?? {}) as Seo, updatedAt: r.updatedAt, ...(kind === 'entry' ? { type: r.type, summary: String(r.fields?.summary ?? ''), cover: String(r.fields?.cover ?? '') } : {}) };
      }
    }));
    return { rows, total: all.length, sections: new Map(pages.flatMap((p) => p.sections.map((id) => [id, p.id] as const))) };
  }, [site.slug, site.locale, site.types, max]);
}

export default function SeoScreen() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const live = useLiveMaybe();
  const run = useAction();
  const confirm = useConfirm();
  const { parts: [, , , asked] } = useRoute();
  const [read, setRead] = useState(READ);
  const load = useRows(read);
  const [edits, setEdits] = useState<SeoEdits>({});
  const [only, setOnly] = useState<'' | SeoLack>('');
  const [typed, setTyped] = useState('');
  const [max, setMax] = useState(STEP);
  const [active, setActive] = useState<string>();
  const [panel, setPanel] = useState(false);
  const [defaults, setDefaults] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const table = useRef<HTMLDivElement>(null);
  const st = site.info!.settings;
  const siteSeo = (st.seo ?? {}) as { image?: string; noindex?: boolean };
  const can = s.can('pages.update') && s.can('batch');
  const rows = useMemo(() => load.data?.rows ?? [], [load.data]);
  const n = Object.keys(edits).length;
  useUnsaved(n > 0);
  // Another language has other pages; the question about unsaved texts comes from the shell.
  useEffect(() => { setEdits({}); setActive(undefined); }, [site.locale]);
  const put = (r: SeoRow, field: SeoField, v: string | boolean) => setEdits((all) => {
    const row: Seo = { ...all[r.key], [field]: v };
    if ((r.seo[field] ?? '') === v || (!r.seo[field] && !v)) delete row[field];
    const { [r.key]: _, ...rest } = all;
    return Object.keys(row).length ? { ...rest, [r.key]: row } : rest;
  });
  const save = async () => {
    if (!n || busy) return;
    setBusy(true);
    await run(async () => {
      let [base, todo] = [rows, edits];
      for (;;) {
        const ops = seoOps(base, todo);
        const bad: { key: string; error: ConstructorParameters<typeof ApiError>[0] }[] = [];
        for (let i = 0; i < ops.length; i += 200) {
          const part = ops.slice(i, i + 200);
          const { results } = await site.call<{ results: OpResult[] }>('batch', { stopOnError: false, ops: part.map((x) => x.op) });
          results.forEach((r, k) => { if (!r.ok) bad.push({ key: part[k]!.key, error: r.error }); });
        }
        const left = Object.fromEntries(bad.map((b) => [b.key, todo[b.key]!]));
        setEdits(left);
        const other = bad.find((b) => !/^(page|entry)_changed$/.test(b.error.code));
        if (other) { load.reload(); throw new ApiError(other.error); }
        if (!bad.length) break;
        // Somebody saved these pages since. Where the search texts are still those of this table, nothing gets lost; else the person decides.
        const now = await Promise.all(bad.map(async ({ key }) => { const r = base.find((x) => x.key === key)!; const x = await site.call<Entry>(r.kind === 'page' ? 'pages.get' : 'entries.get', { id: r.id }); return { ...r, seo: (x.seo ?? {}) as Seo, updatedAt: x.updatedAt }; }));
        const lost = now.filter((r) => (Object.keys(left[r.key]!) as SeoField[]).some((k) => (r.seo[k] ?? '') !== (base.find((x) => x.key === r.key)!.seo[k] ?? '')));
        if (lost.length && !(await confirm(t('seo.clash', { pages: lost.map((r) => r.title) }), { danger: true, ok: t('common.overwrite') }))) { load.reload(); return; }
        [base, todo] = [now, left];
      }
      load.reload();
      setVersion((x) => x + 1);
    }, t('list.saved'));
    setBusy(false);
  };
  useSaveKey(() => void save());
  const lacks = useMemo(() => new Map(rows.map((r) => [r.key, lacksOf(r, withEdits(r, edits), st)])), [rows, edits, st]);
  // A row that was picked for what it lacked stays while somebody types in it.
  const [kept, setKept] = useState<Set<string>>();
  const pick = (x: '' | SeoLack) => { setOnly(x); setMax(STEP); setKept(x ? new Set(rows.filter((r) => lacks.get(r.key)!.includes(x)).map((r) => r.key)) : undefined); };
  const q = typed.trim().toLowerCase();
  const found = rows.filter((r) => (!kept || kept.has(r.key)) && (!q || `${r.title} ${r.path} ${r.seo.title ?? ''} ${r.seo.description ?? ''}`.toLowerCase().includes(q)));
  const shown = found.slice(0, max);
  const current = rows.find((r) => r.key === active) ?? rows.find((r) => r.id === asked) ?? shown[0];
  const count = (x: SeoLack) => rows.filter((r) => lacks.get(r.key)!.includes(x)).length;
  const show = (x: SeoLack) => { pick(x); requestAnimationFrame(() => { table.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); table.current?.querySelector<HTMLElement>(`tbody ${x === 'noText' ? '[data-col=description]' : '[data-col=title]'}`)?.focus({ preventScroll: true }); }); };
  /** Enter goes to the end of the same field of the next page, with Shift to the one before. */
  const next = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const col = [...table.current!.querySelectorAll<HTMLTextAreaElement>(`[data-col="${e.currentTarget.dataset.col}"]`)];
    const to = col[col.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1)];
    to?.focus();
    to?.setSelectionRange(to.value.length, to.value.length);
  };
  const cell = (r: SeoRow, field: 'title' | 'description', instead: string) => {
    const v = withEdits(r, edits)[field] ?? '', text = v || (field === 'title' ? instead : ''), len = widthOf(text);
    const off = field === 'title' ? len > TITLE_MAX : len > TEXT_MAX || (len > 0 && len < TEXT_MIN);
    return (
      <td className={'s-' + field + (edits[r.key]?.[field] !== undefined ? ' moved' : '')}>
        <textarea className="cell" rows={1} data-col={field} aria-label={t('common.pair', { label: t(field === 'title' ? 'seo.inTitle' : 'seo.inText'), value: r.title })} readOnly={!can} placeholder={instead || t('seo.writeHere')} value={v} onFocus={() => setActive(r.key)} onKeyDown={next} onChange={(e) => put(r, field, e.target.value.replace(/\s*\n\s*/g, ' '))} />
        {field === 'description' && !v && lacks.get(r.key)!.includes('noText') ? <span className="seo-m">{t(instead ? 'seo.noOwn' : 'seo.googlePicks')}</span> : off && <span className="seo-m">{t(field === 'title' ? 'seo.titleLong' : len > TEXT_MAX ? 'seo.textLong' : 'seo.textShort', roomFor(text, field === 'title' ? TITLE_MAX : TEXT_MAX))}</span>}
      </td>
    );
  };
  return (
    <>
      <PageHead title={t('nav.seo')} sub={t('seo.sub')} actions={<><NotLive of="settings" /><Btn icon="sliders" onClick={() => setDefaults(true)}>{t('seo.forAll')}</Btn></>} />
      {siteSeo.noindex && <div className="note warn" role="alert"><Icon name="warn" /><span>{t('seo.allHidden')}</span><Btn small onClick={() => setDefaults(true)}>{t('common.edit')}</Btn></div>}
      {load.error ? <ErrorBox error={load.error} onRetry={load.reload} /> : !load.data ? <Loading /> : (
        <div className="with-side">
          <div className="main-c">
            <Todo count={count} show={show} picture={!siteSeo.image && !!s.can('site.update') && hasScope(s.me.scopes, 'design') ? () => setDefaults(true) : undefined} warnings={live?.warnings ?? []} pageOf={(id) => load.data!.sections.get(id)} />
            <section className="box" ref={table}>
              <div className="box-h sift">
                <div className="picks" role="group" aria-label={t('common.status')}>{PICKS.filter((x) => !x || count(x) > 0 || only === x).map((x) => <button key={x} type="button" className={only === x ? 'on' : ''} aria-pressed={only === x} onClick={() => pick(x)}>{t('seo.only.' + (x || 'all'))}<span>{x ? count(x) : load.data!.total}</span></button>)}</div>
                {rows.length > 8 && <label className="find-in"><Icon name="search" size={16} /><input type="search" value={typed} placeholder={t('seo.find')} aria-label={t('seo.find')} onChange={(e) => { setTyped(e.target.value); setMax(STEP); }} /></label>}
              </div>
              {!shown.length ? <Empty icon={rows.length ? 'check' : 'page'} title={t(!rows.length ? 'seo.noPages' : q ? 'redirects.noMatch' : 'seo.allGood')} /> : (
                <table className="tbl seo-t">
                  <thead><tr><th>{t('seo.page')}</th><th>{t('seo.inTitle')}</th><th>{t('seo.inText')}</th><th className="s-on">{t('seo.shown')}</th></tr></thead>
                  <tbody>{shown.map((r) => {
                    const seo = withEdits(r, edits);
                    return (
                      <tr key={r.key} className={(current?.key === r.key ? 'on' : '') + (seo.noindex ? ' off' : '')} onClick={() => setActive(r.key)}>
                        <td className="s-page"><button type="button" onClick={() => { setActive(r.key); if (window.innerWidth <= 760) setPanel(true); }}><b>{r.title}</b><small>{r.path}</small></button><span className="row wrap">{r.draft && <Tag>{t('status.draft')}</Tag>}<NotLive of={r.key} />{lacks.get(r.key)!.map((x) => x !== 'hidden' && <span key={x} className="only-phone"><Tag kind="warn">{t('seo.only.' + x)}</Tag></span>)}</span></td>
                        {cell(r, 'title', plainTitle(r, st))}
                        {cell(r, 'description', plainText(r, st, site.locale))}
                        <td className="s-on"><Switch label={t('common.pair', { label: t('seo.shown'), value: r.title })} disabled={!can} on={!seo.noindex} onChange={(on) => put(r, 'noindex', !on)} /></td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              )}
              {found.length > max && <button type="button" className="more-rows" onClick={() => setMax((x) => x + STEP)}>{t('list.showMore', { n: Math.min(STEP, found.length - max) })}</button>}
              {found.length <= max && load.data.total > rows.length && <button type="button" className="more-rows" onClick={() => setRead((x) => x + READ)}>{t('list.showMore', { n: Math.min(READ, load.data.total - rows.length) })}</button>}
            </section>
            {n > 0 && <Saver text={t('seo.changed', { n })} busy={busy} onDrop={() => setEdits({})} onSave={save} />}
          </div>
          {current && <aside className="side-c no-phone"><One key={current.key} r={current} seo={withEdits(current, edits)} put={can ? put : undefined} version={version} /></aside>}
        </div>
      )}
      {panel && current && <SidePanel title={current.title} sub={current.path} onClose={() => setPanel(false)} footer={n > 0 && <Btn kind="pri" busy={busy} onClick={() => { void save(); setPanel(false); }}>{t('common.save')}</Btn>}><One r={current} seo={withEdits(current, edits)} put={can ? put : undefined} version={version} texts /></SidePanel>}
      {defaults && <Defaults example={rows.find((r) => !r.home)?.title ?? t('seo.example')} onClose={() => setDefaults(false)} />}
    </>
  );
}

/** What is missing, each line with the way to where it is filled in. */
function Todo({ count, show, picture, warnings, pageOf }: { count: (x: SeoLack) => number; show: (x: SeoLack) => void; picture?: () => void; warnings: Issue[]; pageOf: (section: string) => string | undefined }) {
  const t = useT();
  const site = useSite();
  const [noText, long] = [count('noText'), count('long')];
  const pictures = warnings.filter((w) => w.code === 'share_image_missing').length;
  const alt = warnings.filter((w) => w.code === 'img_no_alt');
  const rest = warnings.filter((w) => !/^(share_image_missing|description_missing|title_long|img_no_alt)$/.test(w.code));
  const groups = [...new Set(rest.map((w) => w.code))].map((code) => rest.filter((w) => w.code === code));
  const at = (w: Issue) => { const place = placeOf(w.where, pageOf); return place && siteHref(site.slug, ...place); };
  const line = (icon: string, text: string, why: string, act?: React.ReactNode) => <li><Tile kind="page" icon={icon} size={34} /><div className="grow"><b>{text}</b><span className="sub block">{why}</span></div>{act}</li>;
  if (!noText && !long && !pictures && !warnings.length) return null;
  return (
    <section className="box">
      <header className="box-h"><h2>{t('home.better')}</h2></header>
      <ul className="rows seo-do">
        {noText > 0 && line('edit', t('seo.noTextN', { n: noText }), t('seo.noTextWhy'), <Btn small onClick={() => show('noText')}>{t('seo.write')}</Btn>)}
        {long > 0 && line('search', t('seo.longN', { n: long }), t('seo.longWhy'), <Btn small onClick={() => show('long')}>{t('seo.look')}</Btn>)}
        {pictures > 0 && line('image', t('better.share_image_missing', { n: pictures }), t('better.share_image_missing.why'), picture && <Btn small onClick={picture}>{t('seo.onePicture')}</Btn>)}
        {alt.length > 0 && line('eye', t('better.img_no_alt', { n: alt.length }), t('better.img_no_alt.why'), at(alt[0]!) && <a className="btn sm" href={at(alt[0]!)}>{t('seo.look')}</a>)}
        {rest.length > 0 && (
          <li><details><summary>{t('better.other', { n: rest.length })}</summary>
            <ul className="seo-o">{groups.map((list) => <li key={list[0]!.code}><b>{list[0]!.message}</b>{list.length > 1 && <span className="sub">{t('seo.andMore', { n: list.length - 1 })}</span>}<span className="sub block">{list[0]!.fix}</span><span className="row wrap">{list.slice(0, 12).map((w, i) => (at(w) ? <a key={i} className="more" href={at(w)}>{w.where.replace(/^\w+:/, '')}</a> : null))}</span></li>)}</ul>
          </details></li>
        )}
      </ul>
    </section>
  );
}

/** One page as people meet it: in search results and as a link that somebody sent. `texts`: with the fields that stand in the table on a wide window. */
function One({ r, seo, put, version, texts }: { r: SeoRow; seo: Seo; put?: (r: SeoRow, field: SeoField, v: string | boolean) => void; version: number; texts?: boolean }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const st = site.info!.settings;
  const head = useLoad(() => (s.can('preview.render') ? site.call<{ html?: string }>('preview.render', { path: r.path, full: true }).then((x) => headOf(x.html ?? '')) : Promise.resolve(undefined)), [r.key, version, st]);
  const host = liveUrl(site.info?.domains ?? []).replace(/^https?:\/\/|\/$/g, '');
  const title = seo.title || plainTitle(r, st), text = seo.description || plainText(r, st, site.locale);
  const own = seo.image ?? '';
  // The page names its picture with the address of the website; a file of the site is shown from here, as the draft has it.
  const sent = own !== (r.seo.image ?? '') ? own : head.data?.image ?? '';
  const picture = siteMedia(sent.replace(/^https?:\/\/[^/]+(?=\/media\/)/, (x) => (own.startsWith(x) ? x : '')), site.slug);
  return (
    <>
      <figure className="look"><figcaption className="look-h"><b>{t('seo.google')}</b></figcaption>
        {seo.noindex ? <p className="box-b">{t('seo.notShown')}</p> : <Serp path={r.path} title={title} text={text || t('seo.googlePicks')} />}</figure>
      {texts && <div className="box box-b form">
        <Field label={t('seo.inTitle')} hint={t('seo.count', roomFor(title, TITLE_MAX))}><textarea className="inp grows" rows={1} readOnly={!put} placeholder={plainTitle(r, st)} value={seo.title ?? ''} onChange={(e) => put?.(r, 'title', e.target.value.replace(/\s*\n\s*/g, ' '))} /></Field>
        <Field label={t('seo.inText')} hint={t('seo.count', roomFor(seo.description ?? '', TEXT_MAX, site.locale))}><textarea className="inp grows" rows={3} readOnly={!put} placeholder={plainText(r, st, site.locale)} value={seo.description ?? ''} onChange={(e) => put?.(r, 'description', e.target.value.replace(/\s*\n\s*/g, ' '))} /></Field>
        <label className="check"><input type="checkbox" disabled={!put} checked={!seo.noindex} onChange={(e) => put?.(r, 'noindex', !e.target.checked)} />{t('seo.shown')}</label>
      </div>}
      <figure className="look"><figcaption className="look-h"><b>{t('seo.shared')}</b></figcaption>
        <div className="seo-s">{picture ? <img src={picture} alt="" /> : <span className="seo-n"><Icon name="image" size={26} />{t('seo.noPicture')}</span>}<div><small>{host}</small><b>{title}</b><p className="clamp">{text}</p></div></div></figure>
      <div className="box box-b form">
        <FieldGroup label={t('seo.picture')} hint={t('seo.pictureHint')}><PictureInput url types={SHARE_TYPES} label={t('seo.picture')} readOnly={!put} value={own} onChange={(v) => put?.(r, 'image', v)} /></FieldGroup>
        {r.kind === 'page' && <a className="more" href={siteHref(site.slug, 'pages', r.id)}>{t('seo.openPage')}</a>}
      </div>
    </>
  );
}

/** What counts for every page without texts and a picture of its own. */
function Defaults({ example, onClose }: { example: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const st = site.info!.settings;
  const seo = (st.seo ?? {}) as { titleTemplate?: string; image?: string; noindex?: boolean };
  const { form: f, set, dirty, clash, saved } = useTyped({ titleTemplate: seo.titleTemplate ?? '%s | %site', image: seo.image ?? '', noindex: !!seo.noindex, description: (st.description ?? '') as Localized });
  const update = useSaveSettings(clash);
  const [busy, setBusy] = useState(false);
  const can = hasScope(s.me.scopes, 'design');
  const many = st.locales.length > 1;
  const words = (text: string): Localized => (many ? { ...(typeof f.description === 'string' ? Object.fromEntries(st.locales.map((l) => [l, f.description as string])) : f.description), [site.locale]: text } : text);
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    const r = await run(() => update({ seo: { titleTemplate: f.titleTemplate.trim() || null, image: f.image || null, noindex: f.noindex }, description: Object.values(typeof f.description === 'string' ? [f.description] : f.description).some((x) => x.trim()) ? f.description : null }), '');
    setBusy(false);
    if (r) { saved(f); toast(t('common.saved')); site.reload(); onClose(); }
  };
  return (
    <FormModal dirty={dirty} title={t('seo.forAll')} onClose={onClose} footer={can && <Btn kind="pri" busy={busy} disabled={!dirty} onClick={() => save()}>{t('common.save')}</Btn>}>
      <form onSubmit={save}><fieldset disabled={!can}>
        <Field label={many ? t('seo.textAllIn', { locale: langName(site.locale, lang) }) : t('seo.textAll')} hint={t('seo.textAllHint')}><textarea className="inp grows" rows={3} value={loc(f.description, site.locale)} onChange={(e) => set({ description: words(e.target.value) })} /></Field>
        <FieldGroup label={t('seo.pictureAll')} hint={t('seo.pictureAllHint')}><PictureInput url types={SHARE_TYPES} label={t('seo.pictureAll')} readOnly={!can} value={f.image} onChange={(image) => set({ image })} /></FieldGroup>
        <Field label={t('seo.pattern')} hint={t('seo.patternHint', { title: titleBy(f.titleTemplate || '%s | %site', example, st.name) })}><input className="inp mono" value={f.titleTemplate} onChange={(e) => set({ titleTemplate: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={f.noindex} onChange={(e) => set({ noindex: e.target.checked })} />{t('seo.hideAll')}</label>
        <button type="submit" hidden />
      </fieldset></form>
    </FormModal>
  );
}
