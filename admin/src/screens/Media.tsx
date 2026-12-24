// Pictures & files: the newest first, uploaded by a button or by dropping them anywhere on the screen. Pictures without a description are a
// to-do that is done one after the other. The dialog of a file says where it is used, takes another file in its place, and deletes it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { uploadFile, uploadNew, MAX_MEDIA_BYTES } from '../lib/upload';
import { useTyped } from '../lib/editing';
import { useSiteFmt } from '../lib/fmt';
import { langName } from '../lib/langs';
import { told } from '../lib/refused';
import { siteHref } from '../lib/router';
import { onWrite, useSession, useSite } from '../lib/session';
import { readUsage, type Usage } from '../lib/usage';
import { useI18n, useT } from '../i18n';
import { FormModal } from '../ui/FormModal';
import { Btn, CopyBtn, Empty, ErrorBox, Field, Icon, Loading, PageHead, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { Drawing, NotLive } from '../ui/parts';
import { fileName, findFiles, MediaGrid, Thumb, useDrop } from '../ui/Pictures';
import { useUndoBar } from '../ui/UndoBar';
import { draftSrc, type MediaItem } from './shared';
import { extOf } from '../../../src/core/media';
import { isVideo } from '../../../src/core/video';
import './Media.css';

const KINDS = ['all', 'pictures', 'videos', 'documents', 'todo'] as const;
type Kind = (typeof KINDS)[number];
const isPicture = (m: MediaItem) => m.mime.startsWith('image/');
const is: Record<Kind, (m: MediaItem) => boolean> = { all: () => true, pictures: isPicture, videos: (m) => isVideo(m.mime), documents: (m) => !isPicture(m) && !isVideo(m.mime), todo: (m) => isPicture(m) && !m.alt };

type AllFiles = { total: number; media: MediaItem[] };

export default function Media() {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const toast = useToast();
  const confirm = useConfirm();
  const run = useAction();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  // A site with more files than one answer holds is searched on the server.
  const [asked, setAsked] = useState('');
  const list = useLoad(() => site.call<AllFiles>('media.list', { limit: 1000, ...(asked ? { q: asked } : {}) }), [site.slug, asked]);
  const [kept, setKept] = useState<AllFiles>();
  if (list.data && !asked && !list.loading && kept !== list.data) setKept(list.data);
  const cut = !!kept && kept.total > kept.media.length;
  useEffect(() => { const timer = setTimeout(() => setAsked(cut ? q.trim().slice(0, 80) : ''), 300); return () => clearTimeout(timer); }, [q, cut]);
  const { offer, bar } = useUndoBar(list.reload);
  const [going, setGoing] = useState<{ at: number; of: number }>();
  const [edit, setEdit] = useState<MediaItem>();
  const [describing, setDescribing] = useState<MediaItem[]>();
  const input = useRef<HTMLInputElement>(null);
  const usage = useUsage();
  const canUpload = s.can('media.upload');
  const upload = async (files: File[]) => {
    let ok = 0;
    for (const [i, f] of files.entries()) {
      setGoing({ at: i + 1, of: files.length });
      if (f.size > MAX_MEDIA_BYTES) { toast(t('media.tooLarge', { name: f.name }), 'bad'); continue; }
      try { await uploadNew(site.call, f); ok++; } catch (e) { toast(t('media.failed', { name: f.name, why: told(e, t) }), 'bad'); }
    }
    setGoing(undefined);
    if (!ok) return;
    toast(t('media.uploaded', { n: ok }));
    setQ('');
    setKind('all');
    list.reload();
  };
  const [over, drop] = useDrop(canUpload && !going ? (f) => void upload(f) : undefined);
  const media = list.data?.media ?? kept?.media;
  const shown = useMemo(() => findFiles(media ?? [], q).filter(is[kind]), [media, q, kind]);
  const todo = useMemo(() => findFiles(kept?.media ?? [], '').filter(is.todo), [kept]);
  const counts = useMemo(() => Object.fromEntries(KINDS.map((k) => [k, (kept?.media ?? []).filter(is[k]).length])) as Record<Kind, number>, [kept]);

  const del = async (m: MediaItem) => {
    const known = await usage.fresh().catch(() => undefined);
    const names = (known?.get(m.path) ?? []).map((x) => x.title ?? t('nav.' + x.where!));
    const places = names.length > 6 ? [...names.slice(0, 5), t('media.others', { n: names.length - 5 })] : names;
    const name = fileName(m.path);
    if (!(await confirm(names.length ? t('media.confirmDeleteUsed', { name, places }) : t(known ? 'media.confirmDelete' : 'media.confirmDeleteUnknown', { name }), { danger: true, ok: t('common.delete') }))) return;
    if (!(await run(() => site.call('media.delete', { path: m.path }), ''))) return;
    setEdit(undefined);
    list.reload();
    offer(t('media.deletedOf', { name }));
  };
  const line = (m: MediaItem) => {
    const text = m.alts?.[site.locale] || m.alt;
    return !isPicture(m) ? <small>{fmt.bytes(m.size)}</small> : text ? <small className="ellipsis">{text}</small> : <small className="warn-t">{t('media.noAlt')}</small>;
  };
  const add = canUpload && <Btn kind="pri" icon="upload" busy={!!going} onClick={() => input.current?.click()}>{t('media.upload')}</Btn>;
  return (
    <div className={'stack takes' + (over ? ' over' : '')} {...drop}>
      <PageHead title={t('nav.media')} sub={!!kept?.total && t('media.count', { n: kept.total })} actions={add} />
      {canUpload && <input ref={input} type="file" multiple hidden accept="image/*,video/mp4,video/webm,application/pdf" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) void upload(f); }} />}
      {going && <div className="note" role="status"><span className="spin" />{t('media.uploading', { at: going.at, of: going.of })}</div>}
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !media ? <Loading /> : !kept?.media.length ? (
        <div className="box nothing"><Drawing of="harbour" /><b>{t('media.empty')}</b><p>{t('media.emptyHint')}</p></div>
      ) : (
        <>
          {todo.length > 0 && s.can('media.update') && <div className="note warn"><Icon name="image" /><span className="grow"><b>{t('media.todo', { n: todo.length })}</b><br />{t('media.todoWhy')}</span><Btn small onClick={() => setDescribing(todo)}>{t('media.describe')}</Btn></div>}
          <div className="row sift">
            <div className="picks" role="group" aria-label={t('media.kind')}>{KINDS.filter((k) => k === 'all' || counts[k] > 0 || kind === k).map((k) => <button key={k} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>{t('media.pick.' + k)} <span>{fmt.number(k === 'all' ? kept.total : counts[k])}</span></button>)}</div>
            <label className="find-in"><Icon name="search" size={16} /><input type="search" value={q} placeholder={t('media.find')} aria-label={t('media.find')} onChange={(e) => setQ(e.target.value)} /></label>
          </div>
          {cut && !asked && <p className="hint">{t('media.cut', { n: kept.media.length })}</p>}
          {shown.length ? <MediaGrid key={kind + q} items={shown} onOpen={setEdit} line={line} />
            : <div className="box"><Empty icon="search" title={t('media.nothing')} action={<Btn onClick={() => { setQ(''); setKind('all'); }}>{t('pages.showAll')}</Btn>} /></div>}
          {canUpload && <p className="hint">{t('media.dropHint')}</p>}
        </>
      )}
      {bar}
      {edit && <EditMedia key={edit.path + edit.sha} item={edit} all={media ?? []} usage={usage} onClose={() => setEdit(undefined)} onSaved={() => { setEdit(undefined); list.reload(); }} onReplaced={(m) => { setEdit(m); list.reload(); }} onDelete={s.can('media.delete') ? () => del(edit) : undefined} />}
      {describing && <Describe items={describing} onClose={(changed) => { setDescribing(undefined); if (changed) list.reload(); }} />}
    </div>
  );
}

