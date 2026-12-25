// Article editor: a sheet of paper for the words, and at the side what belongs to them. Publish saves the article and opens the panel of changes with
// it on top; from there it goes live, with all else that waits. The form follows the fields of the item type, so fields that somebody added to the
// blog are there too.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { articleForm, articleInput, mergeForm, sameForm, type ArticleForm } from '../lib/article';
import { updateEntry, useSaveKey, useSettled, useUnsaved } from '../lib/editing';
import { toMarked } from '../lib/focus';
import { langName, upper } from '../lib/langs';
import { useLiveMaybe, useViewed } from '../lib/live';
import { addressOfEntry, allEntries, slugOfNewEntry } from '../lib/records';
import { told } from '../lib/refused';
import { replaceRoute, siteHref } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { useI18n, useT } from '../i18n';
import { AddressField } from '../ui/AddressField';
import { DateInput } from '../ui/DateInput';
import { FieldInput } from '../ui/FieldInput';
import { Btn, Empty, ErrorBox, Field, Icon, Loading, Switch, fieldErrors, useConfirm, useLoad, useRefusal, useToast } from '../ui/kit';
import { NotLive, StillShown, useElsewhere } from '../ui/parts';
import { Preview } from '../ui/Preview';
import { roomFor, TEXT_MAX } from '../lib/seo';
import { Serp } from '../ui/Serp';
import { articleTypes, type Entry, type ItemType, type TypeField } from './shared';
import './ArticleEditor.css';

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
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const toast = useToast();
  const refusal = useRefusal();
  const confirm = useConfirm();
  const tz = site.info!.settings.timezone;
  const [entry, setEntry] = useState(loaded);
  const [base, setBase] = useState(() => articleForm(type, loaded, tz));
  const [form, setForm] = useState(base);
  // An article stays in its language, and the lists behind it then show that one too. A new one starts in the language that was open.
  const [locale, setLocale] = useState(loaded?.locale ?? site.locale);
  useEffect(() => { if (site.locale !== locale) site.setLocale(locale); }, [locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const { locales } = site.info!.settings;
  const elsewhere = useElsewhere(entry);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null);
  const [version, setVersion] = useState(0);
  const [bodyKey, setBodyKey] = useState(0);
  const [look, setLook] = useState(false);
  const live = useLiveMaybe();
  useViewed(`entry:${entry?.id}`, entry?.path, entry?.status === 'published');
  const dirty = !sameForm(form, base);
  useUnsaved(dirty);
  const canSave = s.can(entry ? 'entries.update' : 'entries.create');
  const set = (patch: Partial<ArticleForm>) => setForm((f) => ({ ...f, ...patch }));
  const setField = (name: string, v: unknown) => setForm((f) => ({ ...f, fields: { ...f.fields, [name]: v } }));

  const names = Object.fromEntries(type.fields.map((f) => [`fields.${f.name}`, f.label]));
  const mayOverwrite = (now: Entry) => confirm(t('blog.confirmOverwrite', { when: fmt.date(now.updatedAt) }), { danger: true, ok: t('common.overwrite') });
  /** The form goes on with what the server has, except where somebody typed on since the button was pressed. */
  const follow = (stored: ArticleForm) => setForm((f) => mergeForm(f, form, stored));
  /** The editor goes on with what the server has now. */
  const adopt = (r: Entry) => {
    const fresh = articleForm(type, r, tz);
    // Only changed fields are sent, so the answer can hold a text that somebody else wrote; the text editor then has to load it.
    if (type.fields.some((f) => f.type === 'richtext' && fresh.fields[f.name] !== form.fields[f.name])) setBodyKey((x) => x + 1);
    setEntry((was) => ({ ...r, translations: was?.translations })); // the answer to a save does not name them
    setBase(fresh);
    follow(fresh);
    setVersion((x) => x + 1);
    if (!entry) onMade(r.id);
  };
  /** Store the form; undefined when the person chose not to overwrite somebody else's version. Throws what the server refuses. */
  const store = async (next: ArticleForm): Promise<Entry | undefined> => {
    if (entry && sameForm(next, base)) { follow(base); return entry; }
    const input = articleInput(type, next, entry ? base : null);
    const saved = entry ? await updateEntry(site.call, entry.id, entry.updatedAt, input, mayOverwrite) : await site.call<Entry>('entries.create', { type: type.id, locale, ...input });
    if (!saved) return;
    adopt(saved);
    if (next.status === 'draftAll') {
      for (const { id } of elsewhere) await site.call('entries.update', { id, status: 'draft' });
      setEntry((e) => ({ ...e!, translations: [] }));
    }
    return saved;
  };
  const work = async (what: 'save' | 'publish', fn: () => Promise<void>) => {
    if (busy || !canSave) return;
    setBusy(what);
    setErrs({});
    setError(undefined);
    try { await fn(); } catch (e) {
      const marked = fieldErrors(e, t);
      setErrs(marked);
      if (Object.keys(marked).length && !sheet.current?.offsetHeight) setLook(false); // they are where the preview stands now
      setError(e);
      refusal(e, told(e, t, names));
    } finally { setBusy(null); }
  };
  const save = () => work('save', async () => { if (await store(form)) toast(t('common.saved')); });
  /** Nothing goes live here: the panel shows what does, and asks. */
  const publish = () => work('publish', async () => {
    const saved = await store({ ...form, status: 'published' });
    if (!saved || !live) return;
    await live.reload();
    live.openPanel(true, `entry:${saved.id}`);
  });
  useSaveKey(() => { if (dirty) void save(); });
  // The page keeps its address until the new one is saved.
  const { slug: _slug, path: _path, status: _status, ...typed } = look && entry ? articleInput(type, form, base) : {};
  const shown = useSettled(JSON.stringify({ id: entry?.id, ...typed }));
  // Where the preview takes the place of the sheet, in one column, it begins at its top, and the sheet is then where it was. Beside it nothing moves.
  const sheet = useRef<HTMLDivElement>(null), place = useRef<number>(undefined);
  const turn = () => { if (!look) place.current = window.scrollY; setLook(!look); };
  useLayoutEffect(() => {
    if (look && sheet.current!.offsetHeight) place.current = undefined;
    if (place.current !== undefined) window.scrollTo({ top: look ? 0 : place.current, behavior: 'instant' });
  }, [look]);
  // The field that a refused save marked can be out of sight, like the address at the foot of the side.
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (Object.keys(errs).length) toMarked(box.current); }, [errs]);

  const label = (f: TypeField) => f.label + (f.required ? ' *' : '');
  const input = (f: TypeField) => <FieldInput key={f.name} field={f} label={f.label} big locale={locale} readOnly={!canSave} version={bodyKey} hint={f.name === 'summary' ? t('blog.summaryHint') : undefined}
    value={form.fields[f.name]} error={errs[`fields.${f.name}`]} onChange={(v) => setField(f.name, v)} />;
  const main = type.fields.filter((f) => f.type === 'text' || f.type === 'richtext');
  const side = type.fields.filter((f) => !main.includes(f));
  // A new one: the address that it gets, for which its neighbours are looked at.
  const there = useLoad(() => (loaded ? Promise.resolve([]) : allEntries(site.call, type.id)), [site.slug, type.id]);
  const slug = entry?.slug ?? slugOfNewEntry(type, form.title, (there.data ?? []).filter((e) => e.locale === locale));
  const at = (x: string) => (type.url ? addressOfEntry(type, locale, site.info!.settings.defaultLocale, x) : '');
  const text = (f: TypeField) => (f.name !== 'summary' ? input(f) : <Fragment key={f.name}>
    <textarea className="bare lead" rows={2} aria-label={label(f)} aria-invalid={!!errs['fields.summary'] || undefined} placeholder={t('write.lead')} value={String(form.fields[f.name] ?? '')} onChange={(e) => setField(f.name, e.target.value)} />
    {errs['fields.summary'] && <span className="err">{errs['fields.summary']}</span>}
  </Fragment>);
  const summary = String(form.fields.summary ?? '');
  return (
    <>
      <div className="row write-h">
        <a className="back" href={siteHref(site.slug, 'blog') + `?type=${type.id}`}><Icon name="back" size={16} /><span className="vh-phone">{t('write.back')}</span></a>
        <span className={'row write-s' + (dirty || !entry ? ' un' : '')} role="status"><i />{t(dirty || !entry ? 'write.unsaved' : 'write.saved')}</span>
        {!dirty && entry && <NotLive of={`entry:${entry.id}`} className="no-phone" />}
        <span className="grow" />
        {entry?.path && <Btn icon="eye" className="no-phone" aria-pressed={look} onClick={turn}>{t('write.preview')}</Btn>}
        {entry?.path && <span className="only-phone"><Btn icon={look ? 'edit' : 'eye'} aria-label={t(look ? 'common.edit' : 'write.preview')} title={t(look ? 'common.edit' : 'write.preview')} onClick={turn} /></span>}
        {canSave && <Btn kind={s.can('publish') ? undefined : 'pri'} busy={busy === 'save'} disabled={!dirty || !!busy} onClick={save}>{t('common.save')}</Btn>}
        {canSave && s.can('publish') && <Btn kind="live" busy={busy === 'publish'} disabled={!!busy} onClick={publish}>{t('write.publish')}</Btn>}
      </div>
      {error ? <ErrorBox error={error} labels={names} /> : null}
      <div className="with-side write" ref={box}>
        <div className="box write-b" ref={sheet}>
          <fieldset disabled={!canSave}>
            <textarea className="bare title" rows={1} maxLength={200} autoFocus={!entry} aria-label={t('items.title')} aria-invalid={!!errs.title || undefined} placeholder={t('write.titlePh')} value={form.title} onChange={(e) => set({ title: e.target.value.replace(/\n/g, ' ') })} />
            {errs.title && <span className="err">{errs.title}</span>}
            {main.map(text)}
          </fieldset>
        </div>
        {look && entry?.path && <div className="look write-p"><Preview site={site.slug} path={entry.path} version={version} typed={JSON.parse(shown) as Record<string, unknown>} /></div>}
        <div className="stack side-w">
          <section className="box">
            <fieldset disabled={!canSave}>
              <label className="row between"><h2>{t('write.where')}</h2><Switch on={form.status === 'published'} onChange={(on) => set({ status: on ? 'published' : 'draft' })} /></label>
              <StillShown at={elsewhere} is={form.status} onChange={(status) => set({ status })} />
              {locales.length > 1 && <Field label={t('common.language')}><select className="inp" value={locale} disabled={!!entry} onChange={(e) => setLocale(e.target.value)}>{locales.map((l) => <option key={l} value={l}>{upper(langName(l, lang), lang)}</option>)}</select></Field>}
              <Field label={t('blog.date')} error={errs.date}><DateInput value={form.date} onChange={(e) => set({ date: e.target.value })} /></Field>
            </fieldset>
          </section>
          <section className="box"><fieldset disabled={!canSave}>{side.map(input)}</fieldset></section>
          <section className="box stack">
            <h2>{t('write.google')}</h2>
            <Serp path={form.path || at(form.slug || slug)} title={form.seoTitle || `${form.title || '…'} | ${site.info!.settings.name}`} text={form.seoDescription || summary} />
            <fieldset disabled={!canSave}>
              {(type.url || type.template) && <AddressField type={type} entry={entry} locale={locale} slug={slug} form={form} set={set} errs={errs} />}
              <Field label={t('blog.seoTitle')} error={errs['seo.title']}><input className="inp" maxLength={200} value={form.seoTitle} placeholder={form.title} onChange={(e) => set({ seoTitle: e.target.value })} /></Field>
              <Field label={t('blog.seoDescription')} hint={t('seo.count', roomFor(form.seoDescription, TEXT_MAX, locale))} error={errs['seo.description']}><textarea className="inp" rows={3} maxLength={400} value={form.seoDescription} placeholder={summary} onChange={(e) => set({ seoDescription: e.target.value })} /></Field>
            </fieldset>
          </section>
        </div>
      </div>
    </>
  );
}
