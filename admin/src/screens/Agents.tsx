// Assistants and keys: which apps and programs may work on this website, what each may do, what it did last, and the button that ends it. A page of
// its own leads through connecting ChatGPT, Claude or another program. For whoever looks for a mistake: the log of every command.
import { useEffect, useMemo, useRef, useState } from 'react';
import { liveUrl } from '../lib/address';
import { api, SCOPES, type Scope } from '../lib/api';
import { useTyped } from '../lib/editing';
import { useSiteFmt } from '../lib/fmt';
import { useLiveMaybe } from '../lib/live';
import { sayTold, tell } from '../lib/log';
import { siteHref, useRoute } from '../lib/router';
import { useSession, useSite } from '../lib/session';
import { piecesOf, stepsOf } from '../lib/versions';
import { useT } from '../i18n';
import { Fold } from '../ui/Fold';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, CopyBtn, Empty, ErrorBox, Field, Icon, Loading, Modal, PageHead, Tag, useAction, useConfirm, useLoad } from '../ui/kit';
import { Face, Tile } from '../ui/parts';
import { actorName, mcpConfigs, type JournalEntry } from './shared';
import './Agents.css';

interface KeyRec { id: string; name: string; scopes: Scope[]; site: string | null; createdAt: string; lastUsedAt?: string }
interface AppRec { id: string; name: string; scope: Scope; key: string; keyId: string; createdAt: string; lastUsedAt?: string }
interface Made { token: string; name: string }

/** Assistants that connect by signing in on the site: they need only its address. */
const SIGN_IN = { chatgpt: 'https://chatgpt.com/plugins', claude: 'https://claude.ai/customize/connectors' };
const PROGRAMS = ['claudeCode', 'cursor', 'generic'] as const;
type Program = (typeof PROGRAMS)[number];
type Way = keyof typeof SIGN_IN | 'other';
const WAYS: Way[] = ['chatgpt', 'claude', 'other'];