/** Where the files are used, read when somebody first asks, and again after a change. */
function useUsage() {
  const site = useSite();
  const have = useRef<Promise<Usage>>(undefined);
  const latest = useRef(site);
  latest.current = site;
  useEffect(() => { have.current = undefined; return onWrite(() => { have.current = undefined; }); }, [site.slug]);
  return useMemo(() => {
    const read = () => (have.current ??= readUsage(latest.current).catch((e: unknown) => { have.current = undefined; throw e; }));
    return { read, fresh: () => { have.current = undefined; return read(); } };
  }, []);
}

/**
 * The tag for a video, with the files of the same name beside it: hero.webm goes with hero.mp4, and with the picture hero.webp as poster.
 * A picture that is missing stays in the tag, because a video needs one.
 */
export function videoTag(item: MediaItem, all: MediaItem[], alt: string): string {
  const stem = (path: string) => path.replace(/\.\w+$/, '');
  const beside = [item, ...all.filter((m) => m.path !== item.path && stem(m.path) === stem(item.path))];
  const src = (fits: (mime: string) => boolean) => beside.find((m) => fits(m.mime))?.src;
  const files = { webm: src((x) => x === 'video/webm'), mp4: src((x) => x === 'video/mp4'), poster: src((x) => x.startsWith('image/')) ?? '/media/….webp' };
  return `<kz-video ${Object.entries(files).filter(([, v]) => v).map(([k, v]) => `${k}="${v}"`).join(' ')} alt="${alt}"></kz-video>`;
}

