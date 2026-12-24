// Media: grid, drag & drop upload (lib/upload.ts), alt text, delete. Videos show their first picture, and play in the dialog.
import { useRef, useState } from 'react';
import { cleanName, MAX_MEDIA_BYTES, uploadFile } from '../lib/upload';
import { useTyped } from '../lib/editing';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { useT } from '../i18n';
import { FormModal } from '../ui/FormModal';
import { Btn, Card, CopyBtn, Empty, ErrorBox, Field, Icon, Loading, PageHead, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { draftSrc, type MediaItem } from './shared';
import { isVideo } from '../../../src/core/video';

export default function Media() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const toast = useToast();
  const run = useAction();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const list = useLoad(() => site.call<{ total: number; media: MediaItem[] }>('media.list', { limit: 1000 }), [site.slug]);
  const [drag, setDrag] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [edit, setEdit] = useState<MediaItem | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const canUpload = s.can('media.upload');
  const upload = async (files: FileList | File[]) => {
    const arr = [...files];
    setUploading(arr.length);
    let ok = 0;
    for (const f of arr) {
      if (f.size > MAX_MEDIA_BYTES) { toast(t('media.tooLarge', { name: f.name }), 'bad'); continue; }
      const r = await run(() => uploadFile(site.call, f, cleanName(f.name)), '');
      if (r) ok++;
      setUploading((n) => n - 1);
    }
    setUploading(0);
    if (ok) { toast(t('media.uploaded', { n: ok })); list.reload(); }
  };
  const del = async (m: MediaItem) => {
    if (!(await confirm(t('media.confirmDelete', { path: m.path }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('media.delete', { path: m.path }), t('media.deleted'))) { setEdit(null); list.reload(); }
  };
  const shown = (list.data?.media ?? []).filter((m) => !q || (m.path + ' ' + (m.alt ?? '')).toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHead title={t('nav.media')} sub={list.data ? t('media.count', { n: list.data.total }) : undefined}
        actions={canUpload && <><Btn kind="pri" icon="upload" busy={uploading > 0} onClick={() => input.current?.click()}>{t('media.upload')}</Btn>
          <input ref={input} type="file" multiple hidden accept="image/*,video/mp4,video/webm,application/pdf" onChange={(e) => { if (e.target.files?.length) void upload(e.target.files); e.target.value = ''; }} /></>} />
      {canUpload && (
        <div className={'drop' + (drag ? ' on' : '')} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}
          onClick={() => input.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') input.current?.click(); }}>
          <Icon name="upload" size={22} />
          <span>{uploading ? t('media.uploading', { n: uploading }) : t('media.dropHint')}</span>
        </div>
      )}
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.media.length === 0 ? (
        <Card><Empty icon="image" title={t('media.empty')}>{t('media.emptyHint')}</Empty></Card>
      ) : (
        <>
          <input className="inp sm filter" type="search" placeholder={t('common.filter')} aria-label={t('common.filter')} value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="media-grid">
            {shown.map((m) => (
              <li key={m.path}>
                <button type="button" className="media-card" onClick={() => setEdit(m)} aria-label={m.path}>
                  {m.mime.startsWith('image/') ? <img src={draftSrc(m, site.slug)} alt={m.alt ?? ''} loading="lazy" decoding="async" />
                    : isVideo(m.mime) ? <span className="film"><video src={draftSrc(m, site.slug) + '#t=0.1'} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true" /><Icon name="play" size={22} /></span>
                      : <span className="file"><Icon name="page" size={28} />{m.mime.split('/')[1]}</span>}
                  <span className="cap"><b className="ellipsis">{m.path}</b><small>{m.width ? `${m.width}×${m.height} · ` : ''}{fmt.bytes(m.size)}</small>{!m.alt && m.mime.startsWith('image/') && <small className="warn-t">⚠ {t('media.noAlt')}</small>}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {edit && <EditMedia item={edit} all={list.data?.media ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} onDelete={s.can('media.delete') ? () => del(edit) : undefined} />}
    </>
  );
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

function EditMedia({ item, all, onClose, onSaved, onDelete }: { item: MediaItem; all: MediaItem[]; onClose: () => void; onSaved: () => void; onDelete?: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const settings = site.info?.settings;
  const def = settings?.defaultLocale ?? 'en';
  // Other locales get their own alt text; empty means "use the default-locale text".
  const others = (settings?.locales ?? []).filter((l) => l !== def);
  const { form: { alt, alts }, set, dirty } = useTyped({ alt: item.alt ?? '', alts: Object.fromEntries(others.map((l) => [l, item.alts?.[l] ?? ''])) });
  const save = () => site.call('media.update', others.length ? { path: item.path, alt: { [def]: alt, ...Object.fromEntries(others.map((l) => [l, alts[l] ?? ''])) } } : { path: item.path, alt });
  const altAttr = alt.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const snippet = isVideo(item.mime) ? videoTag(item, all, altAttr) : `<img src="${item.src}" alt="${altAttr}">`;
  return (
    <FormModal wide dirty={dirty} title={item.path} onClose={onClose} start={onDelete && <Btn kind="bad" icon="trash" onClick={onDelete}>{t('common.delete')}</Btn>}
      footer={s.can('media.update') && <Btn kind="pri" onClick={async () => { if (await run(save)) onSaved(); }}>{t('common.save')}</Btn>}>
      <div className="media-edit">
        {item.mime.startsWith('image/') ? <img src={draftSrc(item, site.slug)} alt={alt} /> : isVideo(item.mime) ? <video src={draftSrc(item, site.slug)} controls playsInline preload="metadata" aria-label={item.path} /> : <Icon name="page" size={48} />}
        <div className="form">
          <Field label={others.length ? `${t('media.alt')} · ${def.toUpperCase()}` : t('media.alt')} hint={t('media.altHint')}><textarea className="inp" rows={3} maxLength={300} value={alt} onChange={(e) => set({ alt: e.target.value })} readOnly={!s.can('media.update')} /></Field>
          {others.map((l) => (
            <Field key={l} label={`${t('media.alt')} · ${l.toUpperCase()}`} hint={t('media.altLocaleHint', { locale: def.toUpperCase() })}>
              <textarea className="inp" rows={2} maxLength={300} lang={l} value={alts[l] ?? ''} placeholder={alt} onChange={(e) => set({ alts: { ...alts, [l]: e.target.value } })} readOnly={!s.can('media.update')} />
            </Field>
          ))}
          <dl className="meta">
            <dt>{t('media.type')}</dt><dd>{item.mime}</dd>
            {item.width ? <><dt>{t('media.size')}</dt><dd>{item.width}×{item.height}</dd></> : null}
            <dt>{t('media.bytes')}</dt><dd>{fmt.bytes(item.size)}</dd>
            <dt>{t('common.created')}</dt><dd>{fmt.date(item.createdAt)}</dd>
          </dl>
          <div className="row"><code className="ellipsis grow">{snippet}</code><CopyBtn text={snippet} /></div>
        </div>
      </div>
    </FormModal>
  );
}
