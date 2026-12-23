// Page editor: meta (title, slug, status, nav title), SEO (title, description, image, noindex), section order, live preview.
import { useRef, useState } from 'react';
import { saveOver, useTyped, useUnsaved } from '../lib/editing';
import { useSiteFmt } from '../lib/fmt';
import { useSession, useSite } from '../lib/session';
import { go, siteHref } from '../lib/router';
import { useT } from '../i18n';
import { Btn, Card, Empty, ErrorBox, Field, FieldGroup, Icon, Loading, PageHead, Tag, fieldErrors, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { PictureInput } from '../ui/Pictures';
import { Preview } from '../ui/Preview';
import { moveItem } from './shared';
import { SHARE_TYPES } from '../../../src/core/media';
import { newSection } from '../../../src/core/starter';

interface PageFull {
  id: string; locale: string; slug: string; title: string; status: 'draft' | 'published'; path: string | null; group: string; sections: string[]; updatedAt: string;
  navTitle?: string; seo: { title?: string; description?: string; image?: string; noindex?: boolean; [k: string]: unknown };
  translations: { id: string; locale: string; path: string | null }[]; sectionOutlines: { id: string; exists: boolean }[];
}

const pageForm = (p: PageFull) => ({ title: p.title, slug: p.slug, status: p.status as string, navTitle: p.navTitle ?? '', seoTitle: p.seo.title ?? '', description: p.seo.description ?? '', image: p.seo.image ?? '', noindex: !!p.seo.noindex });

export default function PageEdit({ id }: { id: string }) {
  return <Open key={id} id={id} />;
}

function Open({ id }: { id: string }) {
  const site = useSite();
  const page = useLoad(() => site.call<PageFull>('pages.get', { id }), [site.slug, id]);
  if (page.error) return <ErrorBox error={page.error} onRetry={page.reload} />;
  if (!page.data) return <Loading />;
  return <Editor page={page.data} setPage={page.set} />;
}

function Editor({ page: p, setPage }: { page: PageFull; setPage: (p: PageFull) => void }) {
  const { id } = p;
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const fmt = useSiteFmt();
  const moving = useRef(false);
  const { form: f, set, dirty, clash, saved } = useTyped(pageForm(p));
  useUnsaved(dirty);
  // The version that the form is based on. It stays the older one while the page has a newer text for a field that was changed here
  // too, so that saving asks first.
  const known = useRef(p.updatedAt);
  if (!clash) known.current = p.updatedAt;
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const canEdit = s.can('pages.update');
  /** Show what is stored now. What was typed and not saved stays. */
  const refresh = async () => {
    const now = await run(() => site.call<PageFull>('pages.get', { id }), '');
    if (now) setPage(now);
    setVersion((v) => v + 1);
  };
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setErrs({});
    const r = await run(async () => {
      try {
        return await saveOver<PageFull, unknown>({
          known: known.current, changed: 'page_changed', versionOf: (now) => now.updatedAt,
          read: () => site.call('pages.get', { id }),
          mayOverwrite: (now) => confirm(t('pages.confirmOverwrite', { when: fmt.date(now.updatedAt) }), { danger: true, ok: t('common.overwrite') }),
          write: (ifUpdatedAt) => site.call('pages.update', {
            id, ifUpdatedAt, title: f.title, slug: f.slug, status: f.status, navTitle: f.navTitle || null,
            seo: { title: f.seoTitle || null, description: f.description || null, image: f.image || null, noindex: f.noindex || null },
          }),
        });
      } catch (x) { setErrs(fieldErrors(x)); throw x; }
    }, '');
    if (r) { saved(f); toast(t('common.saved')); await refresh(); }
    setBusy(false);
  };
  const setSections = async (sections: string[], msg?: string) => {
    if (moving.current) return;
    moving.current = true;
    setPage({ ...p, sections }); // optimistic: order only, replaced by what is stored, also on failure
    // This sends the whole list: over a newer version of the page it would drop a section that somebody else added.
    await run(() => site.call('pages.update', { id, sections, ifUpdatedAt: p.updatedAt }), msg);
    await refresh();
    moving.current = false;
  };
  const addSection = async () => {
    let n = p.sections.length + 1;
    while (p.sections.includes(`${id}-${n}`)) n++;
    const sid = `${id}-${n}`.slice(0, 80);
    const r = await run(() => site.call<{ id: string }>('sections.create', { id: sid, page: id, html: newSection(sid) }), t('sections.created'));
    if (!r) return;
    if (dirty) await refresh(); // the person may choose to stay
    go(siteHref(site.slug, 'pages', id, 'sections', r.id));
  };
  const deleteSection = async (sid: string) => {
    if (!(await confirm(t('sections.confirmDelete', { id: sid }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('sections.delete', { id: sid }), t('sections.deleted'))) await refresh();
  };
  const missing = new Set(p.sectionOutlines.filter((x) => !x.exists).map((x) => x.id));
  return (
    <>
      <PageHead back={siteHref(site.slug, 'pages')} title={p.title} sub={<><span className="mono">{p.path ?? '—'}</span> · {p.locale.toUpperCase()} · <Tag kind={p.status === 'published' ? 'ok' : 'mute'}>{t('status.' + p.status)}</Tag> {dirty && <Tag kind="warn">{t('sections.unsaved')}</Tag>}</>}
        actions={<>
          {p.translations.filter((x) => x.id !== p.id).map((x) => <a key={x.id} className="btn sm" href={siteHref(site.slug, 'pages', x.id)}>{x.locale.toUpperCase()}</a>)}
          {canEdit && <Btn kind="pri" icon="check" busy={busy} onClick={() => save()}>{t('common.save')}</Btn>}
        </>} />
      <div className="split">
        <div className="stack">
          <Card title={t('pages.sections')} actions={s.can('sections.create') && <Btn small icon="plus" onClick={addSection}>{t('sections.add')}</Btn>} pad={false}>
            {p.sections.length === 0 ? <Empty icon="layers" title={t('sections.empty')}>{t('sections.emptyHint')}</Empty> : (
              <ol className="sec-list">
                {p.sections.map((sid, i) => (
                  <li key={sid}>
                    <span className="num-badge">{i + 1}</span>
                    <a className="grow mono" href={siteHref(site.slug, 'pages', id, 'sections', sid)}>{sid}</a>
                    {missing.has(sid) && <Tag kind="bad">{t('sections.missing')}</Tag>}
                    {canEdit && <>
                      <button type="button" className="icon-btn" disabled={i === 0} aria-label={t('common.moveUp')} onClick={() => setSections(moveItem(p.sections, i, -1), t('sections.moved'))}><Icon name="up" size={15} /></button>
                      <button type="button" className="icon-btn" disabled={i === p.sections.length - 1} aria-label={t('common.moveDown')} onClick={() => setSections(moveItem(p.sections, i, 1), t('sections.moved'))}><Icon name="down" size={15} /></button>
                    </>}
                    <a className="btn sm" href={siteHref(site.slug, 'pages', id, 'sections', sid)}><Icon name="edit" size={15} />{t('common.edit')}</a>
                    {s.can('sections.delete') && <button type="button" className="icon-btn" aria-label={t('common.delete') + ' ' + sid} onClick={() => deleteSection(sid)}><Icon name="trash" size={15} /></button>}
                  </li>
                ))}
              </ol>
            )}
          </Card>
          <Card title={t('pages.meta')}>
            <form className="form" onSubmit={save}>
              <fieldset disabled={!canEdit}>
                <Field label={t('pages.title')} error={errs.title}><input className="inp" required value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
                <div className="grid g2">
                  <Field label={t('pages.slug')} hint={t('pages.slugHint')} error={errs.slug}><input className="inp mono" value={f.slug} onChange={(e) => set({ slug: e.target.value })} /></Field>
                  <Field label={t('common.status')} error={errs.status}>
                    <select className="inp" value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="draft">{t('status.draft')}</option><option value="published">{t('status.published')}</option></select>
                  </Field>
                </div>
                <Field label={t('pages.navTitle')} hint={t('pages.navTitleHint')} error={errs.navTitle}><input className="inp" maxLength={60} value={f.navTitle} onChange={(e) => set({ navTitle: e.target.value })} /></Field>
                <h3 className="h3">{t('nav.seo')}</h3>
                <Field label={t('seo.title')} hint={t('seo.titleHint')} error={errs['seo.title']}><input className="inp" maxLength={200} value={f.seoTitle} onChange={(e) => set({ seoTitle: e.target.value })} /></Field>
                <Field label={t('seo.description')} hint={`${f.description.length}/160 · ${t('seo.descriptionHint')}`} error={errs['seo.description']}><textarea className="inp" rows={3} maxLength={400} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
                <FieldGroup label={t('seo.image')} hint={t('seo.imageHint')} error={errs['seo.image']}><PictureInput url types={SHARE_TYPES} label={t('seo.image')} readOnly={!canEdit} value={f.image} onChange={(image) => set({ image })} /></FieldGroup>
                <label className="check"><input type="checkbox" checked={f.noindex} onChange={(e) => set({ noindex: e.target.checked })} />{t('seo.noindex')}</label>
                <div className="row"><Btn kind="pri" type="submit" busy={busy}>{t('common.save')}</Btn></div>
              </fieldset>
            </form>
          </Card>
        </div>
        <Card title={t('preview.title')} pad={false} className="sticky">
          {p.path ? <Preview site={site.slug} path={p.path} version={version} /> : <Empty title={t('preview.noPath')} />}
        </Card>
      </div>
    </>
  );
}