/** The description of a file in the languages of the site. The main language stands for all that have none of their own. */
function useAlt(item: MediaItem) {
  const { locales, defaultLocale: def } = useSite().info!.settings;
  const others = locales.filter((l) => l !== def);
  const typed = useTyped<Record<string, string>>(Object.fromEntries([[def, item.alt ?? ''], ...others.map((l) => [l, item.alts?.[l] ?? ''])]));
  return { ...typed, def, others, patch: { path: item.path, alt: others.length ? typed.form : typed.form[def] } };
}
function AltFields({ alt, first }: { alt: ReturnType<typeof useAlt>; first?: boolean }) {
  const { t, lang } = useI18n();
  const readOnly = !useSession().can('media.update');
  return (
    <>
      <Field label={alt.others.length ? t('media.altIn', { language: langName(alt.def, lang) }) : t('media.alt')} hint={t('media.altHint')}><textarea className="inp" rows={3} maxLength={300} autoFocus={first} lang={alt.def} value={alt.form[alt.def]} onChange={(e) => alt.set({ [alt.def]: e.target.value })} readOnly={readOnly} /></Field>
      {alt.others.map((l) => <Field key={l} label={t('media.altIn', { language: langName(l, lang) })} hint={alt.form[l] ? undefined : t('media.altSame', { language: langName(alt.def, lang) })}><textarea className="inp grows" rows={1} maxLength={300} lang={l} value={alt.form[l]} onChange={(e) => alt.set({ [l]: e.target.value })} readOnly={readOnly} /></Field>)}
    </>
  );
}

/** Another picture in the type that the place has: its address ends in .jpg, so a PNG has to become a JPEG. Null: the browser cannot write that type. */
async function sameType(file: File, mime: string): Promise<Blob | null> {
  if (file.type === mime) return file;
  if (!file.type.startsWith('image/') || !/^image\/(jpeg|png|webp)$/.test(mime)) return null;
  try {
    const pic = await createImageBitmap(file);
    const c = Object.assign(document.createElement('canvas'), { width: pic.width, height: pic.height });
    const x = c.getContext('2d')!;
    if (mime === 'image/jpeg') { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
    x.drawImage(pic, 0, 0);
    const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, mime, 0.9));
    return out?.type === mime ? out : null;
  } catch { return null; }
}

