// Choose a picture: the media of the site in a dialog, with upload. PictureInput is the form field for one picture.
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { siteMedia } from '../../../src/core/media';
import { MAX_MEDIA_BYTES, uploadNew } from '../lib/upload';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { draftSrc, type MediaItem } from '../screens/shared';
import { FormModal } from './FormModal';
import { Btn, Empty, ErrorBox, Field, Icon, Loading, useAction, useLoad, useToast } from './kit';

export interface Picked { src: string; alt: string }

/** `askAlt`: ask for the description of the picture before it is used. `types`: MIME types that fit (default: every picture). */
export function MediaPicker({ onPick, onClose, askAlt, types, locale }: { onPick: (p: Picked) => void; onClose: () => void; askAlt?: boolean; types?: string[]; locale?: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<MediaItem | null>(null);
  const [alt, setAlt] = useState('');
  const [busy, setBusy] = useState(false);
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
    if (file.size > MAX_MEDIA_BYTES) return toast(t('media.tooLarge', { name: file.name }), 'bad');
    setBusy(true);
    const m = await run(() => uploadNew<MediaItem>(site.call, file), t('media.uploaded', { n: 1 }));
    setBusy(false);
    if (!m) return;
    list.reload();
    if (fits(m)) pick(m); else toast(t('pic.wrongType'), 'bad');
  };
  const shown = (list.data?.media ?? []).filter((m) => fits(m) && (!q || `${m.path} ${m.alt ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  // In the body, not in the form that holds the field: Enter in the search must not send that form.
  return createPortal(
    <FormModal wide dirty={!!askAlt && !!chosen && alt !== altOf(chosen)} title={t('pic.title')} onClose={onClose} footer={askAlt && chosen && <Btn kind="pri" onClick={() => onPick({ src: chosen.src, alt: alt.trim() })}>{t('pic.insert')}</Btn>}>
      <div className="stack">
        <div className="row wrap">
          <input className="inp sm grow" type="search" placeholder={t('common.filter')} aria-label={t('common.filter')} value={q} onChange={(e) => setQ(e.target.value)} />
          {s.can('media.upload') && <>
            <Btn small icon="upload" busy={busy} onClick={() => input.current?.click()}>{t('pic.upload')}</Btn>
            <input ref={input} type="file" hidden accept={types?.join(',') ?? 'image/*'} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
          </>}
        </div>
        {askAlt && chosen && <Field label={t('pic.alt')} hint={t('pic.altHint')}><input className="inp" autoFocus maxLength={300} value={alt} onChange={(e) => setAlt(e.target.value)} /></Field>}
        {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : shown.length === 0 ? <Empty icon="image" title={t('pic.none')} /> : (
          <ul className="media-grid pick">
            {shown.map((m) => (
              <li key={m.path}>
                <button type="button" className={'media-card' + (chosen?.path === m.path ? ' on' : '')} aria-pressed={askAlt ? chosen?.path === m.path : undefined} aria-label={m.path} onClick={() => pick(m)}>
                  <img src={draftSrc(m, site.slug)} alt="" loading="lazy" decoding="async" />
                  <span className="cap"><b className="ellipsis">{m.path}</b></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </FormModal>, document.body);
}

/** `url`: the field also takes the address of a picture elsewhere, so it can be typed. `required`: it can be changed but not removed. */
export function PictureInput({ value, onChange, onPick, url, required, types, label, readOnly }: { value: string; onChange: (v: string) => void; onPick?: (p: Picked) => void; url?: boolean; required?: boolean; types?: string[]; label: string; readOnly?: boolean }) {
  const t = useT();
  const site = useSite();
  const [open, setOpen] = useState(false);
  // Only a finished address is shown: a half typed one would ask the server for files that do not exist.
  const thumb = /^(\/media\/|https:\/\/).+\.\w{3,4}$/.test(value);
  return (
    <div className="pic">
      <span className="pic-thumb">{thumb ? <img src={siteMedia(value, site.slug)} alt="" /> : <Icon name="image" size={22} />}</span>
      <div className="pic-b">
        {!readOnly && <div className="row wrap">
          <Btn small icon="image" aria-label={`${value ? t('pic.change') : t('pic.choose')}: ${label}`} onClick={() => setOpen(true)}>{value ? t('pic.change') : t('pic.choose')}</Btn>
          {value && !required && <Btn small kind="ghost" aria-label={`${t('common.remove')}: ${label}`} onClick={() => onChange('')}>{t('common.remove')}</Btn>}
        </div>}
        {url ? <input className="inp sm mono" aria-label={label} value={value} readOnly={readOnly} placeholder="/media/…" onChange={(e) => onChange(e.target.value)} /> : value && <span className="sub mono ellipsis">{value}</span>}
      </div>
      {open && <MediaPicker types={types} onClose={() => setOpen(false)} onPick={(p) => { setOpen(false); onChange(p.src); onPick?.(p); }} />}
    </div>
  );
}
