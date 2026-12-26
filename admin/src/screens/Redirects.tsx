// Redirects: an old address, or a whole folder of them, and the page it leads to now, or that it is gone for good. One line to add one, a paste for
// many, and a check against the live site.
import { useMemo, useState } from 'react';
import { isMediaAddress } from '../../../src/core/media';
import { serverAnswers } from '../../../src/core/urls';
import { shownPath } from '../lib/address';
import { ApiError } from '../lib/api';
import { useTyped, useUnsaved } from '../lib/editing';
import { useLiveMaybe } from '../lib/live';
import { isAbout } from '../lib/log';
import { folderOf, GONE, isFolder, isOutside, losesPart, pathOf, readLines, redirectForm, redirectOf, shownAddress, type Address, type Redirect, type RedirectForm } from '../lib/redirects';
import { detailsOf, told } from '../lib/refused';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Btn, Empty, ErrorBox, Field, Icon, Loading, PageHead, Tag, fieldErrors, useAction, useLoad, useToast } from '../ui/kit';
import { FormModal, useCreate } from '../ui/FormModal';
import { PagePick, useAddresses } from '../ui/PagePick';
import { NotLive } from '../ui/parts';
import { useCommand } from '../ui/UndoBar';
import './Redirects.css';

const STEP = 50;
const CODES = [301, 302, 308, 307] as const;
const MEDIA = '/media/';
const NEW: RedirectForm = { from: '', to: '', code: 301, folder: false, along: false };
type Found = 'works' | 'gone' | 'notLive';
type OpResult = { ok: true } | { ok: false; error: ConstructorParameters<typeof ApiError>[0] };

