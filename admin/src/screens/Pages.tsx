// The pages of the website as they lie under each other: what each one is called, whether visitors see it, who worked on it last and in which
// languages it is there.
import { useMemo, useState } from 'react';
import { openPreview, previewUrl } from '../lib/api';
import { useSiteFmt } from '../lib/fmt';
import { langName } from '../lib/langs';
import { useLiveMaybe } from '../lib/live';
import { isAbout } from '../lib/log';
import { pageTree, type PageRow } from '../lib/pageTree';
import { goSaved, siteHref } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { useI18n } from '../i18n';
import { Btn, Empty, ErrorBox, Icon, Loading, PageHead, Tag, useAction, useConfirm, useLoad } from '../ui/kit';
import { Drawing, Drop, NotLive, SideLook, Tile, usePointed, useWho } from '../ui/parts';
import { useUndoBar } from '../ui/UndoBar';
import { CreatePage, TranslatePage } from './PageDialogs';
import type { PageSummary } from './shared';
import './Pages.css';

type Pick = 'all' | 'waits' | 'drafts';
/** So long the list says who changed a page; later it tells nobody anything. */
const NEWS = 7 * 864e5;

export default function Pages() {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const confirm = useConfirm();
  const live = useLiveMaybe();
  const fmt = useSiteFmt();
  const who = useWho();
  const { locales } = site.info!.settings;
  const list = useLoad(() => site.call<{ pages: PageSummary[] }>('pages.list'), [site.slug]);
  const { offer, bar } = useUndoBar(list.reload);
  const [creating, setCreating] = useState<{ under?: PageSummary }>();
  const [translating, setTranslating] = useState<{ page: PageSummary; locale: string }>();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<Pick>('all');
  const [look, pointed] = usePointed<PageSummary>();

  const pages = list.data?.pages;
  const tree = useMemo(() => pageTree(pages ?? [], locales, site.locale), [pages, locales, site.locale]);
  const flat = useMemo(() => { const out: PageRow[] = []; const walk = (rows: PageRow[]) => rows.forEach((r) => { out.push(r); walk(r.under); }); walk(tree); return out; }, [tree]);
  /** What of a page is not live yet: the page itself or a section on it. Before the first publish that is everything, and the bar at the top says it. */
  const changeOf = (p: PageSummary) => (live?.pending?.live ? live.changes : []).find((c) => isAbout(c, `page:${p.id}`) || c.on === `page:${p.id}` || (c.key.startsWith('section:') && p.sections.includes(c.key.slice(8))));
  const last = (p: PageSummary) => live?.revisions.find((r) => (r.entity === 'page' && r.entityId === p.id) || (r.entity === 'section' && p.sections.includes(r.entityId)));
  const is: Record<Pick, (p: PageSummary) => boolean> = { all: () => true, waits: (p) => !!changeOf(p), drafts: (p) => p.status === 'draft' };
  const has = (r: PageRow, x: Pick) => Object.values(r.byLocale).some((p) => p && is[x](p));
  const words = q.trim().toLowerCase();
  const found = flat.filter((r) => has(r, pick) && (!words || Object.values(r.byLocale).some((p) => p && `${p.title} ${p.path ?? ''} ${p.id}`.toLowerCase().includes(words))));
  const listed = !words && pick === 'all';
  const seen = (look && pages?.find((p) => p.id === look.id)) ?? found[0]?.page;

  const del = async (r: PageRow) => {
    const { page: p, under } = r;
    if (!(await confirm(under.length ? t('pages.confirmDeleteOver', { title: p.title, n: under.length }) : t('pages.confirmDelete', { title: p.title }), { danger: true, ok: t('common.delete') }))) return;
    if (!(await run(() => site.call('pages.delete', { id: p.id }), ''))) return;
    list.reload();
    offer(t('pages.deletedOf', { title: p.title }));
  };
  const line = (r: PageRow) => {
    const { page: p } = r;
    const [change, rev] = [changeOf(p), last(p)];
    const others = locales.filter((l) => l !== p.locale);
    return (
      <div className="pg" {...pointed(p)}>
        <Tile kind="page" icon={p.slug || p.parent ? 'page' : 'home'} size={34} />
        <div className="grow">
          <div className="row wrap"><a className="pg-t whole" href={siteHref(site.slug, 'pages', p.id)}>{p.title}</a>{p.locale !== site.locale && <Tag>{t('pages.onlyIn', { language: langName(p.locale, lang) })}</Tag>}{p.status === 'draft' && <Tag>{t('status.draft')}</Tag>}{change && <NotLive of={change.key} />}</div>
          <p className="sub row wrap pg-s"><span className="wrap-any">{p.path ?? t('view.none')}</span>{rev && (change || Date.now() - Date.parse(rev.at) < NEWS) && <span>{t('pages.lastBy', { who: who(rev.who), when: fmt.relative(rev.at) })}</span>}</p>
        </div>
        {others.length > 0 && <span className="row wrap pg-l">{others.map((l) => {
          const o = r.byLocale[l];
          const name = langName(l, lang);
          return o ? <a key={l} className={o.status === 'draft' ? 'draft' : ''} href={siteHref(site.slug, 'pages', o.id)} title={t(o.status === 'draft' ? 'pages.inDraft' : 'pages.in', { language: name })} aria-label={t('pages.openIn', { title: p.title, language: name })}>{l.toUpperCase()}</a>
            : s.can('pages.translate') ? <button key={l} type="button" title={t('pages.lacks', { language: name })} aria-label={t('pages.translateTo', { title: p.title, language: name })} onClick={() => setTranslating({ page: p, locale: l })}><Icon name="plus" size={12} />{l.toUpperCase()}</button> : <span key={l} title={t('pages.lacks', { language: name })}>{l.toUpperCase()}</span>;
        })}</span>}
        <Drop className="icon-btn" label={<><Icon name="dots" /><span className="vh">{t('sections.more', { name: p.title })}</span></>}>{(close) => <>
          <a className="drop-i" href={siteHref(site.slug, 'pages', p.id)}><Icon name="edit" size={17} />{t('common.edit')}</a>
          {p.path && <a className="drop-i" href={previewUrl(p.path, site.slug)} target="_blank" rel="noopener noreferrer" onClick={() => { close(); void openPreview(site.slug); }}><Icon name="ext" size={17} />{t('view.tab')}</a>}
          {s.can('pages.create') && p.slug && <button type="button" className="drop-i" onClick={() => { close(); setCreating({ under: p }); }}><Icon name="plus" size={17} />{t('pages.newBelow')}</button>}
          {s.can('pages.delete') && <button type="button" className="drop-i bad" onClick={() => { close(); void del(r); }}><Icon name="trash" size={17} />{t('common.delete')}</button>}
        </>}</Drop>
      </div>
    );
  };
  const branch = (rows: PageRow[]) => <ul className="pgs">{rows.map((r) => <li key={r.group}>{line(r)}{listed && r.under.length > 0 && branch(r.under)}</li>)}</ul>;
  const add = s.can('pages.create') && <Btn kind="pri" icon="plus" onClick={() => setCreating({})}>{t('pages.new')}</Btn>;
  const done = (id: string) => { setCreating(undefined); setTranslating(undefined); goSaved(siteHref(site.slug, 'pages', id)); };
  return (
    <div className="with-side">
      <div className="main-c">
        <PageHead title={t('nav.pages')} sub={flat.length > 0 && t('pages.count', { n: flat.length })} actions={add} />
        {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !pages ? <Loading /> : !pages.length ? <div className="box nothing"><Drawing of="harbour" /><b>{t('pages.empty')}</b><p>{t('pages.emptyHint')}</p></div> : (
          <>
            {(flat.length > 5 || pick !== 'all') && <div className="row sift">
              <div className="picks" role="group" aria-label={t('common.status')}>{(['all', 'waits', 'drafts'] as const).filter((x) => x === 'all' || x === pick || flat.some((r) => has(r, x))).map((x) => <button key={x} type="button" className={pick === x ? 'on' : ''} aria-pressed={pick === x} onClick={() => setPick(x)}>{t('pages.pick.' + x)} <span>{flat.filter((r) => has(r, x)).length}</span></button>)}</div>
              <label className="find-in"><Icon name="search" size={16} /><input type="search" value={q} placeholder={t('pages.find')} aria-label={t('pages.find')} onChange={(e) => setQ(e.target.value)} /></label>
            </div>}
            <section className="box" aria-label={t('nav.pages')}>{listed ? branch(tree) : found.length ? branch(found) : <Empty icon="search" title={t('pages.nothing')} action={<Btn onClick={() => { setQ(''); setPick('all'); }}>{t('pages.showAll')}</Btn>} />}</section>
          </>
        )}
        {bar}
      </div>
      {seen?.path && <SideLook of={{ ...seen, path: seen.path }} />}
      {creating && <CreatePage under={creating.under} onClose={() => setCreating(undefined)} onDone={done} />}
      {translating && <TranslatePage {...translating} onClose={() => setTranslating(undefined)} onDone={done} />}
    </div>
  );
}
