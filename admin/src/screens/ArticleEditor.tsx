// Article editor: every field of an article on its own page, draft preview, Save draft and Publish. The form follows the fields of
// the item type, so fields that somebody added to the blog are there too.
import { lazy, Suspense, useRef, useState } from 'react';
import { ApiError, type OpResult } from '../lib/api';
import { articleFiles, articleForm, articleInput, mergeForm, sameForm, type ArticleForm } from '../lib/article';
import { updateEntry, useSaveKey, useUnsaved } from '../lib/editing';
import { told } from '../lib/refused';
import { replaceRoute, siteHref } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { useT } from '../i18n';
import { Btn, Card, Empty, ErrorBox, Field, FieldGroup, Loading, Modal, PageHead, Tag, fieldErrors, useConfirm, useLoad, useToast } from '../ui/kit';
import { othersOf, pendingCount, PendingList, type Pending } from '../ui/PendingList';
import { PictureInput } from '../ui/Pictures';
import { Preview } from '../ui/Preview';
import { RefPicker } from '../ui/RefPicker';
import { articleTypes, loc, type Entry, type ItemType, type TypeField } from './shared';

const BodyEditor = lazy(() => import('../ui/BodyEditor'));

/** The fields that blog.setup makes have their words here; a label that somebody changed is shown as it is. */
const FIELD_WORDS: Record<string, string> = { summary: 'Summary', cover: 'Cover picture', body: 'Text', categories: 'Categories', author: 'Author' };

export default function ArticleEditor({ id, type }: { id?: string; type?: string }) {
  const site = useSite();
  // The first save gives a new article its address; the form then lives on under it, with what was typed meanwhile.
  const now = useRef({ id, openId: id, n: 0, made: undefined as string | undefined });
  if (now.current.id !== id) now.current = id && id === now.current.made ? { ...now.current, id } : { id, openId: id, n: now.current.n + 1, made: undefined };
  return <Open key={now.current.n} id={now.current.openId} type={type} onMade={(made) => { now.current.made = made; replaceRoute(siteHref(site.slug, 'blog', 'edit', made)); }} />;
}

function Open({ id, type, onMade }: { id?: string; type?: string; onMade: (id: string) => void }) {
  const t = useT();
  const site = useSite();
  const load = useLoad(() => (id ? site.call<Entry>('entries.get', { id }) : Promise.resolve(null)), [site.slug, id]);
  if (load.error) return <ErrorBox error={load.error} onRetry={load.reload} />;
  if (load.data === undefined || !site.types) return <Loading />;
  const kinds = articleTypes(site.types);
  const def = load.data ? site.types.find((x) => x.id === load.data!.type) : kinds.find((x) => x.id === type) ?? kinds[0];
  if (!def) return <Empty icon="news" title={t('blog.none')} />;
  return <Form entry={load.data} type={def} onMade={onMade} />;
}

