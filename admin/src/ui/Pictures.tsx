// Choose a picture: the files of the site in a dialog, with upload. PictureInput is the form field for one picture, MediaGrid the grid that the
// screen "Pictures & files" has too: it draws a thousand files in steps, with small versions of the pictures.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isRaster, siteMedia, variantUrl } from '../../../src/core/media';
import { isVideo } from '../../../src/core/video';
import { fitting } from '../lib/refused';
import { uploadNew } from '../lib/upload';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { draftSrc, type MediaItem } from '../screens/shared';
import { FormModal, useCreate } from './FormModal';
import { Btn, Empty, ErrorBox, Field, Icon, Loading, useLoad } from './kit';
import { Pic } from './parts';
import './Pictures.css';

export interface Picked { src: string; alt: string }

/** The file of a path or an address, without its folders. */
export const fileName = (path: string) => { const n = path.replace(/[?#].*$/, '').split('/').pop() ?? path; try { return decodeURIComponent(n); } catch { return n; } };

/** What stands for a file: the picture itself, the first picture of a video, or the kind of the file. */
export function Thumb({ m }: { m: MediaItem }) {
  const { slug } = useSite();
  // A small picture of its own would be made for it, so only a big one gets one. Light may come through every kind but a photo.
  const Img = m.mime === 'image/jpeg' ? 'img' : Pic;
  if (m.mime.startsWith('image/')) return <Img className={Img === Pic ? 'clear' : undefined} src={isRaster(m.mime) && (m.width ?? 0) > 480 ? siteMedia(variantUrl(m.sha, 480, 'webp'), slug) : draftSrc(m, slug)} alt="" loading="lazy" decoding="async" />;
  if (isVideo(m.mime)) return <span className="film"><video src={draftSrc(m, slug) + '#t=0.1'} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true" /><Icon name="play" size={20} /></span>;
  return <span className="file"><Icon name="page" size={28} />{m.mime.split('/')[1]!.replace(/\+.*/, '').toUpperCase()}</span>;
}

const STEP = 96;
/** `line`: what stands under the name of a file. `chosen`: the path of the one that is marked. */
export function MediaGrid({ items, onOpen, line, chosen }: { items: MediaItem[]; onOpen: (m: MediaItem) => void; line?: (m: MediaItem) => React.ReactNode; chosen?: string }) {
  const t = useT();
  const [n, setN] = useState(STEP);
  const end = useRef<HTMLButtonElement>(null);
  const more = items.length > n;
  useEffect(() => {
    if (!more || !end.current || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((x) => { if (x.some((e) => e.isIntersecting)) setN((was) => was + STEP); }, { rootMargin: '900px' });
    io.observe(end.current);
    return () => io.disconnect();
  }, [more, n]);
  return (
    <>
      <ul className="files">
        {items.slice(0, n).map((m) => (
          <li key={m.path}>
            <button type="button" className={'file-c' + (chosen === m.path ? ' on' : '')} aria-pressed={chosen === undefined ? undefined : chosen === m.path} aria-label={m.path} title={m.path} onClick={() => onOpen(m)}>
              <Thumb m={m} />
              <span className="stack cap"><b className="ellipsis">{fileName(m.path)}</b>{line?.(m)}</span>
            </button>
          </li>
        ))}
      </ul>
      {more && <button ref={end} type="button" className="more-f link" onClick={() => setN((x) => x + STEP)}>{t('media.more', { n: items.length - n })}</button>}
    </>
  );
}

/** The files that a word fits, the newest first. */
export const findFiles = (list: MediaItem[], q: string) => {
  const x = q.trim().toLowerCase();
  return list.filter((m) => !x || [m.path, m.alt ?? '', ...Object.values(m.alts ?? {})].some((y) => y.toLowerCase().includes(x))).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.path.localeCompare(b.path));
};

/** For what takes files that are dropped on it. */
export function useDrop(take: ((files: File[]) => void) | undefined): [boolean, Partial<React.HTMLAttributes<HTMLElement>>] {
  const [over, setOver] = useState(false);
  if (!take) return [false, {}];
  const has = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  return [over, {
    onDragOver: (e) => { if (has(e)) { e.preventDefault(); setOver(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e) => { if (!has(e)) return; e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) take([...e.dataTransfer.files]); },
  }];
}

/** `askAlt`: ask for the description of the picture before it is used. `types`: MIME types that fit (default: every picture). `url`: the address of
 *  a picture on another website may be used too. `ground`: the colour that the picture will stand on, so that a light one can be seen. */
export function MediaPicker({ onPick, onClose, askAlt, types, locale, url, ground }: { onPick: (p: Picked) => void; onClose: () => void; askAlt?: boolean; types?: string[]; locale?: string; url?: boolean; ground?: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const { errs, busy, create, refuse } = useCreate();
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<MediaItem | null>(null);
  const [alt, setAlt] = useState('');
  const [elsewhere, setElsewhere] = useState(false);
  const [address, setAddress] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const list = useLoad(() => site.call<{ media: MediaItem[] }>('media.list', { limit: 1000 }), [site.slug]);
  const fits = (m: MediaItem) => (types ? types.includes(m.mime) : m.mime.startsWith('image/'));
  const altOf = (m: MediaItem) => m.alts?.[locale ?? site.locale] ?? m.alt ?? '';
  const pick = (m: MediaItem) => {
    if (!askAlt) return onPick({ src: m.src, alt: altOf(m) });
    setChosen(m);
    setAlt(altOf(m));
  };
  const upload = async (file: File) => {
    const m = await create(async () => uploadNew<MediaItem>(site.call, fitting(file, t)), t('media.uploaded', { n: 1 }));
    if (!m) return;
    list.reload();
    if (fits(m)) pick(m); else refuse(t('pic.wrongType'));
  };
  const can = s.can('media.upload');
  const [over, drop] = useDrop(can ? (f) => void upload(f[0]!) : undefined);
  const all = useMemo(() => (list.data?.media ?? []).filter(fits), [list.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => findFiles(all, q), [all, q]);
  // In the body, not in the form that holds the field: Enter in the search must not send that form.
  return createPortal(
    <FormModal wide dirty={!!askAlt && !!chosen && alt !== altOf(chosen)} title={t('pic.title')} onClose={onClose} errs={errs} start={url && <button type="button" className="link" aria-expanded={elsewhere} onClick={() => setElsewhere((x) => !x)}>{t('pic.elsewhere')}</button>} footer={askAlt && chosen && <Btn kind="pri" onClick={() => onPick({ src: chosen.src, alt: alt.trim() })}>{t('pic.insert')}</Btn>}>
      <div className={'stack takes' + (over ? ' over' : '')} style={onGround(ground)} {...drop}>
        <div className="row wrap">
          <label className="find-in grow"><Icon name="search" size={16} /><input type="search" placeholder={t('media.find')} aria-label={t('media.find')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
          {can && <>
            <Btn icon="upload" busy={busy} onClick={() => input.current?.click()}>{t('pic.upload')}</Btn>
            <input ref={input} type="file" hidden accept={types?.join(',') ?? 'image/*'} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
          </>}
        </div>
        {elsewhere && <form className="row" onSubmit={(e) => { e.preventDefault(); if (address.trim()) onPick({ src: address.trim(), alt: '' }); }}><input className="inp" type="url" autoFocus inputMode="url" aria-label={t('pic.address')} placeholder="https://…" value={address} onChange={(e) => setAddress(e.target.value)} /><Btn type="submit" disabled={!address.trim()}>{t('pic.use')}</Btn></form>}
        {askAlt && chosen && <Field label={t('pic.alt')} hint={t('pic.altHint')}><input className="inp" autoFocus maxLength={300} value={alt} onChange={(e) => setAlt(e.target.value)} /></Field>}
        {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : shown.length === 0 ? <Empty icon="image" title={t(q ? 'media.nothing' : 'pic.none')} />
          : <MediaGrid key={q} items={shown} onOpen={pick} chosen={askAlt ? chosen?.path ?? '' : undefined} />}
      </div>
    </FormModal>, document.body);
}

const onGround = (ground: string | undefined) => (ground ? { '--ground': ground } as React.CSSProperties : undefined);
/** `url`: a picture on another website may be used too. `required`: it can be changed but not removed. `ground`: as in MediaPicker. */
export function PictureInput({ value, onChange, onPick, url, required, types, label, readOnly, ground }: { value: string; onChange: (v: string) => void; onPick?: (p: Picked) => void; url?: boolean; required?: boolean; types?: string[]; label: string; readOnly?: boolean; ground?: string }) {
  const t = useT();
  const site = useSite();
  const [open, setOpen] = useState(false);
  const thumb = /^(\/media\/|https:\/\/)./.test(value);
  const inner = thumb ? <Pic src={siteMedia(value, site.slug)} alt="" /> : <Icon name="image" size={22} />;
  return (
    <div className="row pic" style={thumb ? onGround(ground) : undefined}>
      {readOnly ? <span className="mid pic-thumb">{inner}</span> : <button type="button" className="mid pic-thumb" tabIndex={-1} aria-hidden="true" onClick={() => setOpen(true)}>{inner}</button>}
      <div className="stack pic-b">
        {value && <span className="sub mono ellipsis" title={value}>{value.startsWith('/media/') ? fileName(value) : value}</span>}
        {!readOnly && <div className="row wrap">
          <Btn small icon="image" aria-label={t(value ? 'pic.changeOf' : 'pic.chooseOf', { name: label })} onClick={() => setOpen(true)}>{t(value ? 'pic.change' : 'pic.choose')}</Btn>
          {value && !required && <Btn small kind="ghost" aria-label={t('common.removeOf', { name: label })} onClick={() => onChange('')}>{t('common.remove')}</Btn>}
        </div>}
      </div>
      {open && <MediaPicker types={types} url={url} ground={ground} onClose={() => setOpen(false)} onPick={(p) => { setOpen(false); onChange(p.src); onPick?.(p); }} />}
    </div>
  );
}