export default function Agents() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const { parts } = useRoute();
  const run = useAction();
  const confirm = useConfirm();
  const canKeys = s.can('auth.tokens.list');
  const canApps = s.can('auth.apps.list');
  const keys = useLoad(() => (canKeys ? api.call<{ tokens: KeyRec[] }>('auth.tokens.list', { site: site.slug }).then((r) => r.tokens) : Promise.resolve([])), [site.slug, canKeys]);
  const apps = useLoad(() => (canApps ? site.call<{ apps: AppRec[] }>('auth.apps.list').then((r) => r.apps) : Promise.resolve([])), [site.slug, canApps]);
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<Made>();
  const [fresh, setFresh] = useState(false);
  const endKey = async (k: KeyRec) => {
    const with_ = (apps.data ?? []).filter((a) => a.keyId === k.id).map((a) => a.name);
    if (!(await confirm(t(with_.length ? 'agents.askEndKeyApps' : 'agents.askEndKey', { name: k.name, apps: [...new Set(with_)] }), { danger: true, ok: t('agents.endKey') }))) return;
    if (await run(() => api.call('auth.tokens.revoke', { id: k.id }), t('agents.keyEnded'))) { keys.reload(); apps.reload(); }
  };
  const live = useLiveMaybe();
  const endApp = async (a: AppRec) => {
    if (!(await confirm(t('agents.confirmEndApp', { name: a.name }), { danger: true, ok: t('agents.endApp') }))) return;
    // First who changed what, which says that this one has no access any more: else it would stand here as that of somebody else.
    if (await run(() => site.call('auth.apps.revoke', { id: a.id }), t('agents.appEnded'))) { await live?.reload(); apps.reload(); }
  };
  const newKey = s.can('auth.tokens.create') ? () => setCreating(true) : undefined;
  const connecting = parts[3] === 'connect';
  // Only an admin reads all keys and every app. Whoever else is at work here is known from what it changed.
  const others = useMemo(() => {
    if (canKeys) return [];
    const known = new Set([s.me.id, ...(apps.data ?? []).map((a) => a.id)]), out = new Map<string, AccessRow>();
    for (const r of live?.revisions ?? []) if (r.who?.bot && r.who.id && !r.by?.ended && !known.has(r.who.id) && !out.has(r.who.id)) out.set(r.who.id, { id: r.who.id, name: r.who.name, app: true, sub: r.by?.for ? t('agents.appPerson', { name: r.by.for.name }) : '', usedAt: r.at, note: t('agents.adminEnds') });
    return [...out.values()];
  }, [canKeys, apps.data, live?.revisions, s.me.id, t]);
  const waits = !canKeys && !!live && !live.pending && !live.failed;
  const none = apps.data?.length === 0 && !others.length && !waits;
  const connect = <Connect way={WAYS.find((x) => x === parts[4])} made={made?.token} newKey={newKey} apps={apps.data} look={apps.reload} />;
  return (
    <>
      {connecting ? <PageHead back={siteHref(site.slug, 'agents')} title={t('agents.connect')} sub={t('agents.connectSub')} />
        : <PageHead title={t('nav.agents')} sub={t('agents.sub')} actions={!none && canApps && <a className="btn pri" href={siteHref(site.slug, 'agents', 'connect')}><Icon name="plus" size={16} />{t('agents.connect')}</a>} />}
      {connecting ? connect : (
        <>
          {canApps && (apps.error ? <ErrorBox error={apps.error} onRetry={apps.reload} /> : !apps.data || waits ? <Loading /> : none ? <section className="box box-b stack"><h2>{t(live?.revisions.some((r) => r.who?.bot && !r.by?.ended) ? 'agents.connect' : 'agents.first')}</h2><p className="sub">{t('agents.connectSub')}</p>{connect}</section> : (
            <Card title={t('agents.apps')} pad={false}>
              <Access rows={[...apps.data.map((a): AccessRow => ({ id: a.id, name: a.name, app: true, scope: a.scope, sub: t(a.keyId.startsWith('per_') ? 'agents.appPerson' : 'agents.appKey', { name: a.key }), usedAt: a.lastUsedAt, end: () => endApp(a) })), ...others]} />
            </Card>
          ))}
          {canKeys && (
            <Card title={t('agents.keys')} pad={false} actions={newKey && <Btn icon="plus" small onClick={newKey}>{t('agents.newKey')}</Btn>}>
              <p className="sub cn-lead">{t('agents.keysHint')}</p>
              {keys.error ? <ErrorBox error={keys.error} onRetry={keys.reload} /> : !keys.data ? <Loading /> : !keys.data.length ? <Empty icon="key" title={t('agents.noKeys')} /> : (
                <Access rows={keys.data.map((k) => ({ id: k.id, name: k.name, you: k.id === s.me.id, scope: SCOPES.findLast((x) => k.scopes.includes(x)) ?? 'read', sub: t(k.site ? 'agents.thisSite' : 'agents.everySite'), usedAt: k.lastUsedAt, end: s.can('auth.tokens.revoke') && k.id !== s.me.id ? () => endKey(k) : undefined }))} />
              )}
            </Card>
          )}
          {s.can('journal.list') && <Fold title={t('agents.log')} sub={t('agents.logHint')}><Log /></Fold>}
        </>
      )}
      {creating && <NewKey onClose={() => setCreating(false)} onDone={(x) => { setCreating(false); setMade(x); setFresh(true); keys.reload(); }} />}
      {fresh && made && <TheKey made={made} onClose={() => setFresh(false)} />}
    </>
  );
}