function Form({ entry: loaded, type, onMade }: { entry: Entry | null; type: ItemType; onMade: (id: string) => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const toast = useToast();
  const confirm = useConfirm();
  const tz = site.info!.settings.timezone;
  const [entry, setEntry] = useState(loaded);
  const [base, setBase] = useState(() => articleForm(type, loaded, tz));
  const [form, setForm] = useState(base);
  const [locale] = useState(loaded?.locale ?? site.locale);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null);
  const [version, setVersion] = useState(0);
  const [bodyKey, setBodyKey] = useState(0);
  const [ask, setAsk] = useState<{ others: Pending; again: boolean; answer: (yes: boolean) => void }>();
  const dirty = !sameForm(form, base);
  useUnsaved(dirty);
  const canSave = s.can(entry ? 'entries.update' : 'entries.create');
  const set = (patch: Partial<ArticleForm>) => setForm((f) => ({ ...f, ...patch }));
  const setField = (name: string, v: unknown) => setForm((f) => ({ ...f, fields: { ...f.fields, [name]: v } }));

  const nameOf = (f: TypeField) => (FIELD_WORDS[f.name] === f.label ? t('blog.field.' + f.name) : f.label);
  const names = Object.fromEntries(type.fields.map((f) => [`fields.${f.name}`, nameOf(f)]));
  const mayOverwrite = (now: Entry) => confirm(t('blog.confirmOverwrite', { when: fmt.date(now.updatedAt) }), { danger: true, ok: t('common.overwrite') });
  /** The editor goes on with what the server has now; `next` is the form that was sent. */
  const adopt = (r: Entry, next: ArticleForm) => {
    const fresh = articleForm(type, r, tz);
    // Only changed fields are sent, so the answer can hold a text that somebody else wrote; the text editor then has to load it.
    if (type.fields.some((f) => f.type === 'richtext' && fresh.fields[f.name] !== next.fields[f.name])) setBodyKey((x) => x + 1);
    setEntry(r);
    setBase(fresh);
    setForm((f) => mergeForm(f, next, fresh));
    setVersion((x) => x + 1);
    if (!entry) onMade(r.id);
  };
  /** Store the form; false when the person chose not to overwrite somebody else's version. Throws what the server refuses. */
  const store = async (): Promise<boolean> => {
    if (entry && !dirty) return true;
    const input = articleInput(type, form, entry ? base : null);
    const saved = entry ? await updateEntry(site.call, entry.id, entry.updatedAt, input, mayOverwrite) : await site.call<Entry>('entries.create', { type: type.id, locale, ...input });
    if (saved) adopt(saved, form);
    return !!saved;
  };
  const work = async (what: 'save' | 'publish', fn: () => Promise<void>) => {
    if (busy || !canSave) return;
    setBusy(what);
    setErrs({});
    setError(undefined);
    try { await fn(); } catch (e) {
      setErrs(fieldErrors(e, t));
      setError(e);
      toast(told(e, t, names), 'bad');
    } finally { setBusy(null); }
  };
  const save = () => work('save', async () => { if (await store()) toast(t('common.saved')); });
  const publish = () => work('publish', async () => {
    const next: ArticleForm = { ...form, status: 'published' };
    const files = articleFiles(type, form);
    let pending = await site.call<Pending>('publish.pending');
    /** The version of the article that the person knows about, and what the form holds that is not in it. */
    let known = entry && { id: entry.id, updatedAt: entry.updatedAt };
    let from = entry ? base : null, unsaved = dirty;
    for (let again = false; ; again = true) {
      const now = known && (await site.call<Entry>('entries.get', { id: known.id }));
      const theirs = !!now && now.updatedAt !== known?.updatedAt;
      // A publish takes the whole draft live: say what else is in it. This article and its files are what the person asked for,
      // unless somebody else saved them too.
      const others = othersOf(pending, (r) => (r.kind === 'entry' && r.id === entry?.id) || (r.kind === 'media' && !r.sinceReview && files.has(r.id)));
      if (theirs) others.changed.unshift({ kind: 'entry', id: now.id, title: now.title, locale: now.locale, sinceReview: true });
      if (pendingCount(others) && !(await new Promise<boolean>((answer) => setAsk({ others, again, answer })))) return;
      if (theirs && unsaved && !(await mayOverwrite(now))) return;
      if (now) known = { id: now.id, updatedAt: now.updatedAt };

      const input = articleInput(type, next, from);
      if (now && now.status !== 'published') input.status = 'published';
      const save = !now ? [{ cmd: 'entries.create', input: { type: type.id, locale, ...input } }]
        : Object.keys(input).length ? [{ cmd: 'entries.update', input: { id: now.id, ifUpdatedAt: now.updatedAt, ...input } }] : [];
      // The first command stops the batch when the list is out of date, before anything is stored. The last one refuses when another
      // program, such as the CLI, saved something after that; the article is then saved, but not live.
      const { results } = await site.call<{ results: OpResult[] }>('batch', { ops: [
        { cmd: 'publish.pending', input: { review: pending.review } }, ...save, { cmd: 'publish', input: { message: form.title.slice(0, 300) } },
      ] });
      const last = results.at(-1)!;
      const stored = results.find((r) => r.ok && r.cmd === save[0]?.cmd);
      if (stored?.ok) adopt(stored.data, next); else if (last.ok && now) adopt(now, next);
      if (last.ok) {
        toast(t('publish.done', { id: last.data.snapshot }));
        site.reload();
        return;
      }
      if (stored?.ok) {
        known = { id: stored.data.id, updatedAt: stored.data.updatedAt };
        from = next;
        unsaved = false;
      }
      // An article that was new before is on the list now; the person asked for it.
      if (last.error.code === 'draft_changed') pending = othersOf(last.error.data as Pending, (r) => r.kind === 'entry' && r.id === known?.id);
      else if (last.error.code === 'entry_changed') pending = await site.call<Pending>('publish.pending');
      else throw new ApiError(last.error);
    }
  });
  const answer = (yes: boolean) => { ask?.answer(yes); setAsk(undefined); };
  useSaveKey(() => { if (dirty) void save(); });

  const label = (f: TypeField) => nameOf(f) + (f.required ? ' *' : '');
  const input = (f: TypeField) => {
    const v = form.fields[f.name];
    const text = String(v ?? '');
    const on = (e: { target: { value: string } }) => setField(f.name, e.target.value);
    const err = errs[`fields.${f.name}`];
    switch (f.type) {
      case 'richtext': return <FieldGroup key={f.name} label={label(f)} error={err}><Suspense fallback={<Loading />}><BodyEditor key={bodyKey} value={text} onChange={(html) => setField(f.name, html)} label={label(f)} locale={locale} readOnly={!canSave} /></Suspense></FieldGroup>;
      case 'image': return <FieldGroup key={f.name} label={label(f)} error={err}><PictureInput value={text} label={label(f)} readOnly={!canSave} onChange={(x) => setField(f.name, x)} /></FieldGroup>;
      case 'ref': return <FieldGroup key={f.name} label={label(f)} error={err}><RefPicker field={f} label={label(f)} locale={locale} readOnly={!canSave} value={v as string[]} onChange={(x) => setField(f.name, x)} /></FieldGroup>;
      case 'bool': return <label key={f.name} className="check"><input type="checkbox" checked={!!v} onChange={(e) => setField(f.name, e.target.checked)} />{label(f)}</label>;
      case 'select': return <Field key={f.name} label={label(f)} error={err}><select className="inp" value={text} onChange={on}><option value="">—</option>{f.options?.map((o) => <option key={o.slug} value={o.slug}>{loc(o.name, locale)}</option>)}</select></Field>;
      case 'number': case 'money': return <Field key={f.name} label={label(f)} error={err}><input className="inp" type="number" step="any" value={text} onChange={on} /></Field>;
      case 'date': return <Field key={f.name} label={label(f)} error={err}><input className="inp" type="date" value={text.slice(0, 10)} onChange={on} /></Field>;
      case 'text': return <Field key={f.name} label={label(f)} hint={f.name === 'summary' ? t('blog.summaryHint') : undefined} error={err}><textarea className="inp grows" rows={f.name === 'summary' ? 3 : 1} value={text} onChange={on} /></Field>;
      default: return <Field key={f.name} label={label(f)} error={err}><input className="inp" value={text} onChange={on} /></Field>;
    }
  };
  const main = type.fields.filter((f) => f.type === 'text' || f.type === 'richtext');
  const side = type.fields.filter((f) => !main.includes(f));
  const url = type.url && (locale === site.info!.settings.defaultLocale ? '' : '/' + locale) + type.url.split('{')[0];
  return (
    <>
      <PageHead back={siteHref(site.slug, 'blog') + `?type=${type.id}`} title={entry ? entry.title : t('blog.new')}
        sub={<>{locale.toUpperCase()} · <Tag kind={base.status === 'published' ? 'ok' : 'mute'}>{t('status.' + base.status)}</Tag> {dirty ? <Tag kind="warn">{t('sections.unsaved')}</Tag> : entry ? <Tag kind="ok">{t('common.saved')}</Tag> : null}</>}
        actions={canSave && <>
          <Btn icon="check" busy={busy === 'save'} disabled={!dirty || !!busy} onClick={save}>{t('blog.saveDraft')}</Btn>
          {s.can('publish') && <Btn kind="pri" icon="rocket" busy={busy === 'publish'} disabled={!!busy} onClick={publish}>{t('publish.publish')}</Btn>}
        </>} />
      {error ? <ErrorBox error={error} labels={names} /> : null}
      <div className="split">
        <div className="stack">
          <Card>
            <fieldset disabled={!canSave}>
              <Field label={t('items.title') + ' *'} error={errs.title}><input className="inp big" maxLength={200} autoFocus={!entry} value={form.title} onChange={(e) => set({ title: e.target.value })} /></Field>
              {main.map(input)}
            </fieldset>
          </Card>
          <Card title={t('preview.title')} pad={false}>
            {entry?.path ? <Preview site={site.slug} path={entry.path} version={version} /> : <Empty icon="eye" title={t('blog.previewLater')} />}
          </Card>
        </div>
        <div className="stack">
          <Card title={t('blog.details')}>
            <fieldset disabled={!canSave}>
              <div className="grid g2">
                <Field label={t('blog.date')} error={errs.date}><input className="inp" type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} /></Field>
                <Field label={t('common.status')}><select className="inp" value={form.status} onChange={(e) => set({ status: e.target.value as Entry['status'] })}><option value="draft">{t('status.draft')}</option><option value="published">{t('status.published')}</option></select></Field>
              </div>
              <p className="hint">{t('blog.dateHint')}</p>
              {side.map(input)}
            </fieldset>
          </Card>
          <Card title={t('blog.search.title')}>
            <fieldset disabled={!canSave}>
              <Field label={t('blog.address')} hint={url ? t('blog.addressHint', { path: `${url}${form.slug || '…'}` }) : undefined} error={errs.slug}><input className="inp mono" value={form.slug} placeholder={t('items.slugAuto')} onChange={(e) => set({ slug: e.target.value })} /></Field>
              <Field label={t('blog.seoTitle')} hint={t('blog.seoTitleHint')} error={errs['seo.title']}><input className="inp" maxLength={200} value={form.seoTitle} onChange={(e) => set({ seoTitle: e.target.value })} /></Field>
              <Field label={t('blog.seoDescription')} hint={`${form.seoDescription.length}/160 · ${t('blog.seoDescriptionHint')}`} error={errs['seo.description']}><textarea className="inp" rows={3} maxLength={400} value={form.seoDescription} onChange={(e) => set({ seoDescription: e.target.value })} /></Field>
            </fieldset>
          </Card>
        </div>
      </div>
      {ask && (
        <Modal wide title={t('pending.also')} onClose={() => answer(false)} footer={<><Btn onClick={() => answer(false)}>{t('common.cancel')}</Btn><Btn kind="pri" icon="rocket" onClick={() => answer(true)}>{t('pending.publishAll')}</Btn></>}>
          <p>{ask.again ? t('pending.again') : t('pending.alsoHint', { n: pendingCount(ask.others) })}</p>
          <PendingList pending={ask.others} />
        </Modal>
      )}
    </>
  );
}
