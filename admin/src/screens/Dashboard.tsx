// Dashboard: live snapshot, unpublished draft changes, validation, new leads, recent journal, quick links.
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { siteHref } from '../lib/router';
import { useT } from '../i18n';
import { Card, Empty, ErrorBox, Icon, Loading, PageHead, Tag, useLoad } from '../ui/kit';
import { actorName, articleTypes, type JournalEntry } from './shared';

interface Snapshot { id: number; createdAt: string; actor: string; message: string; published: boolean }
interface Revision { id: number; at: string; actor: string; entity: string; entityId: string; change: string }
interface Lead { id: string; form: string; createdAt: string; status?: string }

export function Dashboard() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const info = site.info!;
  const data = useLoad(async () => {
    const opt = <T,>(cmd: string, input: Record<string, unknown>, fb: T): Promise<T> => (s.can(cmd) ? site.call<T>(cmd, input).catch(() => fb) : Promise.resolve(fb));
    const [hist, revs, journal, leads, report] = await Promise.all([
      opt<{ live: number | null; snapshots: Snapshot[] }>('history.list', { limit: 1 }, { live: null, snapshots: [] }),
      opt<{ revisions: Revision[] }>('revisions.list', { limit: 200 }, { revisions: [] }),
      opt<{ entries: JournalEntry[] }>('journal.list', { limit: 8 }, { entries: [] }),
      // Servers with lead statuses count "new" exactly; older ones count the last 7 days of one page.
      opt<{ leads: Lead[]; total?: number } | null>('leads.list', { status: 'new', limit: 1 }, null).then((r) => r ?? opt<{ leads: Lead[]; total?: number }>('leads.list', { limit: 200 }, { leads: [] })),
      opt<{ ok: boolean; errors: unknown[]; warnings: unknown[] } | null>('validate', {}, null),
    ]);
    const live = hist.snapshots.find((x) => x.published) ?? hist.snapshots[0];
    const since = live ? Date.parse(live.createdAt) : 0;
    const changes = revs.revisions.filter((r) => Date.parse(r.at) > since).length;
    const weekAgo = Date.now() - 7 * 86400_000;
    const statusAware = leads.total !== undefined;
    const newLeads = statusAware ? leads.total! : leads.leads.filter((l) => Date.parse(l.createdAt) > weekAgo).length;
    return { live, changes, changesCapped: revs.revisions.length >= 200 && changes >= 200, journal: journal.entries, newLeads, statusAware, report };
  }, [site.slug]);
  const origin = info.domains[0] ? `https://${info.domains[0]}` : location.origin;
  return (
    <>
      <PageHead title={info.settings.name} sub={<>{info.domains.length ? info.domains.join(' · ') : t('dash.noDomain')}</>}
        actions={<a className="btn" href={origin + '/'} target="_blank" rel="noopener"><Icon name="ext" size={16} />{t('dash.viewSite')}</a>} />
      {data.error ? <ErrorBox error={data.error} onRetry={data.reload} /> : !data.data ? <Loading /> : (
        <>
          <div className="grid g4">
            <a className="card kpi" href={siteHref(site.slug, 'publish')}>
              <span className="l">{t('dash.live')}</span>
              <span className="v">{data.data.live ? `#${data.data.live.id}` : '—'}</span>
              <span className="d">{data.data.live ? fmt.relative(data.data.live.createdAt) : t('dash.neverPublished')}</span>
            </a>
            <a className="card kpi" href={siteHref(site.slug, 'publish')}>
              <span className="l">{t('dash.draftChanges')}</span>
              <span className="v">{fmt.number(data.data.changes)}{data.data.changesCapped ? '+' : ''}</span>
              <span className="d">{data.data.changes ? <Tag kind="warn">{t('dash.unpublished')}</Tag> : <Tag kind="ok">{t('dash.upToDate')}</Tag>}</span>
            </a>
            <a className="card kpi" href={siteHref(site.slug, 'publish')}>
              <span className="l">{t('dash.validation')}</span>
              <span className="v">{data.data.report ? fmt.number(data.data.report.errors.length) : '—'}</span>
              <span className="d">{data.data.report ? (data.data.report.ok ? <Tag kind="ok">▲ {t('dash.readyToPublish')}</Tag> : <Tag kind="bad">▼ {t('dash.errors')}</Tag>) : ''} {data.data.report && data.data.report.warnings.length ? <Tag kind="warn">⚠ {data.data.report.warnings.length}</Tag> : null}</span>
            </a>
            <a className="card kpi" href={siteHref(site.slug, 'leads')}>
              <span className="l">{data.data.statusAware ? t('dash.newLeads') : t('dash.leads7d')}</span>
              <span className="v">{s.can('leads.list') ? fmt.number(data.data.newLeads) : '—'}</span>
              <span className="d">{t('dash.formsLeads')}</span>
            </a>
          </div>
          <div className="split">
            <Card title={t('dash.recent')} actions={<a href={siteHref(site.slug, 'agents')}>{t('common.viewAll')}</a>} pad={false}>
              {data.data.journal.length === 0 ? <Empty icon="bot" title={t('dash.noActivity')}>{t('dash.askAgent')}</Empty> : (
                <ul className="feed">
                  {data.data.journal.map((j) => (
                    <li key={j.id}>
                      <span className={'dot ' + (j.ok ? 'ok' : 'bad')} aria-hidden="true" />
                      <div className="grow"><b>{actorName(j.actor)}</b> <code>{j.command}</code> <span className="sub">· {j.via}</span>{!j.ok && j.error ? <Tag kind="bad">{j.error}</Tag> : null}</div>
                      <time className="sub" dateTime={j.at} title={fmt.date(j.at)}>{fmt.relative(j.at)}</time>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={t('dash.quick')}>
              <div className="quick">
                {s.can('site.update') && <a href={siteHref(site.slug, 'business')}><Icon name="store" />{t('dash.business')}</a>}
                <a href={siteHref(site.slug, 'pages')}><Icon name="page" />{t('nav.pages')}</a>
                {(articleTypes(site.types).length > 0 || s.can('blog.setup')) && <a href={siteHref(site.slug, 'blog')}><Icon name="news" />{articleTypes(site.types).length > 0 ? t('nav.blog') : t('blog.setUp')}</a>}
                <a href={siteHref(site.slug, 'design')}><Icon name="palette" />{t('nav.design')}</a>
                <a href={siteHref(site.slug, 'media')}><Icon name="image" />{t('nav.media')}</a>
                <a href={siteHref(site.slug, 'publish')}><Icon name="rocket" />{t('nav.publish')}</a>
                <a href={siteHref(site.slug, 'agents')}><Icon name="bot" />{t('agents.connect')}</a>
                <a href={siteHref(site.slug, 'settings')}><Icon name="gear" />{t('nav.settings')}</a>
              </div>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