export default function Redirects() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const live = useLiveMaybe();
  const run = useAction();
  const toast = useToast();
  const erase = useCommand();
  const list = useLoad(() => site.call<{ redirects: Redirect[] }>('redirects.list').then((r) => r.redirects), [site.slug]);
  const pages = useAddresses();
  const [typed, setTyped] = useState('');
  const [only, setOnly] = useState<'' | 'look' | 'auto'>('');
  const [max, setMax] = useState(STEP);
  const [pasting, setPasting] = useState(false);
  const [editing, setEditing] = useState<Redirect>();
  const [found, setFound] = useState<Record<string, Found>>({});
  const [checking, setChecking] = useState(false);
  const can = s.can('redirects.set');
  const all = list.data ?? [];
  const byPath = useMemo(() => new Map((pages.data ?? []).map((a) => [a.path, a])), [pages.data]);
  /** What is wrong with a redirect, as far as the draft tells. */
  const missing = useMemo(() => new Set((live?.warnings ?? []).filter((w) => w.code === 'redirect_target_missing').map((w) => w.where.replace(/^redirect:/, ''))), [live?.warnings]);
  const wrong = (r: Redirect): 'covered' | 'missing' | undefined => (r.state ? undefined : byPath.get(r.from)?.draft === false ? 'covered' : missing.has(r.from) ? 'missing' : undefined);
  const look = (r: Redirect) => !!wrong(r) || found[r.from] === 'gone';
  const q = typed.trim().toLowerCase();
  const kept = all.filter((r) => (only === 'look' ? look(r) : only === 'auto' ? r.auto : true)).filter((r) => !q || `${r.from} ${r.to} ${byPath.get(r.to)?.title ?? ''}`.toLowerCase().includes(q));
  const shown = kept.slice(0, max);
  /** Asks the live version for the old address, and for the page or file that it leads to. */
  const check = async (all: Redirect[]) => {
    const rows = all.filter((r) => !r.state);
    setChecking(true);
    const ask = (path: string) => site.call<{ status: number; location?: string }>('preview.render', { path, as: 'live' });
    const files = (start: string) => site.call<{ media: { path: string }[] }>('media.list', { q: start.slice(0, 80), limit: 1000 }).then((r) => r.media.map((m) => MEDIA + m.path).filter((x) => x.startsWith(MEDIA + start)));
    const seen = new Map<string, Promise<boolean>>();
    const there = (path: string, left = 5): Promise<boolean> => {
      const key = pathOf(path);
      // What the server writes itself, like /sitemap.xml, is there and no page.
      if (isOutside(path) || serverAnswers(key)) return Promise.resolve(true);
      if (!seen.has(key)) seen.set(key, (isMediaAddress(key) ? files(key.slice(MEDIA.length)).then((x) => x.includes(key)) : ask(key).then((r) => (r.location ? left > 0 && there(r.location, left - 1) : r.status < 400))).catch(() => false));
      return seen.get(key)!;
    };
    const todo = [...rows];
    await run(() => Promise.all(Array.from({ length: 4 }, async () => {
      for (let r = todo.shift(); r; r = todo.shift()) {
        const { from, to, code } = r;
        // A folder is asked for something in it that surely has no page; where that leads there is then none either. One that leads to files does so only for those that are there.
        const name = isFolder(to) && to.startsWith(MEDIA) ? (await files(to.slice(MEDIA.length, -1)))[0]?.slice(to.length - 1) : 'keelzen-check';
        const first = name ? await ask(from.replace(/\*$/, name)) : undefined;
        // Whatever leads to something that is gone for good says so at once.
        const is: Found = !first ? 'gone' : first.status === GONE ? 'works' : code === GONE || !first.location ? 'notLive' : isFolder(to) || await there(first.location) ? 'works' : 'gone';
        setFound((x) => ({ ...x, [from]: is }));
      }
    })), '');
    setChecking(false);
  };
  const changed = () => { setFound({}); list.reload(); };
  const del = async ({ from, state }: Redirect) => { const name = shownAddress(from); if (await erase(['redirects.delete', { from }], { goes: [`redirect:${from}`], name, ask: t(state === 'back' ? 'redirects.confirmBack' : 'redirects.confirmDelete', { from: name }) })) { toast(t('redirects.deleted')); changed(); } };
  const n = { '': all.length, look: all.filter(look).length, auto: all.filter((r) => r.auto).length };
  const state = (r: Redirect) => {
    const w = wrong(r), is = found[r.from];
    return (
      <>
        <NotLive of={`redirect:${r.from}`} />
        {r.state ? <Tag>{t('redirects.' + r.state)}</Tag> : w ? <Tag kind="warn">{t('redirects.' + w)}</Tag> : is === 'gone' ? <Tag kind="bad">{t('redirects.missing')}</Tag> : is === 'works' ? <Tag kind="ok">{t('redirects.works')}</Tag> : is === 'notLive' && !live?.changes.some((c) => isAbout(c, `redirect:${r.from}`)) ? <Tag kind="warn">{t('redirects.noAnswer')}</Tag> : null}
        {r.state ? <span className="sub">{t(`redirects.${r.state}Why`, { to: shownAddress(r.to) })}</span> : r.auto && <span className="sub" title={t('redirects.autoHint')}>{t('redirects.auto')}</span>}
        {(r.code === 302 || r.code === 307) && <span className="sub">{t('redirects.forNow')}</span>}
      </>
    );
  };
  return (
    <>
      <PageHead title={t('nav.redirects')} sub={t('redirects.sub')} actions={<>
        {all.length > 0 && s.can('preview.render') && live?.live && <Btn icon="check" busy={checking} onClick={() => check(kept)}>{t('redirects.check')}</Btn>}
        {can && s.can('batch') && <Btn icon="copy" onClick={() => setPasting(true)}>{t('redirects.paste')}</Btn>}
      </>} />
      {can && <Add all={all} pages={pages.data ?? []} onDone={changed} />}
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : !all.length ? (
        <div className="box"><Empty icon="turn" title={t('redirects.empty')}>{t('redirects.emptyHint')}</Empty></div>
      ) : (
        <section className="box">
          {(all.length > 8 || n.look > 0) && (
            <div className="box-h sift">
              <div className="picks" role="group" aria-label={t('common.status')}>{(['', 'look', 'auto'] as const).filter((x) => !x || n[x] > 0 || only === x).map((x) => <button key={x} type="button" className={only === x ? 'on' : ''} aria-pressed={only === x} onClick={() => { setOnly(x); setMax(STEP); }}>{t('redirects.only.' + (x || 'all'))}<span>{n[x]}</span></button>)}</div>
              {all.length > 8 && <label className="find-in"><Icon name="search" size={16} /><input type="search" value={typed} placeholder={t('redirects.find')} aria-label={t('redirects.find')} onChange={(e) => { setTyped(e.target.value); setMax(STEP); }} /></label>}
            </div>
          )}
          {!shown.length ? <Empty icon="search" title={t('redirects.noMatch')} /> : (
            <ul className="rows redir">{shown.map((r) => {
              const name = shownAddress(r.from);
              return (
                <li key={r.from}>
                  <Way of={r} pages={byPath} />
                  <span className="redir-s row wrap">{state(r)}</span>
                  <span className="row redir-d">
                    {can && <button type="button" className="icon-btn" aria-label={t('common.editOf', { name })} title={t('common.edit')} onClick={() => setEditing(r)}><Icon name="edit" size={17} /></button>}
                    {s.can('redirects.delete') && <button type="button" className="icon-btn" aria-label={t('common.deleteOf', { name })} title={t('common.delete')} onClick={() => del(r)}><Icon name="trash" size={17} /></button>}
                  </span>
                </li>
              );
            })}</ul>
          )}
          {kept.length > max && <button type="button" className="more-rows" onClick={() => setMax((x) => x + STEP)}>{t('list.showMore', { n: Math.min(STEP, kept.length - max) })}</button>}
        </section>
      )}
      {editing && <Edit r={editing} pages={pages.data ?? []} onClose={() => setEditing(undefined)} onDone={() => { setEditing(undefined); changed(); }} />}
      {pasting && <Paste all={all} pages={byPath} onClose={() => setPasting(false)} onDone={() => { setPasting(false); changed(); }} onSome={changed} />}
    </>
  );
}

