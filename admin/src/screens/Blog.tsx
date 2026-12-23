// Blog: the articles of the content language with status, date and categories, search, and the button that sets a blog up.
import { useState } from 'react';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { go, siteHref } from '../lib/router';
import { useT } from '../i18n';
import { Btn, Card, Empty, ErrorBox, Loading, PageHead, Tag, useAction, useConfirm, useLoad } from '../ui/kit';
import type { Pending } from '../ui/PendingList';
import { articleTypes, dayIn, refValues, type Entry, type ItemType } from './shared';

export default function Blog({ type: wanted }: { type?: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ path: string }[]>();
  if (!site.types) return <Loading />;
  const types = articleTypes(site.types);
  const type = types.find((x) => x.id === wanted) ?? types[0];
  const setUp = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setMade((await site.call<{ pages: { path: string }[] }>('blog.setup')).pages);
      site.reload();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const canWrite = !!type && s.can('entries.create');
  return (
    <>
      <PageHead title={t('nav.blog')} sub={t('blog.sub')} actions={canWrite && <a className="btn pri" href={siteHref(site.slug, 'blog', 'new') + `?type=${type.id}`}>{t('blog.new')}</a>} />
      {error ? <ErrorBox error={error} /> : null}
      {made && <div className="alert info" role="status"><span>{t('blog.made', { path: made[0]?.path ?? '/blog' })} <a href={siteHref(site.slug, 'menus')}>{t('nav.menus')}</a></span></div>}
      {!type ? (
        <Card><Empty icon="news" title={t('blog.none')} action={s.can('blog.setup') && <Btn kind="pri" icon="plus" busy={busy} onClick={setUp}>{t('blog.setUp')}</Btn>}>{s.can('blog.setup') ? t('blog.noneHint') : t('blog.noneScope')}</Empty></Card>
      ) : (
        <>
          {types.length > 1 && <div className="tabs" role="tablist">{types.map((x) => <a key={x.id} role="tab" aria-selected={x === type} className={x === type ? 'on' : ''} href={siteHref(site.slug, 'blog') + `?type=${x.id}`}>{x.name}</a>)}</div>}
          <Articles key={type.id + site.locale} type={type} types={site.types} />
        </>
      )}
    </>
  );
}

function Articles({ type, types }: { type: ItemType; types: ItemType[] }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const cats = type.fields.filter((f) => f.type === 'ref' && types.find((x) => x.id === f.to)?.kind === 'category');
  const data = useLoad(async () => {
    const list = (id: string, locale?: string) => site.call<{ entries: Entry[] }>('entries.list', { type: id, limit: 1000, ...(locale ? { locale } : {}) }).then((r) => r.entries);
    const [articles, pending, ...named] = await Promise.all([
      list(type.id, site.locale),
      site.call<Pending>('publish.pending').catch(() => null),
      ...[...new Set(cats.map((f) => f.to!))].map((id) => list(id, site.locale)),
    ]);
    const waiting = new Set([...(pending?.added ?? []), ...(pending?.changed ?? [])].filter((r) => r.kind === 'entry').map((r) => r.id));
    return { articles: articles.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.title.localeCompare(b.title)), waiting, names: new Map(named.flat().map((e) => [e.group, e.title])) };
  }, [site.slug, type.id, site.locale]);
  const catsOf = (e: Entry) => cats.flatMap((f) => refValues(e.fields[f.name])).flatMap((g) => data.data?.names.get(g) ?? []);
  const del = async (e: Entry) => {
    if (!(await confirm(t('items.confirmDelete', { title: e.title }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('entries.delete', { id: e.id }), t('items.deleted'))) data.reload();
  };
  if (data.error) return <ErrorBox error={data.error} onRetry={data.reload} />;
  if (!data.data) return <Loading />;
  const needle = q.trim().toLowerCase();
  const shown = data.data.articles.filter((e) => !needle || [e.title, e.slug, String(e.fields.summary ?? ''), ...catsOf(e)].join('\n').toLowerCase().includes(needle));
  return (
    <>
      {data.data.articles.length > 0 && <input className="inp sm filter" type="search" placeholder={t('blog.search')} aria-label={t('blog.search')} value={q} onChange={(e) => setQ(e.target.value)} />}
      <Card title={<>{t('blog.articles')} <span className="sub">· {site.locale.toUpperCase()}</span></>} pad={false}>
        {data.data.articles.length === 0 ? <Empty icon="news" title={t('blog.empty')} action={s.can('entries.create') && <Btn icon="edit" onClick={() => go(siteHref(site.slug, 'blog', 'new') + `?type=${type.id}`)}>{t('blog.writeFirst')}</Btn>}>{t('blog.emptyHint')}</Empty>
          : shown.length === 0 ? <Empty icon="search" title={t('palette.none')} /> : (
            <div className="tbl-wrap">
              <table className="tbl fold">
                <thead><tr><th>{t('items.title')}</th><th>{t('common.status')}</th><th>{t('blog.date')}</th><th>{t('blog.categories')}</th><th /></tr></thead>
                <tbody>
                  {shown.map((e) => (
                    <tr key={e.id}>
                      <td><a href={siteHref(site.slug, 'blog', 'edit', e.id)}><b>{e.title}</b></a>{e.path && <div className="sub mono">{e.path}</div>}</td>
                      <td><Tag kind={e.status === 'published' ? 'ok' : 'mute'}>{t('status.' + e.status)}</Tag> {data.data!.waiting.has(e.id) && <Tag kind="warn">{t('blog.waiting')}</Tag>}</td>
                      <td className="nowrap">{e.date ? fmt.day(dayIn(e.date, site.info!.settings.timezone)) : '—'}</td>
                      <td>{catsOf(e).join(', ') || '—'}</td>
                      <td className="num">{s.can('entries.delete') && <Btn small kind="ghost" icon="trash" aria-label={t('common.delete') + ' ' + e.title} onClick={() => del(e)} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </>
  );
}