/** `scope`: unknown for one that belongs to somebody else. `note`: what stands there because the button that ends it is missing. */
interface AccessRow { id: string; name: string; sub: string; scope?: Scope; app?: boolean; you?: boolean; usedAt?: string; end?: () => void; note?: string }
/** Apps or keys: who, what it may do, what it did last, and its end. */
function Access({ rows }: { rows: AccessRow[] }) {
  const t = useT();
  const fmt = useSiteFmt();
  const s = useSession();
  const site = useSite();
  const live = useLiveMaybe();
  /** The last thing that each of them changed, in words. */
  const did = useMemo(() => {
    const out = new Map<string, string>();
    for (const step of stepsOf(live?.revisions ?? [])) {
      const id = step[0]!.who?.id;
      const told = id && !out.has(id) ? tell(piecesOf(step, site.types ?? [], new Map()))[0] : undefined;
      if (told) out.set(id!, sayTold(t, told));
    }
    return out;
  }, [live?.revisions, site.types, t]);
  const may = rows.some((x) => x.scope);
  return (
    <div className="tbl-w">
      <table className="tbl fold acc">
        <thead><tr><th>{t('agents.name')}</th>{may && <th>{t('agents.appMay')}</th>}<th>{t('agents.last')}</th><th /></tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.id}>
              <td><span className="row">{x.app ? <Face who={{ name: x.name, bot: true }} size={38} /> : <Tile kind="site" icon="key" size={38} />}<span className="grow"><b id={`acc-${x.id}`} className="wrap-any">{x.name}</b>{x.you && <> <Tag>{t('people.you')}</Tag></>}<span className="sub block wrap-any">{x.sub}</span>{x.note && <span className="sub block">{x.note}</span>}</span></span></td>
              {may && <td>{x.scope && t('agents.may.' + x.scope)}</td>}
              <td>{did.has(x.id) && <span className="block wrap-any">{did.get(x.id)}</span>}<span className="sub">{x.usedAt ? t('agents.used', { when: fmt.relative(x.usedAt) }) : t('agents.unused')}</span>{did.has(x.id) && s.can('revisions.list') && <> <a className="more" href={`${siteHref(site.slug, 'history', 'changes')}?who=${encodeURIComponent(x.id)}`} aria-label={t('agents.allDidOf', { name: x.name })}>{t('agents.allDid')}</a></>}</td>
              <td className="num">{x.end && <Btn small id={`end-${x.id}`} onClick={x.end} aria-labelledby={`end-${x.id} acc-${x.id}`}>{t(x.app ? 'agents.endApp' : 'agents.endKey')}</Btn>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** An address that the servers of ChatGPT and Claude can open: https with a host name, on the usual port. */
const isPublic = (origin: string) => /^https:\/\/[^/:]+\.[^/:]+$/.test(origin) && !/^https:\/\/[\d.]+$/.test(origin);

/** The steps to connect an assistant, with everything to copy at the step that needs it. `look`: asks again which apps are connected. */
function Connect({ way, made, newKey, apps, look }: { way?: Way; made?: string; newKey?: () => void; apps?: AppRec[]; look: () => void }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const [tab, setTab] = useState<Way>(way ?? 'chatgpt');
  const [program, setProgram] = useState<Program>('claudeCode');
  const [reveal, setReveal] = useState(false);
  // The address the admin is open on works now; a domain only once it points to this server.
  const here = location.origin;
  const { domains } = site.info!;
  const signIn = tab !== 'other';
  const known = [...new Set([here, ...(domains.length ? [liveUrl(site.info, '')] : [])])];
  // Who signs in names no site, so a domain of this site goes first; and their servers open the address, not this computer.
  const origins = signIn && known.length > 1 && !isPublic(here) ? known.slice(1) : known;
  const [picked, setOrigin] = useState('');
  const origin = origins.includes(picked) ? picked : (signIn && origins.find((o) => domains.includes(new URL(o).hostname))) || here;
  // Whoever signed in with a password has no key to fill in, and makes one for the program.
  const mine = api.token();
  const tok = made ?? (reveal && mine ? mine : '<YOUR_KEY>');
  // An address that is no domain of this site does not tell the server which site is meant.
  const named = domains.includes(new URL(origin).hostname) ? undefined : site.slug;
  const cfg = mcpConfigs(origin, tok, site.slug.replace(/[^a-z0-9-]/g, '') || 'keelzen', named);
  // The sign-in happens in another tab: whatever connects meanwhile is greeted here.
  const before = useRef<Set<string>>(undefined);
  if (!before.current && apps) before.current = new Set(apps.map((a) => a.id));
  const came = apps?.find((a) => !before.current!.has(a.id));
  useEffect(() => {
    if (!signIn || came) return;
    const again = () => { if (!document.hidden) look(); };
    const timer = setInterval(again, 5000);
    window.addEventListener('focus', again);
    return () => { clearInterval(timer); window.removeEventListener('focus', again); };
  }, [signIn, came, look]);
  const name = t('agents.client.' + tab);
  const which = origins.length > 1 && <div className="stack cn-o">{origins.map((o) => <label key={o} className="check"><input type="radio" name="mcp-address" checked={o === origin} onChange={() => setOrigin(o)} /><span><b className="wrap-any">{o}</b> <span className="sub">{t(o === here ? 'agents.addressHere' : 'agents.addressDomain')}</span></span></label>)}</div>;
  const address = (
    <>
      <div className="cn-a row"><code>{origin}/mcp</code><CopyBtn text={`${origin}/mcp`} /></div>
      {which}
      {!isPublic(origin) && <p className="note warn"><Icon name="warn" /><span>{t('agents.notPublic')}{s.can('site.domains.add') && <> <a href={siteHref(site.slug, 'settings', 'address')}>{t('agents.toDomain')}</a></>}</span></p>}
    </>
  );
  const ask = t('agents.askWords');
  const question = <div className="cn-a row"><q>{ask}</q><CopyBtn text={ask} /></div>;
  return (
    <div className="with-side cn-w">
      <div className="main-c">
        <div className="tabs" role="tablist" aria-label={t('agents.connect')}>
          {WAYS.map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t('agents.client.' + k)}</button>)}
        </div>
        {signIn && <p className="note cn-plan"><Icon name="info" /><span>{t(`agents.${tab}.plan`)}</span></p>}
        {came && <p className="note ok" role="status"><Icon name="check" /><span><b>{t('agents.came', { name: came.name })}</b> {t('agents.cameMay', { may: t('agents.may.' + came.scope) })} <a href={siteHref(site.slug, 'agents')}>{t('agents.toList')}</a></span></p>}
        {signIn ? (
          <ol className="cn" key={tab}>
            <li><p>{t('agents.stepCopy')}</p>{address}</li>
            <li><p>{t(`agents.${tab}.open`)}</p><a className="btn sm" href={SIGN_IN[tab]} target="_blank" rel="noopener noreferrer">{t('agents.openApp', { name })}<Icon name="ext" size={14} /></a></li>
            <li><p>{t(`agents.${tab}.paste`)}</p></li>
            <li><p>{t(`agents.${tab}.sign`)}</p></li>
            <li><p>{t(`agents.${tab}.ask`)}</p>{question}</li>
          </ol>
        ) : (
          <ol className="cn" key="other">
            <li><p>{t('agents.stepProgram')}</p><div className="picks" role="group" aria-label={t('agents.stepProgram')}>{PROGRAMS.map((k) => <button key={k} type="button" className={program === k ? 'on' : ''} aria-pressed={program === k} onClick={() => setProgram(k)}>{t('agents.client.' + k)}</button>)}</div></li>
            <li><p>{t(made ? 'agents.stepKeyIn' : newKey ? 'agents.stepKey' : mine ? 'agents.stepKeyMine' : 'agents.stepKeyAsk')}</p>{!made && (newKey || mine) && <span className="row wrap">{newKey && <Btn small icon="key" onClick={newKey}>{t('agents.newKey')}</Btn>}{mine && <Btn small onClick={() => setReveal((x) => !x)}>{t(reveal ? 'agents.hideKey' : 'agents.useMine')}</Btn>}</span>}</li>
            <li><p>{t(program === 'claudeCode' ? 'agents.stepCommand' : 'agents.stepSettings')}</p>{which}<pre className="code">{cfg[program]}</pre><CopyBtn text={cfg[program]} /></li>
            <li><p>{t('agents.stepGuide')}</p><a className="btn sm" href={`${origin}/_kz/agent/SKILL.md`} target="_blank" rel="noopener">{t('agents.skill')}<Icon name="ext" size={14} /></a></li>
          </ol>
        )}
      </div>
      <aside className="side-c">
        <section className="box box-b stack cn-good"><h3>{t('agents.good')}</h3>
          <ul className="stack">
            <li><Icon name="eye" />{t('agents.good.waits')}</li>
            <li><Icon name="undo" />{t('agents.good.undo')}</li>
            <li><Icon name="x" />{t('agents.good.end')}</li>
          </ul>
        </section>
        {signIn && <section className="box box-b stack cn-good"><h3>{t('agents.help')}</h3>
          <ul className="stack">{[`agents.${tab}.team`, 'agents.help.fields', 'agents.help.www', 'agents.help.publish'].map((k) => <li key={k}><Icon name="chev" size={16} />{t(k, { may: t('agents.may.publish') })}</li>)}</ul>
        </section>}
      </aside>
    </div>
  );
}

