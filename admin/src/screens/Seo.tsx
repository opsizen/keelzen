// SEO: site defaults (title template, share image, noindex) and a per-page overview with quick fixes for title/description.
import { useEffect, useState } from 'react';
import { useSession, useSite } from '../lib/session';
import { siteHref } from '../lib/router';
import { useT } from '../i18n';
import { Btn, Card, ErrorBox, Field, FieldGroup, Loading, PageHead, Tag, useAction, useLoad } from '../ui/kit';
import { PictureInput } from '../ui/Pictures';
import type { PageSummary } from './shared';
import { SHARE_TYPES } from '../../../src/core/media';

interface PageSeo extends PageSummary { seo: { title?: string; description?: string; noindex?: boolean } }

export default function Seo() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const seoDefaults = (site.info!.settings.seo ?? {}) as { titleTemplate?: string; image?: string; noindex?: boolean };
  const [d, setD] = useState({ titleTemplate: seoDefaults.titleTemplate ?? '%s | %site', image: seoDefaults.image ?? '', noindex: !!seoDefaults.noindex });
  useEffect(() => setD({ titleTemplate: seoDefaults.titleTemplate ?? '%s | %site', image: seoDefaults.image ?? '', noindex: !!seoDefaults.noindex }), [site.info]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = useLoad(async () => {
    const list = await site.call<{ pages: PageSummary[] }>('pages.list', { locale: site.locale });
    // pages.list has no SEO fields: read each page (sites have tens of pages, not thousands).
    return Promise.all(list.pages.map((p) => site.call<PageSeo>('pages.get', { id: p.id })));
  }, [site.slug, site.locale]);
  const saveDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run(() => site.call('site.update', { patch: { seo: { titleTemplate: d.titleTemplate, image: d.image || null, noindex: d.noindex } } }))) site.reload();
  };
  return (
    <>
      <PageHead title={t('nav.seo')} sub={t('seo.sub')} />
      <Card title={t('seo.defaults')}>
        <form className="form" onSubmit={saveDefaults}>
          <fieldset disabled={!s.can('site.update')}>
            <div className="grid g2">
              <Field label={t('seo.titleTemplate')} hint={t('seo.titleTemplateHint')}><input className="inp mono" value={d.titleTemplate} onChange={(e) => setD({ ...d, titleTemplate: e.target.value })} /></Field>
              <FieldGroup label={t('seo.image')} hint={t('seo.siteImageHint')}><PictureInput url types={SHARE_TYPES} label={t('seo.image')} readOnly={!s.can('site.update')} value={d.image} onChange={(image) => setD((x) => ({ ...x, image }))} /></FieldGroup>
            </div>
            <label className="check"><input type="checkbox" checked={d.noindex} onChange={(e) => setD({ ...d, noindex: e.target.checked })} />{t('seo.siteNoindex')}</label>
            <div className="row"><Btn kind="pri" type="submit">{t('common.save')}</Btn></div>
          </fieldset>
        </form>
      </Card>
      <Card title={t('seo.pages', { locale: site.locale.toUpperCase() })} pad={false}>
        {pages.error ? <ErrorBox error={pages.error} onRetry={pages.reload} /> : !pages.data ? <Loading /> : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>{t('pages.title')}</th><th>{t('seo.description')}</th><th>{t('common.status')}</th></tr></thead>
              <tbody>
                {pages.data.map((p) => {
                  const len = p.seo.description?.length ?? 0;
                  return (
                    <tr key={p.id}>
                      <td><a href={siteHref(site.slug, 'pages', p.id)}><b>{p.seo.title || p.title}</b></a><div className="sub mono">{p.path}</div></td>
                      <td>{p.seo.description ? <span className="clamp2">{p.seo.description}</span> : <Tag kind="warn">⚠ {t('seo.noDescription')}</Tag>}</td>
                      <td>
                        {len > 0 && (len < 70 || len > 160) ? <Tag kind="warn">⚠ {len}</Tag> : len > 0 ? <Tag kind="ok">▲ {len}</Tag> : null}
                        {p.seo.noindex && <> <Tag kind="info">noindex</Tag></>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
