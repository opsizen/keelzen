// The versions of a product: what buyers download, with the notes that they read. A file goes to the website in parts and goes on after a break; the release asks who hears of it.
import { useEffect, useId, useRef, useState } from 'react';
import { api, isCutOff } from '../lib/api';
import { useSiteFmt } from '../lib/fmt';
import { langName } from '../lib/langs';
import { fileName, MAX_PRODUCT_BYTES, uploadProduct } from '../lib/productUpload';
import { Said } from '../lib/refused';
import { useSession, useSite } from '../lib/session';
import type { ProductMore, Version } from '../lib/shop';
import { useI18n, useT } from '../i18n';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, ErrorBox, Field, Icon, Loading, Tag, useAction, useConfirm, useLoad } from '../ui/kit';
import { Drop } from '../ui/parts';
import { loc, same, type Localized } from './shared';

const TAG = { draft: 'mute', released: 'ok', withdrawn: 'warn' } as const;

export function Versions({ product: p, versions, onEdit, onRelease, reload }: { product: ProductMore; versions: Version[]; onEdit: (version?: Version) => void; onRelease: (version: Version) => void; reload: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const confirm = useConfirm();
  const can = s.can('products.versions.release');
  const act = async (cmd: string, v: Version, ask: string, ok: string, done: string) => {
    if (await confirm(t(ask, { version: v.version }), { danger: true, ok: t(ok) }) && await run(() => site.call(cmd, { product: p.id, version: v.version }), t(done))) reload();
  };
  return (
    <Card title={t('shop.versions')} pad={false} actions={can && <Btn small icon="plus" onClick={() => onEdit()}>{t('shop.version.new')}</Btn>}>
      {!versions.length ? <div className="nothing"><Icon name="box" size={28} /><p>{t('shop.version.empty')}</p></div> : (
        <ul className="rows versions">{versions.map((v) => {
          const ready = v.files.length > 0 && !v.uploads.length, mails = [v.emails.sent > 0 && t('mail.sentN', { n: v.emails.sent }), v.emails.waiting > 0 && t('mail.waitsN', { n: v.emails.waiting }), v.emails.failed > 0 && t('leads.failedN', { n: v.emails.failed })].filter(Boolean);
          return (
            <li key={v.version}>
              <div className="grow">
                <p className="row wrap"><b>{v.version}</b><Tag kind={TAG[v.status]}>{t('shop.v.' + v.status)}</Tag>{v.releasedAt && <time>{fmt.dateOnly(v.releasedAt)}</time>}</p>
                {v.files.map((f) => <p key={f.file} className="sub wrap-any">{f.file} · {fmt.bytes(f.size)}</p>)}
                {v.uploads.map((f) => <p key={f.file} className="sub warn-t">{t('shop.version.broken', { file: f.file, done: fmt.bytes(f.received) })}</p>)}
                {loc(v.notes, site.locale) && <p className="clamp version-n">{loc(v.notes, site.locale)}</p>}
                {mails.length > 0 && <p className="sub">{mails.join(' · ')}</p>}
              </div>
              {can && v.status !== 'released' && ready && <Btn small kind="pri" onClick={() => onRelease(v)}>{t('shop.release')}</Btn>}
              {can && !ready && <Btn small onClick={() => onEdit(v)}>{t('shop.version.go')}</Btn>}
              {can && <Drop className="icon-btn" label={<><Icon name="dots" /><span className="vh">{t('list.moreOf', { name: v.version })}</span></>}>{(close) => <>
                <button type="button" className="drop-i" onClick={() => { close(); onEdit(v); }}><Icon name="edit" size={17} />{t('common.edit')}</button>
                {v.status === 'released' && <button type="button" className="drop-i" onClick={() => { close(); void act('products.versions.withdraw', v, 'shop.withdrawAsk', 'shop.withdraw', 'shop.withdrawn'); }}><Icon name="undo" size={17} />{t('shop.withdraw')}</button>}
                <button type="button" className="drop-i bad" onClick={() => { close(); void act('products.versions.delete', v, 'shop.version.deleteAsk', 'common.delete', 'shop.version.deleted'); }}><Icon name="trash" size={17} />{t('common.delete')}</button>
              </>}</Drop>}
            </li>
          );
        })}</ul>
      )}
    </Card>
  );
}

/** One file on its way; `failed`: why it stopped. */
interface Sending { file: File; sent: number; failed?: unknown }

/** A new version, or the notes and files of one that is there. The file goes on its way as soon as it is chosen, while somebody writes the notes. */
export function VersionDialog({ product: p, versions, version, reload, onClose }: { product: ProductMore; versions: Version[]; version?: Version; reload: () => void; onClose: () => void }) {
  const { t, lang } = useI18n();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const form = useId(), pick = useRef<HTMLInputElement>(null);
  const { locales } = site.info!.settings;
  const now = version && versions.find((v) => v.version === version.version), stored = now?.notes ?? '';
  const inEach = (x: Localized): Record<string, string> => (typeof x === 'string' ? Object.fromEntries(locales.map((l) => [l, x])) : x);
  const [label, setLabel] = useState(version?.version ?? (versions.length ? '' : '1.0')), [start] = useState(() => inEach(stored)), [notes, setNotes] = useState(start);
  /** The version is there from the first part of a file on, and keeps its name then. */
  const [begun, setBegun] = useState(!!version);
  const [sending, setSending] = useState<Sending>(), busyFile = !!sending && !sending.failed;
  const { errs, busy, create, refuse } = useCreate(['version', 'notes']);
  const stop = useRef<AbortController>(undefined);
  useEffect(() => () => stop.current?.abort(), []);
  const mine = versions.find((v) => v.version === label.trim()), files = mine && begun ? mine.files : [], open = mine && begun ? mine.uploads : [], fixed = mine?.status === 'released' && begun;
  const named = () => {
    const name = label.trim();
    if (!name) throw new Said(t('refused.required'), 'version');
    if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/.test(name)) throw new Said(t('shop.version.badName'), 'version');
    if (!begun && versions.some((v) => v.version === name)) throw new Said(t('shop.version.taken'), 'version');
    return name;
  };
  const send = async (file: File) => {
    // With the empty one, what was wrong before goes from its field; a wrong name comes back to it.
    const name = await create(async () => { if (file.size > MAX_PRODUCT_BYTES) throw new Said(t('refused.tooLarge', { mb: MAX_PRODUCT_BYTES / 1024 / 1024 })); if (!file.size) throw new Said(t('refused.emptyFile')); return named(); }, '');
    if (!name) return;
    setBegun(true);
    const { signal } = stop.current = new AbortController();
    setSending({ file, sent: 0 });
    try {
      await uploadProduct((cmd, input) => api.call(cmd, input, site.slug, signal), { product: p.id, version: name, file }, { signal, sent: (sent) => { if (!signal.aborted) setSending({ file, sent }); } });
      if (signal.aborted) return;
      setSending(undefined);
      reload();
    } catch (failed) {
      if (!signal.aborted) setSending((x) => x && { ...x, failed });
    }
  };
  const remove = async (file: string) => { if (await run(() => site.call('products.versions.set', { product: p.id, version: label.trim(), removeFiles: [file] }), '')) reload(); };
  const save = async () => {
    if (busyFile) return refuse(t('shop.version.wait'));
    const written = Object.fromEntries(Object.entries(notes).filter(([, x]) => x.trim()));
    const ok = await create(async () => site.call('products.versions.set', { product: p.id, version: named(), ...(same(notes, start) && begun ? {} : { notes: locales.length > 1 ? written : notes[locales[0]!] ?? '' }) }), t('common.saved'));
    if (ok) onClose();
  };
  return (
    <FormModal wide dirty={busyFile || !same(notes, start) || (!begun && !!label && label !== '1.0')} title={version ? t('shop.version.of', { version: version.version }) : t('shop.version.new')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form={form} busy={busy}>{t('common.save')}</Btn>}>
      <form id={form} className="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label={t('shop.version.name')} hint={t('shop.version.nameHint')} error={errs.version}><input className="inp" autoFocus={!version} readOnly={begun} maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <div className="field" role="group" aria-label={t('shop.version.files')}>
          <span className="lbl">{t('shop.version.files')}</span>
          {files.map((f) => <p key={f.file} className="row between"><span className="wrap-any">{f.file} <span className="sub">{fmt.bytes(f.size)}</span></span>{!fixed && <button type="button" className="icon-btn" aria-label={t('common.removeOf', { name: f.file })} onClick={() => void remove(f.file)}><Icon name="x" size={16} /></button>}</p>)}
          {open.filter((f) => !sending || fileName(sending.file.name) !== f.file).map((f) => <div key={f.file} className="note warn"><span className="grow">{t('shop.version.again', { file: f.file, done: fmt.bytes(f.received) })}</span><button type="button" className="icon-btn" aria-label={t('common.removeOf', { name: f.file })} onClick={() => void remove(f.file)}><Icon name="x" size={16} /></button></div>)}
          {sending && (
            <div className="stack sending" role="status">
              <p className="row between"><span className="wrap-any">{sending.file.name}</span><span className="sub nowrap">{t('shop.version.sent', { done: fmt.bytes(sending.sent), all: fmt.bytes(sending.file.size) })}</span></p>
              <progress aria-label={sending.file.name} max={sending.file.size} value={sending.sent} />
              {!!sending.failed && <>{isCutOff(sending.failed) ? <p className="note bad" role="alert"><Icon name="warn" /><span>{t('shop.version.cut')}</span></p> : <ErrorBox error={sending.failed} />}<div><Btn icon="upload" onClick={() => void send(sending.file)}>{t('shop.version.go')}</Btn></div></>}
            </div>
          )}
          {fixed ? <span className="hint">{t('shop.version.fixed')}</span> : <>
            <input ref={pick} type="file" hidden aria-label={t('shop.version.choose')} onChange={(e) => { const [file] = e.target.files ?? []; e.target.value = ''; if (file) void send(file); }} />
            {!busyFile && files.length < 5 && <div><Btn icon="upload" onClick={() => pick.current?.click()}>{t('shop.version.choose')}</Btn></div>}
            <span className="hint">{t('shop.version.filesHint', { mb: MAX_PRODUCT_BYTES / 1024 / 1024 })}</span>
          </>}
        </div>
        {locales.map((l) => <Field key={l} label={locales.length > 1 ? t('settings.inLanguage', { label: t('shop.notes'), language: langName(l, lang) }) : t('shop.notes')} hint={l === locales.at(-1) ? t('shop.notesHint') : undefined} error={l === locales[0] ? errs.notes : undefined}><textarea className="inp grows" lang={l} rows={4} maxLength={5000} value={notes[l] ?? ''} onChange={(e) => setNotes({ ...notes, [l]: e.target.value })} /></Field>)}
      </form>
    </FormModal>
  );
}

