// Files that belong to the site and its look, on the Design screen: its own fonts, and its scripts. A script runs in the browser of every
// visitor, so only an admin reads, sets or deletes one; everybody else sees which there are and who set them.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { slugify } from '../../../src/core/util';
import { ApiError, errText } from '../lib/api';
import { useClash } from '../lib/clash';
import { useSiteFmt } from '../lib/fmt';
import { useLiveMaybe } from '../lib/live';
import { facesOf, near, type Font } from '../lib/look';
import { useSession, useSite } from '../lib/session';
import { toBase64 } from '../lib/upload';
import { directory, type MadeBy, type Who } from '../lib/who';
import { useT } from '../i18n';
import { Btn, Card, Empty, ErrorBox, Field, fieldErrors, Icon, Loading, Modal, Tag, useAction, useConfirm, useLoad, useToast } from '../ui/kit';
import { loadFaces } from '../lib/still';
import { Face, NotLive, useWho } from '../ui/parts';
import { actorName } from './shared';

interface Script { id: string; elements: string[]; everywhere: boolean; description?: string; bytes: number; by?: string; at?: string; live: boolean }

/** "Brand Sans Bold.woff2" → "brand-sans-bold"; '' when the name has no Latin letters, and somebody writes the id. */
const idFrom = (name: string) => slugify(name.replace(/\.[^.]*$/, '')).slice(0, 60);