const FORM = 'new-key';
function NewKey({ onClose, onDone }: { onClose: () => void; onDone: (made: Made) => void }) {
  const t = useT();
  const site = useSite();
  const { errs, busy, create } = useCreate(['name']);
  const { form: { name, scope, bind }, set, dirty } = useTyped({ name: '', scope: 'publish' as Scope, bind: true });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await create(() => api.call<{ token: string }>('auth.tokens.create', { name, scopes: [scope], ...(bind && scope !== 'admin' ? { site: site.slug } : {}) }), '');
    if (r) onDone({ token: r.token, name });
  };
  return (
    <FormModal dirty={dirty} title={t('agents.newKey')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form={FORM} busy={busy} disabled={!name.trim()}>{t('common.create')}</Btn>}>
      <form id={FORM} className="form" onSubmit={submit}>
        <Field label={t('agents.name')} hint={t('agents.nameHint')} error={errs.name}><input className="inp" autoFocus required maxLength={80} autoComplete="off" value={name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <fieldset>
          <legend>{t('agents.appMay')}</legend>
          {SCOPES.map((x) => <label key={x} className="choice"><input type="radio" name="scope" checked={scope === x} onChange={() => set({ scope: x })} /><span><b>{t('agents.may.' + x)}</b><span className="sub block">{t(x === 'read' ? 'agents.readMore' : `role.${x}.more`)}</span></span></label>)}
        </fieldset>
        <label className="check"><input type="checkbox" checked={bind && scope !== 'admin'} disabled={scope === 'admin'} onChange={(e) => set({ bind: e.target.checked })} />{t('agents.bindSite')}</label>
      </form>
    </FormModal>
  );
}