function EditMedia({ item, all, usage, onClose, onSaved, onReplaced, onDelete }: { item: MediaItem; all: MediaItem[]; usage: ReturnType<typeof useUsage>; onClose: () => void; onSaved: () => void; onReplaced: (m: MediaItem) => void; onDelete?: () => Promise<void> }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const alt = useAlt(item);
  const uses = useLoad(() => usage.read(), [item.path]);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'replace' | 'delete'>();
  const file = useRef<HTMLInputElement>(null);
  const during = (what: typeof busy, fn: () => Promise<unknown>) => async () => { setBusy(what); await fn(); setBusy(undefined); };
  const name = fileName(item.path);
  const replace = async (f: File) => {
    setErrs({});
    if (f.size > MAX_MEDIA_BYTES) return setErrs({ form: t('media.tooLarge', { name: f.name }) });
    const data = await sameType(f, item.mime);
    if (!data) return setErrs({ form: t('media.otherType', { type: extOf(item.path).toUpperCase() }) });
    const r = await run(() => uploadFile<MediaItem>(site.call, data, item.path, { overwrite: true, alt: Object.fromEntries(Object.entries(alt.form).filter(([, v]) => v.trim())) }), t('media.replaced'));
    if (r) onReplaced({ ...r, src: item.src });
  };
  const save = async () => { if (await run(() => site.call('media.update', alt.patch))) onSaved(); };
  const altAttr = (alt.form[alt.def] ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const snippet = isVideo(item.mime) ? videoTag(item, all, altAttr) : isPicture(item) ? `<img src="${item.src}" alt="${altAttr}">` : `<a href="${item.src}">${name}</a>`;
  const src = draftSrc(item, site.slug);
  const found = uses.data?.get(item.path) ?? [];
  return (
    <FormModal wide dirty={alt.dirty} title={name} onClose={onClose} errs={errs} start={onDelete && <Btn kind="bad" icon="trash" busy={busy === 'delete'} onClick={during('delete', onDelete)}>{t('common.delete')}</Btn>}
      footer={s.can('media.update') && <Btn kind="pri" busy={busy === 'save'} disabled={!alt.dirty} onClick={during('save', save)}>{t('common.save')}</Btn>}>
      <div className="grid g2 file-e">
        <div className="stack">
          <div className="mid file-v">{isPicture(item) ? <img src={src} alt={alt.form[alt.def]} /> : isVideo(item.mime) ? <video src={src} controls playsInline preload="metadata" aria-label={item.path} /> : <Icon name="page" size={56} />}</div>
          <p className="sub">{[item.mime.split('/')[1]!.replace(/\+.*/, '').toUpperCase(), item.width ? `${item.width} × ${item.height}` : '', fmt.bytes(item.size), fmt.date(item.createdAt)].filter(Boolean).join(' · ')}</p>
          <div><NotLive of={'media:' + item.path} /></div>
          <div className="row wrap">
            <a className="btn sm" href={src} target="_blank" rel="noopener noreferrer"><Icon name="ext" size={15} />{t('common.open')}</a>
            {onDelete && s.can('media.upload') && <><Btn small icon="upload" busy={busy === 'replace'} onClick={() => file.current?.click()}>{t('media.replace')}</Btn>
              <input ref={file} type="file" hidden data-replace accept={isPicture(item) ? 'image/*' : item.mime} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void during('replace', () => replace(f))(); }} /></>}
          </div>
        </div>
        <div className="form">
          <AltFields alt={alt} />
          <section>
            <h3>{t('media.usedOn')}</h3>
            {uses.error ? <ErrorBox error={uses.error} onRetry={uses.reload} /> : !uses.data ? <p className="sub row"><span className="spin" />{t('media.looking')}</p> : !found.length ? <p className="sub">{t('media.unused')}</p>
              : <ul className="rows flush">{found.map((x) => <li key={x.to.join('/')}><a className="grow whole" href={siteHref(site.slug, ...x.to)}><b>{x.title ?? t('nav.' + x.where!)}</b></a><Icon name="chev" size={16} /></li>)}</ul>}
          </section>
          <details><summary>{t('media.code')}</summary><div className="row"><code className="grow">{snippet}</code><CopyBtn text={snippet} /></div></details>
        </div>
      </div>
    </FormModal>
  );
}

/** One picture after the other gets its description. */
function Describe({ items, onClose }: { items: MediaItem[]; onClose: (changed: boolean) => void }) {
  const [at, setAt] = useState(0);
  const [changed, setChanged] = useState(false);
  const next = (saved: boolean) => { setChanged(changed || saved); if (at + 1 < items.length) setAt(at + 1); else onClose(changed || saved); };
  return <DescribeOne key={at} item={items[at]!} at={at + 1} of={items.length} onNext={next} onClose={() => onClose(changed)} />;
}
function DescribeOne({ item, at, of, onNext, onClose }: { item: MediaItem; at: number; of: number; onNext: (saved: boolean) => void; onClose: () => void }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const alt = useAlt(item);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alt.form[alt.def]?.trim() || busy) return;
    setBusy(true);
    const ok = await run(() => site.call('media.update', alt.patch), at === of ? undefined : '');
    setBusy(false);
    if (ok) onNext(true);
  };
  return (
    <FormModal wide dirty={alt.dirty} title={t('media.describeOf', { at, of })} onClose={onClose} footer={<><Btn onClick={() => onNext(false)}>{t('media.skip')}</Btn><Btn kind="pri" type="submit" form="describe" busy={busy} disabled={!alt.form[alt.def]?.trim()}>{t(at === of ? 'common.save' : 'media.saveNext')}</Btn></>}>
      {/* Enter goes on to the next picture; a description is one sentence. */}
      <form id="describe" className="grid g2 file-e" onSubmit={save} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.requestSubmit(); } }}>
        <div className="stack"><div className="mid file-v"><Thumb m={item} /></div><p className="sub wrap-any">{fileName(item.path)}</p></div>
        <div className="form"><AltFields alt={alt} first /></div>
      </form>
    </FormModal>
  );
}