/** Every font under a name of its own, "kz-<id>", so that the admin can write its name in its own letters. A file comes when a letter needs it. */
export function useFontFaces(fonts: Font[]) {
  const { slug } = useSite();
  useEffect(() => {
    if (typeof FontFace === 'undefined') return;
    const faces = fonts.filter((f) => !f.site).flatMap((f) => [...new Set([400, 700].map((w) => near(f.weights, w)))].map((w) => new FontFace(`kz-${f.id}`, `url(/_kz/fonts/${f.id}-latin-${w}-normal.woff2)`, { weight: String(w) })));
    for (const x of faces) document.fonts.add(x);
    for (const f of fonts) if (f.site) loadFaces(document, facesOf(f).map((x) => ({ ...x, family: `kz-${f.id}` })), slug, f.family + SAMPLE);
    return () => { for (const x of [...document.fonts]) if (x.family.replace(/"/g, '').startsWith('kz-')) document.fonts.delete(x); };
  }, [fonts, slug]);
}
const SAMPLE = 'Aa Bb Cc 0123456789';

/** Who set something of the site last, and when; and whether visitors have it already. */
function useMade(entity: 'font' | 'script') {
  const site = useSite();
  const live = useLiveMaybe();
  const list = useLoad(async () => (await site.call<{ revisions?: { entityId: string; actor: string; by?: MadeBy; at: string }[] }>('revisions.list', { entity, limit: 200 })).revisions ?? [], [site.slug, live?.changes.length]);
  return (id: string): { who?: Who; at?: string; waits: boolean } => {
    const waits = live?.changes.find((c) => c.key === `${entity}:${id}`);
    const last = list.data?.find((r) => r.entityId === id);
    return { who: waits?.who ?? (last && directory([], list.data!)(last.actor, last.by)), at: waits?.at ?? last?.at, waits: !!waits };
  };
}
function Made({ who, at, children }: { who?: Who; at?: string; children?: ReactNode }) {
  const fmt = useSiteFmt();
  const name = useWho();
  return <div className="made row wrap sub">{who && <><Face who={who} size={24} /><span>{name(who)}{at && <> · <time title={fmt.date(at)}>{fmt.relative(at)}</time></>}</span></>}{children}</div>;
}

/** `onGone` gets what was deleted, for the way back. */
export function FontFiles({ fonts, used = [], onChange, onGone }: { fonts: Font[]; used?: string[]; onChange: (fonts: Font[]) => void; onGone: (text: string) => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const made = useMade('font');
  if (!s.has('fonts.upload')) return null;
  const own = fonts.filter((f) => f.site);
  const reload = async () => onChange((await site.call<{ fonts: Font[] }>('fonts.list')).fonts);
  const remove = async (f: Font) => {
    if (!(await confirm(t('fonts.confirmDelete', { name: f.family }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('fonts.delete', { family: f.id }), '')) { await reload(); onGone(t('fonts.deleted')); }
  };
  return (
    <Card title={t('fonts.title')} pad={false} actions={s.can('fonts.upload') && <Btn small icon="upload" onClick={() => setAdding(true)}>{t('fonts.add')}</Btn>}>
      {own.length === 0 ? <Empty icon="palette" title={t('fonts.none')}>{t('fonts.noneHint')}</Empty> : (
        <ul className="rows own">
          {own.map((f) => {
            const m = made(f.id);
            return (
              <li key={f.id}>
                <span className="tile k-design" aria-hidden="true" style={{ fontFamily: `"kz-${f.id}"` }}>Aa</span>
                <div className="grow">
                  <b>{f.family}</b> {used.includes(f.id) && <Tag kind="ok">{t('fonts.used')}</Tag>} <NotLive of={`font:${f.id}`} />
                  <small className="sub block">{t('fonts.files', { n: f.files!.length, size: fmt.bytes(f.files!.reduce((n, x) => n + x.bytes, 0)) })}{f.license && <> · {f.license}</>} · <code>{f.id}</code></small>
                  <Made {...m} />
                </div>
                {s.can('fonts.delete') && <button type="button" className="icon-btn" aria-label={t('common.deleteOf', { name: f.family })} onClick={() => remove(f)}><Icon name="trash" size={16} /></button>}
              </li>
            );
          })}
        </ul>
      )}
      {adding && <AddFont onClose={() => setAdding(false)} onDone={async () => { setAdding(false); await reload(); }} />}
    </Card>
  );
}

function AddFont({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const site = useSite();
  const toast = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const [family, setFamily] = useState('');
  const [license, setLicense] = useState('');
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(error, t);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      let warnings: string[] = [];
      for (const f of files) warnings = (await site.call<{ warnings?: string[] }>('fonts.upload', { family, data: await toBase64(f), ...(license.trim() ? { license: license.trim() } : {}) })).warnings ?? [];
      for (const w of warnings) toast(w, 'info');
      toast(t('fonts.added'), 'ok');
      await onDone();
    } catch (x) { setError(x); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('fonts.add')} onClose={onClose} footer={<><Btn onClick={onClose}>{t('common.cancel')}</Btn><Btn kind="pri" type="submit" form="add-font" busy={busy} disabled={!files.length || !family}>{t('common.add')}</Btn></>}>
      <form id="add-font" className="form" onSubmit={send}>
        <Field label={t('fonts.file')} hint={t('fonts.fileHint')} error={errors.data}>
          <input className="inp" type="file" accept=".woff2,font/woff2" multiple required onChange={(e) => {
            const list = [...(e.target.files ?? [])];
            setFiles(list);
            if (!family && list[0]) setFamily(idFrom(list[0].name).replace(/-(?:latin|variable|regular|bold|\d{3})\b.*$/, ''));
          }} />
        </Field>
        <Field label={t('fonts.family')} hint={t('fonts.familyHint')} error={errors.family}><input className="inp" required pattern="[a-z0-9][a-z0-9\-]*" value={family} onChange={(e) => setFamily(e.target.value)} /></Field>
        <Field label={t('fonts.license')} hint={t('fonts.licenseHint')} error={errors.license}><input className="inp" maxLength={300} value={license} onChange={(e) => setLicense(e.target.value)} /></Field>
        {error !== undefined && !Object.keys(errors).length && <ErrorBox error={error} />}
      </form>
    </Modal>
  );
}

export function Scripts({ version = 0, onGone }: { version?: number; onGone: (text: string) => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const confirm = useConfirm();
  const list = useLoad(async () => (s.has('scripts.list') ? (await site.call<{ scripts: Script[] }>('scripts.list')).scripts : []), [site.slug, version]);
  const [editing, setEditing] = useState<Script | 'new' | null>(null);
  const made = useMade('script');
  if (!s.has('scripts.list')) return null;
  const admin = s.can('scripts.set');
  const remove = async (x: Script) => {
    if (!(await confirm(t('scripts.confirmDelete', { name: x.id }), { danger: true, ok: t('common.delete') }))) return;
    if (await run(() => site.call('scripts.delete', { id: x.id }), '')) { list.reload(); onGone(t('scripts.deleted')); }
  };
  return (
    <Card title={t('scripts.title')} pad={false} actions={admin && <Btn small icon="plus" onClick={() => setEditing('new')}>{t('common.add')}</Btn>}>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.length === 0 ? <Empty icon="code" title={t('scripts.none')}>{t(admin ? 'scripts.noneHint' : 'scripts.adminOnly')}</Empty> : (
        <>
          <ul className="rows own">
            {list.data.map((x) => {
              const m = made(x.id);
              return (
                <li key={x.id}>
                  <span className="tile k-design" aria-hidden="true"><Icon name="code" size={22} /></span>
                  <div className="grow">
                    <b>{x.id}</b> {x.live ? <Tag kind="ok">{t('publish.live')}</Tag> : m.waits ? <NotLive of={`script:${x.id}`} /> : <Tag>{t('state.notLive')}</Tag>}
                    {x.description && <p className="wrap-any">{x.description}</p>}
                    <small className="sub block">{x.elements.map((n) => `<${n}>`).join(' ')}{x.elements.length > 0 && x.everywhere && ' · '}{x.everywhere && t('scripts.everywhere')} · {fmt.bytes(x.bytes)}</small>
                    <Made who={m.who ?? (x.by ? { name: actorName(x.by) } : undefined)} at={m.at ?? x.at} />
                  </div>
                  {s.can('scripts.get') && admin && <button type="button" className="icon-btn" aria-label={t('common.editOf', { name: x.id })} onClick={() => setEditing(x)}><Icon name="edit" size={16} /></button>}
                  {s.can('scripts.delete') && <button type="button" className="icon-btn" aria-label={t('common.deleteOf', { name: x.id })} onClick={() => remove(x)}><Icon name="trash" size={16} /></button>}
                </li>
              );
            })}
          </ul>
          {!admin && <p className="box-b sub">{t('scripts.adminOnly')}</p>}
        </>
      )}
      {editing && <ScriptDialog script={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); list.reload(); }} />}
    </Card>
  );
}

function ScriptDialog({ script, onClose, onDone }: { script?: Script; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const mayOverwrite = useClash();
  const site = useSite();
  const toast = useToast();
  const confirm = useConfirm();
  const [id, setId] = useState(script?.id ?? '');
  const [description, setDescription] = useState(script?.description ?? '');
  const [elements, setElements] = useState(script?.elements.join(' ') ?? '');
  const [everywhere, setEverywhere] = useState(!!script?.everywhere && script.elements.length > 0);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const typed = useRef<string>(undefined);
  const was = useLoad(async () => (script ? (await site.call<{ code: string }>('scripts.get', { id: script.id })).code : ''), [script?.id]);
  const [code, setCode] = useState<string>();
  const text = code ?? was.data ?? '';
  const errors = fieldErrors(error, t);
  const close = async () => { if (code === undefined || code === was.data || (await confirm(t('common.confirmLeave'), { danger: true, ok: t('common.leave') }))) onClose(); };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const names = elements.split(/[\s,，、<>]+/).filter(Boolean);
    try {
      // Somebody stored other code since this dialog read it.
      if (script && (await site.call<{ code: string }>('scripts.get', { id: script.id })).code !== was.data && !(await mayOverwrite('script', script.id))) return;
      const r = await site.call<{ warnings?: string[] }>('scripts.set', { id, code: text, everywhere, ...(names.length ? { elements: names } : {}), ...(description.trim() ? { description: description.trim() } : {}) });
      for (const w of r.warnings ?? []) toast(w, 'bad');
      toast(t('scripts.saved'), 'ok');
      onDone();
    } catch (x) {
      setError(x);
      if (!(x instanceof ApiError)) toast(errText(x), 'bad');
    } finally { setBusy(false); }
  };
  return (
    <Modal wide title={script ? script.id : t('scripts.new')} onClose={() => void close()} footer={<><Btn onClick={() => void close()}>{t('common.cancel')}</Btn><Btn kind="pri" type="submit" form="set-script" busy={busy} disabled={!id || !text}>{t('common.save')}</Btn></>}>
      <form id="set-script" className="form" onSubmit={send}>
        <div className="note warn">{t('scripts.warning')}</div>
        {!script && <Field label={t('scripts.id')} error={errors.id}><input className="inp" required pattern="[a-z0-9][a-z0-9\-]*" value={id} onChange={(e) => { typed.current = e.target.value; setId(e.target.value); }} /></Field>}
        <Field label={t('scripts.description')} error={errors.description}><input className="inp" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label={t('scripts.file')}>
          <input className="inp" type="file" accept=".js,text/javascript" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setCode(await f.text());
            if (!script && !typed.current) setId(idFrom(f.name));
          }} />
        </Field>
        <Field label={t('scripts.code')} error={errors.code}>
          {was.error ? <ErrorBox error={was.error} onRetry={was.reload} /> : <textarea className="inp mono" rows={14} spellCheck={false} required value={text} onChange={(e) => setCode(e.target.value)} />}
        </Field>
        <Field label={t('scripts.elements')} hint={t('scripts.elementsHint')} error={errors.elements}><input className="inp mono" value={elements} placeholder="my-logo" onChange={(e) => setElements(e.target.value)} /></Field>
        <label className="check"><input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />{t('scripts.onEveryPage')}</label>
        {error !== undefined && !Object.keys(errors).length && <ErrorBox error={error} />}
      </form>
    </Modal>
  );
}