/** The new key, once. Closing without a copy asks, because nobody can show it again. */
function TheKey({ made, onClose }: { made: Made; onClose: () => void }) {
  const t = useT();
  const confirm = useConfirm();
  const [copied, setCopied] = useState(false);
  const close = async () => { if (copied || (await confirm(t('agents.notCopied'), { ok: t('common.close') }))) onClose(); };
  return (
    <Modal title={t('agents.keyMade', { name: made.name })} onClose={close} footer={<Btn kind="pri" onClick={close}>{t('common.done')}</Btn>}>
      <div className="stack">
        <p>{t('agents.shownOnce')}</p>
        <div className="cn-a row" onCopy={() => setCopied(true)} onClick={(e) => { if ((e.target as Element).closest('button')) setCopied(true); }}><code>{made.token}</code><CopyBtn text={made.token} /></div>
        <p className="hint">{t('agents.keySecret')}</p>
      </div>
    </Modal>
  );
}

/** Every command with its input and its result. */
function Log() {
  const t = useT();
  const site = useSite();
  const fmt = useSiteFmt();
  const [actor, setActor] = useState('');
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [max, setMax] = useState(50);
  const load = useLoad(() => site.call<{ entries: JournalEntry[] }>('journal.list', { limit: 500 }).then((r) => r.entries), [site.slug]);
  if (load.error) return <ErrorBox error={load.error} onRetry={load.reload} />;
  if (!load.data) return <Loading />;
  const actors = [...new Set(load.data.map((j) => j.actor))];
  const rows = load.data.filter((j) => (!actor || j.actor === actor) && (!failed || !j.ok) && (!q || j.command.includes(q.trim())));
  return (
    <>
      <div className="row wrap acc-f">
        <select className="inp sm" aria-label={t('agents.who')} value={actor} onChange={(e) => setActor(e.target.value)}><option value="">{t('hist.everybody')}</option>{actors.map((a) => <option key={a} value={a}>{actorName(a)}</option>)}</select>
        <label className="find-in"><Icon name="search" size={16} /><input type="search" placeholder={t('agents.command')} aria-label={t('agents.command')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={failed} onChange={(e) => setFailed(e.target.checked)} />{t('agents.failedOnly')}</label>
      </div>
      {!rows.length ? <Empty icon="history" title={t(load.data.length ? 'redirects.noMatch' : 'agents.logEmpty')} /> : (
        <div className="tbl-w">
          <table className="tbl fold">
            <thead><tr><th>{t('agents.when')}</th><th>{t('agents.who')}</th><th>{t('agents.command')}</th><th>{t('agents.args')}</th></tr></thead>
            <tbody>
              {rows.slice(0, max).map((j) => (
                <tr key={j.id}>
                  <td className="nowrap">{fmt.date(j.at)}</td>
                  <td>{actorName(j.actor)} <span className="sub">{j.via}</span></td>
                  <td><code>{j.command}</code>{!j.ok && <span className="err block">{j.error ?? t('agents.failed')}</span>}</td>
                  <td><code className="block ellipsis args" title={text(j.args)}>{text(j.args)}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > max && <button type="button" className="more-rows" onClick={() => setMax((x) => x + 50)}>{t('list.showMore', { n: Math.min(50, rows.length - max) })}</button>}
    </>
  );
}
const text = (args: unknown) => (typeof args === 'string' ? args : JSON.stringify(args));