/** The old address, and what is there now for whoever opens it. */
function Way({ of: { from, to, code }, pages }: { of: Pick<Redirect, 'from' | 'to' | 'code'>; pages: Map<string, Address> }) {
  const t = useT();
  const { info } = useSite();
  const page = isOutside(to) ? undefined : pages.get(pathOf(to)), at = shownAddress(to).replace(/^https:\/\//, '');
  return (
    <>
      <span className="redir-a wrap-any">{shownAddress(from)}{isFolder(from) && <small>{t('redirects.folder')}</small>}</span><Icon name="turn" size={16} />
      <span className="redir-b wrap-any">{code === GONE ? t('redirects.gone') : page ? <>{page.title}<small>{shownPath(info, to)}{/[?#].*/.exec(to)?.[0]}</small></> : at}</span>
    </>
  );
}

/** Where it leads and for how long; for what is gone neither. */
function Target({ f, set, pages, error, ...rest }: { f: RedirectForm; set: (patch: Partial<RedirectForm>) => void; pages: Address[]; error?: string; autoFocus?: boolean }) {
  const t = useT();
  if (f.code === GONE) return null;
  return (
    <>
      <Field label={t('redirects.to')} error={error}><PagePick {...rest} aria-label={t('redirects.to')} required placeholder={t('redirects.toPh')} addresses={pages.filter((p) => !p.draft)} value={f.to} onChange={(to) => set(f.folder && isFolder(to) ? { to: folderOf(to), along: true } : { to })} /></Field>
      <Field label={t('redirects.code')}><select className="inp" value={f.code} onChange={(e) => set({ code: Number(e.target.value) })}>{CODES.map((c) => <option key={c} value={c}>{t(`redirects.c${c}`)}</option>)}</select></Field>
    </>
  );
}

/** What else an old address can be: a folder, whose addresses go on to those of another one, and gone. `fixed`: the old address stays as it is. */
function More({ f, set, fixed }: { f: RedirectForm; set: (patch: Partial<RedirectForm>) => void; fixed?: boolean }) {
  const t = useT();
  const { domains = [] } = useSite().info ?? {};
  const like = redirectOf({ ...f, from: f.from.trim() || '/old', to: f.to.trim() || '/new', code: 301, folder: true, along: true }, domains);
  const box = (on: boolean, name: string, change: (on: boolean) => void) => <label className="check"><input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} />{name}</label>;
  return (
    <div className="redir-m">
      {!fixed && box(f.folder, t('redirects.isFolder'), (folder) => set({ folder, along: false }))}
      {f.folder && f.code !== GONE && box(f.along, t('redirects.goAlong', { from: shownAddress(like.from), to: shownAddress(like.to!) }), (along) => set({ along }))}
      {box(f.code === GONE, t('redirects.isGone'), (gone) => set({ code: gone ? GONE : 301 }))}
    </div>
  );
}

/** One redirect in one line. */
function Add({ all, pages, onDone }: { all: Redirect[]; pages: Address[]; onDone: () => void }) {
  const t = useT();
  const site = useSite();
  const run = useAction();
  const [f, setF] = useState(NEW);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useUnsaved(!!(f.from || f.to));
  const set = (patch: Partial<RedirectForm>) => { setErrs({}); setF((x) => ({ ...x, ...patch })); };
  const what = redirectOf(f, site.info?.domains ?? []), lost = losesPart(f.from), typed = !!f.from.trim() && !lost;
  const have = typed ? all.find((r) => r.from === what.from) : undefined;
  const covered = pages.find((p) => typed && p.path === what.from && !p.draft);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lost) return setErrs({ from: t('redirects.p.query') });
    setBusy(true);
    const r = await run(async () => {
      try { return await site.call('redirects.set', what); } catch (x) { setErrs(fieldErrors(x, t)); throw x; }
    }, t('redirects.added'));
    setBusy(false);
    if (r) { setF(NEW); setErrs({}); onDone(); }
  };
  const hint = have ? (have.code === GONE ? t('redirects.haveGone') : t('redirects.have', { to: shownAddress(have.to) })) : covered && t('redirects.isPage', { title: covered.title });
  return (
    <form className="box redir-add" onSubmit={add} aria-label={t('redirects.add')}>
      <Field label={t('redirects.from')} error={errs.from} hint={hint}><input className="inp" required spellCheck={false} autoComplete="off" placeholder="/old-prices.html" value={f.from} onChange={(e) => { const from = e.target.value; set(isFolder(from) ? { from: folderOf(from), folder: true } : { from }); }} /></Field>
      <Target f={f} set={set} pages={pages} error={errs.to} />
      <More f={f} set={set} />
      <Btn kind="pri" type="submit" busy={busy}>{t(have ? 'redirects.replace' : 'common.add')}</Btn>
    </form>
  );
}

function Edit({ r, pages, onClose, onDone }: { r: Redirect; pages: Address[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const site = useSite();
  const { errs, busy, create } = useCreate(['to', 'code']);
  const { form: f, set, dirty } = useTyped(redirectForm(r));
  const save = async (e?: React.FormEvent) => { e?.preventDefault(); if (await create(() => site.call('redirects.set', redirectOf(f, site.info?.domains ?? [])), t('common.saved'))) onDone(); };
  return (
    <FormModal dirty={dirty} title={t('redirects.edit')} errs={errs} onClose={onClose} footer={<Btn kind="pri" busy={busy} disabled={f.code !== GONE && !f.to.trim()} onClick={() => save()}>{t('common.save')}</Btn>}>
      <form className="form" onSubmit={save}>
        <Field label={t('redirects.from')}><input className="inp" readOnly value={shownAddress(r.from)} /></Field>
        <Target f={f} set={set} pages={pages} error={errs.to} autoFocus />
        <More f={f} set={set} fixed />
        <button type="submit" hidden />
      </form>
    </FormModal>
  );
}

/** Many at once, from a table or the settings of an old website; what each line does is seen before it is saved. */
function Paste({ all, pages, onClose, onDone, onSome }: { all: Redirect[]; pages: Map<string, Address>; onClose: () => void; onDone: () => void; onSome: () => void }) {
  const t = useT();
  const site = useSite();
  const toast = useToast();
  const { errs, busy, create, refuse } = useCreate();
  const [text, setText] = useState('');
  const lines = useMemo(() => readLines(text, site.info?.domains ?? []), [text, site.info?.domains]);
  const good = lines.filter((l) => !l.problem);
  const have = new Set(all.map((r) => r.from));
  const save = async () => {
    const bad = await create(async () => {
      const out: { line: string; error: ApiError }[] = [];
      for (let i = 0; i < good.length; i += 200) {
        const part = good.slice(i, i + 200);
        const { results } = await site.call<{ results: OpResult[] }>('batch', { stopOnError: false, ops: part.map(({ from, to, code }) => ({ cmd: 'redirects.set', input: { from, ...(to ? { to } : {}), code } })) });
        results.forEach((r, k) => { if (!r.ok) out.push({ line: part[k]!.text, error: new ApiError(r.error) }); });
      }
      return out;
    }, '');
    if (!bad) return;
    toast(t('redirects.addedN', { n: good.length - bad.length }));
    if (!bad.length) return onDone();
    // What the server refused stays, to be repaired and sent again.
    setText(bad.map((b) => b.line).join('\n'));
    refuse(t('redirects.refused', { what: [...new Set(bad.map((b) => told(b.error, t)))].slice(0, 3).join(' ') }), bad.map((b) => detailsOf(b.error, t)).find(Boolean));
    onSome();
  };
  const note = (l: (typeof lines)[number]) => (l.problem ? <Tag kind="warn">{t('redirects.p.' + l.problem)}</Tag> : l.code !== GONE && !isOutside(l.to) && !isFolder(l.to) && pages.size && !pages.has(pathOf(l.to)) ? <Tag kind="warn">{t('redirects.missing')}</Tag> : have.has(l.from) ? <Tag>{t('redirects.replaces')}</Tag> : null);
  return (
    <FormModal wide dirty={!!text.trim()} title={t('redirects.paste')} errs={errs} onClose={onClose} footer={<Btn kind="pri" busy={busy} disabled={!good.length} onClick={save}>{t('redirects.addN', { n: good.length })}</Btn>}>
      <Field label={t('redirects.lines')} hint={t('redirects.linesHint')}><textarea className="inp mono grows" autoFocus rows={7} spellCheck={false} placeholder={'/old-prices.html  /prices\n/team.php  /about'} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      {lines.length > 0 && <ul className="rows flush redir pasted" aria-label={t('redirects.preview')}>{lines.slice(0, 200).map((l) => <li key={l.n}><Way of={l} pages={pages} /><span className="redir-s row wrap">{note(l)}</span></li>)}</ul>}
    </FormModal>
  );
}
