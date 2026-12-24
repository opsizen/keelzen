// Agents & tokens: connect an AI agent (address for apps that sign in, copy-ready MCP config for others), end the access of connected
// apps, create/revoke scoped tokens, journal filtered by agent.
import { useMemo, useState } from 'react';
import { api, SCOPES, type Scope } from '../lib/api';
import { useTyped } from '../lib/editing';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { useT } from '../i18n';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, CopyBtn, Empty, ErrorBox, Field, Icon, Loading, Modal, PageHead, Tag, useAction, useConfirm, useLoad } from '../ui/kit';
import { actorName, mcpConfigs, type JournalEntry } from './shared';

interface TokenRec { id: string; name: string; scopes: Scope[]; site: string | null; createdAt: string; lastUsedAt?: string }
interface AppRec { id: string; name: string; scope: Scope; key: string; keyId: string; createdAt: string; lastUsedAt?: string }

/** Assistants that connect by signing in on the site: they need only its address. */
const SIGN_IN = { chatgpt: 'https://chatgpt.com/plugins', claude: 'https://claude.ai/customize/connectors' };
const SIGN_IN_GUIDE = 'https://github.com/opsizen/keelzen/blob/main/docs/assistants.md';

export default function Agents() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const confirm = useConfirm();
  const canTokens = s.can('auth.tokens.list');
  const tokens = useLoad(() => (canTokens ? api.call<{ tokens: TokenRec[] }>('auth.tokens.list', { site: site.slug }) : Promise.resolve({ tokens: [] })), [site.slug, canTokens]);
  const canApps = s.can('auth.apps.list');
  const apps = useLoad(() => (canApps ? site.call<{ apps: AppRec[] }>('auth.apps.list') : Promise.resolve({ apps: [] })), [site.slug, canApps]);
  const journal = useLoad(() => site.call<{ entries: JournalEntry[] }>('journal.list', { limit: 300 }), [site.slug]);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ token: string; name: string } | null>(null);
  const [actor, setActor] = useState('');
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [cmdQ, setCmdQ] = useState('');
  const actors = useMemo(() => [...new Set((journal.data?.entries ?? []).map((j) => j.actor))], [journal.data]);
  const rows = (journal.data?.entries ?? []).filter((j) => (!actor || j.actor === actor) && (!onlyFailed || !j.ok) && (!cmdQ || j.command.includes(cmdQ)));
  const revoke = async (tok: TokenRec) => {
    if (!(await confirm(t('agents.confirmRevoke', { name: tok.name }), { danger: true, ok: t('agents.revoke') }))) return;
    if (await run(() => api.call('auth.tokens.revoke', { id: tok.id }), t('agents.revoked'))) {
      tokens.reload();
      apps.reload();
    }
  };
  const endApp = async (app: AppRec) => {
    if (!(await confirm(t('agents.confirmEndApp', { name: app.name }), { danger: true, ok: t('agents.endApp') }))) return;
    if (await run(() => site.call('auth.apps.revoke', { id: app.id }), t('agents.appEnded'))) apps.reload();
  };
  return (
    <>
      <PageHead title={t('nav.agents')} sub={t('agents.sub')} actions={s.can('auth.tokens.create') && <Btn kind="pri" icon="plus" onClick={() => setCreating(true)}>{t('agents.newToken')}</Btn>} />
      <Connect token={created?.token} />
      {canApps && (
        <Card title={t('agents.apps')} pad={false}>
          {apps.error ? <ErrorBox error={apps.error} onRetry={apps.reload} /> : !apps.data ? <Loading /> : apps.data.apps.length === 0 ? <Empty icon="bot" title={t('agents.noApps')}>{t('agents.noAppsHint')}</Empty> : (
            <div className="tbl-wrap">
              <table className="tbl fold">
                <thead><tr><th>{t('agents.app')}</th><th>{t('agents.appMay')}</th><th>{t('agents.lastUsed')}</th><th /></tr></thead>
                <tbody>
                  {apps.data.apps.map((x) => (
                    <tr key={x.id}>
                      <td><b>{x.name}</b><div className="sub">{t(x.keyId.startsWith('per_') ? 'agents.appPerson' : 'agents.appKey', { name: x.key })}</div></td>
                      <td>{t('agents.may.' + x.scope)}</td>
                      <td className="sub">{x.lastUsedAt ? fmt.relative(x.lastUsedAt) : '—'}</td>
                      <td className="num"><Btn small kind="bad" onClick={() => endApp(x)}>{t('agents.endApp')}</Btn></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {canTokens && (
        <Card title={t('agents.tokens')} pad={false}>
          {tokens.error ? <ErrorBox error={tokens.error} onRetry={tokens.reload} /> : !tokens.data ? <Loading /> : tokens.data.tokens.length === 0 ? <Empty icon="key" title={t('agents.noTokens')} /> : (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>{t('agents.name')}</th><th>{t('agents.scopes')}</th><th className="hide-sm">{t('agents.site')}</th><th className="hide-sm">{t('agents.lastUsed')}</th><th /></tr></thead>
                <tbody>
                  {tokens.data.tokens.map((x) => (
                    <tr key={x.id}>
                      <td><b>{x.name}</b>{x.id === s.me.id && <> <Tag kind="info">{t('agents.you')}</Tag></>}<div className="sub mono">{x.id}</div></td>
                      <td>{x.scopes.map((sc) => <Tag key={sc} kind={sc === 'admin' ? 'warn' : 'mute'}>{sc}</Tag>)}</td>
                      <td className="hide-sm">{x.site ?? <span className="sub">{t('agents.allSites')}</span>}</td>
                      <td className="hide-sm sub">{x.lastUsedAt ? fmt.relative(x.lastUsedAt) : '—'}</td>
                      <td className="num">{s.can('auth.tokens.revoke') && x.id !== s.me.id && <Btn small kind="bad" onClick={() => revoke(x)}>{t('agents.revoke')}</Btn>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      <Card title={t('agents.journal')} pad={false} actions={<>
        <select className="inp sm" aria-label={t('agents.filterAgent')} value={actor} onChange={(e) => setActor(e.target.value)}>
          <option value="">{t('agents.allAgents')}</option>
          {actors.map((a) => <option key={a} value={a}>{actorName(a)}</option>)}
        </select>
        <input className="inp sm" type="search" placeholder={t('agents.command')} aria-label={t('agents.command')} value={cmdQ} onChange={(e) => setCmdQ(e.target.value)} />
        <label className="check sm"><input type="checkbox" checked={onlyFailed} onChange={(e) => setOnlyFailed(e.target.checked)} />{t('agents.failedOnly')}</label>
      </>}>
        {journal.error ? <ErrorBox error={journal.error} /> : !journal.data ? <Loading /> : rows.length === 0 ? <Empty icon="bot" title={t('dash.noActivity')}>{t('dash.askAgent')}</Empty> : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>{t('publish.when')}</th><th>{t('agents.agent')}</th><th>{t('agents.command')}</th><th className="hide-sm">{t('agents.args')}</th><th>{t('agents.result')}</th></tr></thead>
              <tbody>
                {rows.map((j) => (
                  <tr key={j.id}>
                    <td className="nowrap" title={fmt.date(j.at)}>{fmt.relative(j.at)}</td>
                    <td>{actorName(j.actor)}<div className="sub">{j.via}</div></td>
                    <td><code>{j.command}</code></td>
                    <td className="hide-sm"><code className="args">{typeof j.args === 'string' ? j.args : JSON.stringify(j.args)}</code></td>
                    <td>{j.ok ? <Tag kind="ok">OK</Tag> : <Tag kind="bad">{j.error ?? 'error'}</Tag>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {creating && <CreateToken onClose={() => setCreating(false)} onDone={(tok, name) => { setCreating(false); setCreated({ token: tok, name }); tokens.reload(); }} />}
      {created && (
        <Modal title={t('agents.tokenCreated', { name: created.name })} onClose={() => setCreated(null)} footer={<Btn kind="pri" onClick={() => setCreated(null)}>{t('common.done')}</Btn>}>
          <p className="alert warn">{t('agents.shownOnce')}</p>
          <div className="row"><code className="token grow">{created.token}</code><CopyBtn text={created.token} /></div>
          <p className="hint">{t('agents.configBelow')}</p>
        </Modal>
      )}
    </>
  );
}

/** An address that the servers of ChatGPT and Claude can open: https with a host name, on the usual port. */
const isPublic = (origin: string) => /^https:\/\/[^/:]+\.[^/:]+$/.test(origin) && !/^https:\/\/[\d.]+$/.test(origin);

function Connect({ token }: { token?: string }) {
  const t = useT();
  const site = useSite();
  const [tab, setTab] = useState<'chatgpt' | 'claude' | 'claudeCode' | 'cursor' | 'generic'>('chatgpt');
  const [reveal, setReveal] = useState(false);
  // The address the admin is open on works now; a domain only once it points to this server.
  const here = location.origin;
  const { domains } = site.info!;
  const signIn = tab === 'chatgpt' || tab === 'claude';
  const known = [...new Set([here, ...domains.slice(0, 1).map((d) => `https://${d}`)])];
  // Who signs in names no site, so a domain of this site goes first; and their servers open the address, not this computer.
  const origins = signIn && known.length > 1 && !isPublic(here) ? known.slice(1) : known;
  const [picked, setOrigin] = useState('');
  const origin = origins.includes(picked) ? picked : (signIn && origins.find((o) => domains.includes(new URL(o).hostname))) || here;
  // Whoever signed in with a password has no token to fill in, and makes one for the agent.
  const mine = api.token();
  const tok = token ?? (reveal && mine ? mine : '<YOUR_TOKEN>');
  // An address that is no domain of this site does not tell the server which site is meant.
  const named = domains.includes(new URL(origin).hostname) ? undefined : site.slug;
  const cfg = mcpConfigs(origin, tok, site.slug.replace(/[^a-z0-9-]/g, '') || 'keelzen', named);
  return (
    <Card title={t('agents.connect')}>
      <div className="tabs" role="tablist">
        {(['chatgpt', 'claude', 'claudeCode', 'cursor', 'generic'] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t('agents.client.' + k)}</button>)}
      </div>
      <p className="sub">{t(signIn ? 'agents.signInHint' : 'agents.connectHint')}</p>
      {origins.length > 1 && (
        <fieldset className="scopes">
          <legend className="lbl">{t('agents.address')}</legend>
          {origins.map((o) => (
            <label key={o} className="radio"><input type="radio" name="mcp-address" checked={o === origin} onChange={() => setOrigin(o)} /><code>{o}/mcp</code><span className="sub">{o === here ? t('agents.addressHere') : t('agents.addressDomain')}</span></label>
          ))}
        </fieldset>
      )}
      {tab === 'chatgpt' || tab === 'claude' ? (
        <>
          <pre className="code">{origin}/mcp</pre>
          {!isPublic(origin) && <p className="alert warn"><Icon name="warn" /><span>{t('agents.notPublic')}</span></p>}
          <ol className="steps">{[1, 2, 3, 4].map((n) => <li key={n}>{t(`agents.${tab}.${n}`)}</li>)}</ol>
          <div className="row wrap">
            <CopyBtn text={`${origin}/mcp`} />
            <a className="btn sm" href={SIGN_IN[tab]} target="_blank" rel="noopener noreferrer">{t('agents.openApp', { name: t('agents.client.' + tab) })}</a>
            <a className="btn sm" href={SIGN_IN_GUIDE} target="_blank" rel="noopener noreferrer">{t('agents.allSteps')}</a>
          </div>
        </>
      ) : (
        <>
          <pre className="code">{cfg[tab]}</pre>
          <div className="row wrap">
            <CopyBtn text={cfg[tab]} />
            {!token && mine && <Btn small onClick={() => setReveal((x) => !x)}>{reveal ? t('agents.hideToken') : t('agents.useMyToken')}</Btn>}
            <a className="btn sm" href={`${origin}/_kz/agent/SKILL.md`} target="_blank" rel="noopener">{t('agents.skill')}</a>
            <span className="sub">MCP: <code>{origin}/mcp</code></span>
          </div>
        </>
      )}
    </Card>
  );
}

function CreateToken({ onClose, onDone }: { onClose: () => void; onDone: (token: string, name: string) => void }) {
  const t = useT();
  const site = useSite();
  const { errs, busy, create } = useCreate(['name']);
  const { form: { name, scope, bind }, set, dirty } = useTyped({ name: '', scope: 'publish' as Scope, bind: true });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await create(() => api.call<{ token: string }>('auth.tokens.create', { name, scopes: [scope], ...(bind && scope !== 'admin' ? { site: site.slug } : {}) }), '');
    if (r) onDone(r.token, name);
  };
  return (
    <FormModal dirty={dirty} title={t('agents.newToken')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form="new-token" busy={busy} disabled={!name.trim()}>{t('common.create')}</Btn>}>
      <form id="new-token" className="form" onSubmit={submit}>
        <Field label={t('agents.name')} hint={t('agents.nameHint')} error={errs.name}><input className="inp" autoFocus required maxLength={80} value={name} onChange={(e) => set({ name: e.target.value })} placeholder="claude-builder" /></Field>
        <fieldset className="scopes">
          <legend className="lbl">{t('agents.scope')}</legend>
          {SCOPES.map((sc) => (
            <label key={sc} className="radio"><input type="radio" name="scope" checked={scope === sc} onChange={() => set({ scope: sc })} /><b>{sc}</b><span className="sub">{t('scope.' + sc)}</span></label>
          ))}
        </fieldset>
        <label className="check"><input type="checkbox" checked={bind && scope !== 'admin'} disabled={scope === 'admin'} onChange={(e) => set({ bind: e.target.checked })} />{t('agents.bindSite', { site: site.slug })}</label>
      </form>
    </FormModal>
  );
}