/** The question before buyers get a version: how many hear of it, asked of the server now, and whether they do at all. */
export function ReleaseDialog({ product: p, version: v, onClose }: { product: ProductMore; version: Version; onClose: () => void }) {
  const t = useT();
  const site = useSite();
  const [write, setWrite] = useState(true);
  const { errs, busy, create } = useCreate();
  const load = useLoad(() => site.call<{ versions: Version[] }>('products.versions.list', { product: p.id }).then((r) => r.versions.find((x) => x.version === v.version)?.emails.next ?? 0), [v.version]);
  const n = load.data, notify = !!n && write;
  const release = async () => { if (await create(() => site.call('products.versions.release', { product: p.id, version: v.version, notify }), t('shop.release.done', { version: v.version }))) onClose(); };
  return (
    <FormModal dirty={false} title={t('shop.release.title', { version: v.version })} onClose={onClose} errs={errs} footer={<Btn kind="pri" busy={busy} disabled={n === undefined} onClick={() => void release()}>{notify ? t('shop.release.write', { n }) : t('shop.release')}</Btn>}>
      <p>{t('shop.release.text')}</p>
      {load.error ? <ErrorBox error={load.error} onRetry={load.reload} /> : n === undefined ? <Loading /> : !n ? <p className="sub">{t('shop.release.nobody')}</p> : (
        <fieldset>
          <legend>{t('shop.release.who')}</legend>
          <label className="choice"><input type="radio" name="write" checked={write} onChange={() => setWrite(true)} /><span><b>{t('shop.release.yes', { n })}</b><span className="hint">{t('shop.release.yesHint')}</span></span></label>
          <label className="choice"><input type="radio" name="write" checked={!write} onChange={() => setWrite(false)} /><span><b>{t('shop.release.no')}</b><span className="hint">{t('shop.release.noHint')}</span></span></label>
          {/* While email does not reach buyers, the page of an order promises none. */}
          {!write && !p.noEmail && <p className="note" role="status"><Icon name="info" /><span>{t('shop.release.promised')}</span></p>}
        </fieldset>
      )}
    </FormModal>
  );
}
