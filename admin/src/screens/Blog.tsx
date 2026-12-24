// The articles of the blog in the language that is open, newest first, with the state of each; and the button that sets a blog up.
import { useState } from 'react';
import { siteMedia } from '../../../src/core/media';
import { useSiteFmt } from '../lib/fmt';
import { useLive } from '../lib/live';
import { isAbout } from '../lib/log';
import { allEntries, inOrder } from '../lib/records';
import { siteHref, useRoute } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { BlogTabs } from '../ui/BlogTabs';
import { Btn, ErrorBox, Icon, Loading, PageHead, Tag, useAction, useConfirm, useLoad } from '../ui/kit';
import { Drawing, Drop, NotLive, SideLook, usePointed } from '../ui/parts';
import { liveUrl } from '../shell/Shell';
import { articleTypes, dayIn, refValues, type Entry, type ItemType } from './shared';
import './Blog.css';

const STEP = 30;

export default function Blog({ type: wanted }: { type?: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const [made, setMade] = useState<string>();
  const types = articleTypes(site.types);
  const type = types.find((x) => x.id === wanted) ?? types[0];
  const write = type && s.can('entries.create') && <a className="btn pri" href={siteHref(site.slug, 'blog', 'new') + `?type=${type.id}`}><Icon name="edit" size={17} />{t('blog.new')}</a>;
  return (
    <>
      <PageHead title={t('nav.blog')} sub={t('blog.sub')} actions={write} />
      {made && <div className="note ok" role="status"><Icon name="check" /><span>{t('blog.made', { path: made })} <a href={siteHref(site.slug, 'menus')}>{t('nav.menus')}</a></span></div>}
      {!type ? <SetUp onMade={setMade} /> : <><BlogTabs on={type.id} /><Articles key={type.id + site.locale} type={type} types={site.types!} write={write} /></>}
    </>
  );
}

function SetUp({ onMade }: { onMade: (path: string) => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const [busy, setBusy] = useState(false);
  const may = s.can('blog.setup');
  const go = async () => {
    setBusy(true);
    const r = await run(() => site.call<{ pages: { path: string }[] }>('blog.setup'), '');
    setBusy(false);
    if (r) { onMade(r.pages[0]?.path ?? '/blog'); site.reload(); }
  };
  return <div className="box nothing"><Drawing of="ship" /><b>{t('blog.none')}</b><p>{t(may ? 'blog.noneHint' : 'blog.noneScope')}</p>{may && <Btn kind="pri" icon="plus" busy={busy} onClick={go}>{t('blog.setUp')}</Btn>}</div>;
}

type State = 'all' | 'published' | 'draft';

function Articles({ type, types, write }: { type: ItemType; types: ItemType[]; write: React.ReactNode }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const confirm = useConfirm();
  const live = useLive();
  const [q, setQ] = useState(useRoute().query.get('find') ?? '');
  const [state, setState] = useState<State>('all');
  const [max, setMax] = useState(STEP);
  const [look, pointed] = usePointed<Entry>();
  const refs = type.fields.filter((f) => f.type === 'ref' && f.to);
  const cover = type.fields.find((f) => f.type === 'image');
  const load = useLoad(async () => {
    const [articles = [], ...named] = await Promise.all([type.id, ...new Set(refs.map((f) => f.to!))].map((id) => allEntries(site.call, id)));
    const names = new Map<string, string>();
    for (const e of named.flat()) if (!names.has(e.group) || e.locale === site.locale) names.set(e.group, e.title);
    return { names, articles: inOrder(type, articles.filter((e) => e.locale === site.locale)) };
  }, [site.slug, type.id, site.locale]);
  if (load.error) return <ErrorBox error={load.error} onRetry={load.reload} />;
  if (!load.data) return <Loading />;
  const { articles, names } = load.data;
  /** Its categories, and who wrote it. */
  const of = (e: Entry) => refs.flatMap((f) => refValues(e.fields[f.name])).flatMap((g) => names.get(g) ?? []);
  const del = async (e: Entry) => {
    if (!(await confirm(t('items.confirmDelete', { title: e.title }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('entries.delete', { id: e.id }), t('items.deleted'))) load.reload();
  };
  if (!articles.length) return <div className="box nothing"><Drawing of="harbour" /><b>{t('blog.empty')}</b><p>{t('blog.emptyHint')}</p>{write}</div>;
  const count = (x: State) => (x === 'all' ? articles : articles.filter((e) => e.status === x)).length;
  const find = q.trim().toLowerCase();
  const shown = articles.filter((e) => (state === 'all' || e.status === state) && (!find || [e.title, String(e.fields.summary ?? ''), ...of(e)].join('\n').toLowerCase().includes(find)));
  const isLive = (e: Entry) => e.status === 'published' && e.path && live.live && !live.changes.some((c) => isAbout(c, `entry:${e.id}`) && c.act === 'added');
  const seen = articles.find((e) => e.id === look?.id) ?? shown[0];
  return (
    <div className="with-side">
      <div className="main-c">
        {(articles.length > 8 || count('draft') > 0) && (
          <div className="row sift">
            {count('draft') > 0 ? <div className="picks" role="group" aria-label={t('common.status')}>{(['all', 'published', 'draft'] as const).map((x) => <button key={x} type="button" className={x === state ? 'on' : ''} aria-pressed={x === state} onClick={() => setState(x)}>{t('blog.state.' + x)} <span>{fmt.number(count(x))}</span></button>)}</div> : <span />}
            {articles.length > 8 && <label className="find-in"><Icon name="search" size={16} /><input type="search" value={q} placeholder={t('blog.search')} aria-label={t('blog.search')} onChange={(e) => setQ(e.target.value)} /></label>}
          </div>
        )}
        <div className="box">
          {!shown.length ? <p className="nothing">{t('palette.none')}</p> : <ul className="rows arts">{shown.slice(0, max).map((e) => {
            const picture = cover && e.fields[cover.name];
            const href = siteHref(site.slug, 'blog', 'edit', e.id);
            return (
              <li key={e.id} {...pointed(e)}>
                <span className="thumb big">{typeof picture === 'string' && picture ? <img src={siteMedia(picture, site.slug)} alt="" loading="lazy" /> : <Icon name="news" />}</span>
                <a className="grow whole" href={href}><b className="clamp">{e.title}</b><span className="sub">{[e.date && fmt.day(dayIn(e.date, site.info!.settings.timezone)), ...of(e)].filter(Boolean).join(' · ')}</span></a>
                {e.status === 'draft' ? <Tag>{t('status.draft')}</Tag> : <NotLive of={`entry:${e.id}`} />}
                <Drop className="icon-btn" label={<><Icon name="dots" /><span className="vh">{t('list.moreOf', { name: e.title })}</span></>}>{(close) => <>
                  <a className="drop-i" href={href}><Icon name={s.can('entries.update') ? 'edit' : 'eye'} size={17} />{t('common.open')}</a>
                  {isLive(e) && <a className="drop-i" href={liveUrl(site.info!.domains, e.path!)} target="_blank" rel="noopener" onClick={close}><Icon name="ext" size={17} />{t('blog.view')}</a>}
                  {s.can('entries.delete') && <button type="button" className="drop-i bad" onClick={() => { close(); void del(e); }}><Icon name="trash" size={17} />{t('common.delete')}</button>}
                </>}</Drop>
              </li>
            );
          })}</ul>}
          {shown.length > max && <button type="button" className="more-rows" onClick={() => setMax((x) => x + STEP)}>{t('list.showMore', { n: Math.min(STEP, shown.length - max) })}</button>}
        </div>
      </div>
      {seen?.path && <SideLook of={{ ...seen, path: seen.path }} />}
    </div>
  );
}
