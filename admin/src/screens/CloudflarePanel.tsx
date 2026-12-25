// The copy of the website at Cloudflare, a part of the settings (shown only when deploy.cloudflare.* commands exist and the token is admin).
// Settings, preflight checks, dry run and deploy all run on the server; credentials stay in the server env, never here.
import { useState } from 'react';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { rowOf } from '../lib/langs';
import { useI18n } from '../i18n';
import { Btn, ErrorBox, Icon, Loading, Support, Tag, useAction, useConfirm, useLoad, useRefusal, useToast } from '../ui/kit';

interface CfSettings { accountId?: string; workerName: string; domains: string[]; d1Name: string; email?: { provider: string; from?: string; to: string[] }; lastVersion?: string; lastDeployedAt?: string; lastSnapshot?: number; lastUrls?: string[]; prerequisites: string[] }
interface Check { check: string; ok: boolean; detail?: string; fix?: string }
/** What the checks of the server are about, each named once; `name`: the domain. It is fine when all of its checks are. */
function subjects(checks: Check[]): { what: 'access' | 'data' | 'domain' | 'email'; name?: string; ok: boolean }[] {
  const out = new Map<string, { what: 'access' | 'data' | 'domain' | 'email'; name?: string; ok: boolean }>();
  for (const { check, ok } of checks) {
    const [kind = '', name] = check.split(' ');
    const what = /^(credentials|token|account)$/.test(kind) ? 'access' : kind === 'd1' ? 'data' : /^(domain|dns)$/.test(kind) ? 'domain' : 'email', key = what === 'domain' ? `${what} ${name}` : what;
    out.set(key, { what, ...(what === 'domain' ? { name } : {}), ok: ok && out.get(key)?.ok !== false });
  }
  return [...out.values()];
}
/** What the copy does not have: redirects that work here and not at Cloudflare, by the reason, and the smaller sizes of pictures with a damaged file. */
interface Left { redirectsLeft?: { why: string; from: string[] }[]; picturesLeft?: { path: string; why: string }[] }
interface DryRun extends Left { dryRun: true; worker: string; files: number; bytes: number; bundleBytes: number; unchanged: boolean; snapshot: number; wranglerCheck?: { ok: boolean; output?: string } }
interface Deployed extends Left { deployed: true; worker: string; versionId: string | null; urls: string[]; snapshot: number }

export function CloudflarePanel({ liveSnapshot }: { liveSnapshot: number | null }) {
  const { t, lang } = useI18n();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const toast = useToast();
  const refusal = useRefusal();
  const confirm = useConfirm();
  const cfg = useLoad(() => site.call<CfSettings>('deploy.cloudflare.get'), [site.slug]);
  const [checks, setChecks] = useState<{ ok: boolean; checks: Check[] } | null>(null);
  const [dry, setDry] = useState<DryRun | null>(null);
  const [left, setLeft] = useState<Left>({});
  const [busy, setBusy] = useState<'' | 'preflight' | 'dry' | 'deploy'>('');
  const [error, setError] = useState<unknown>();
  const go = async <T,>(kind: 'preflight' | 'dry' | 'deploy', fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(kind);
    setError(undefined);
    try { return await fn(); } catch (e) { setError(e); refusal(e); return undefined; } finally { setBusy(''); }
  };
  const preflight = async () => { const r = await go('preflight', () => site.call<{ ok: boolean; checks: Check[] }>('deploy.cloudflare.preflight')); if (r) setChecks(r); };
  const dryRun = async () => { const r = await go('dry', () => site.call<DryRun>('deploy.cloudflare.publish', { dryRun: true })); if (r) { setDry(r); setLeft(r); } };
  const deploy = async () => {
    if (!(await confirm(t('cf.confirmDeploy', { id: liveSnapshot ?? '—' }), { ok: t('cf.deploy') }))) return;
    const r = await go('deploy', () => site.call<Deployed>('deploy.cloudflare.publish', {}));
    if (r) { toast(t('cf.deployed', { worker: r.worker })); setLeft(r); cfg.reload(); }
  };
  const pull = async () => {
    const r = await run(() => site.call<{ pulled: number; inserted: number }>('leads.pull', {}), '');
    if (r) toast(t('cf.pulled', { n: r.inserted }));
  };
  const c = cfg.data;
  return (
    <div className="box-b stack">
      {c && <div className="row wrap">
      {s.can('deploy.cloudflare.preflight') && <Btn small icon="check" busy={busy === 'preflight'} onClick={preflight}>{t('cf.preflight')}</Btn>}
      <Btn small busy={busy === 'dry'} onClick={dryRun}>{t('cf.dryRun')}</Btn>
      <Btn small icon="rocket" busy={busy === 'deploy'} disabled={!liveSnapshot} onClick={deploy}>{t('cf.deploy')}</Btn>
      </div>}
      {cfg.error ? <ErrorBox error={cfg.error} onRetry={cfg.reload} /> : !c ? <Loading /> : (
        <div className="stack">
          <dl className="meta">
            <dt>{t('cf.worker')}</dt><dd className="mono">{c.workerName}</dd>
            <dt>{t('sites.domains')}</dt><dd>{c.domains.length ? rowOf(c.domains, lang) : <span className="sub">{t('cf.workersDev')}</span>}</dd>
            <dt>{t('cf.account')}</dt><dd className="mono">{c.accountId || <span className="sub">{t('cf.fromEnv')}</span>}</dd>
            <dt>{t('cf.email')}</dt><dd>{c.email ? `${c.email.provider}${c.email.to.length ? ' → ' + rowOf(c.email.to, lang) : ''}` : '—'}</dd>
            <dt>{t('cf.last')}</dt><dd>{c.lastDeployedAt ? <>{fmt.relative(c.lastDeployedAt)} · #{c.lastSnapshot ?? '?'} {c.lastSnapshot !== undefined && liveSnapshot !== null && c.lastSnapshot !== liveSnapshot ? <Tag kind="warn">{t('cf.behind')}</Tag> : <Tag kind="ok">{t('cf.current')}</Tag>}</> : <span className="sub">{t('cf.never')}</span>}</dd>
            {c.lastUrls && c.lastUrls.length > 0 && <><dt>URL</dt><dd>{c.lastUrls.map((u) => <a key={u} href={u} target="_blank" rel="noopener" className="block">{u}</a>)}</dd></>}
          </dl>
          {checks && (
            <div>
              <h3>{t('cf.checks')} {checks.ok ? <Tag kind="ok">{t('cf.allGood')}</Tag> : <Tag kind="bad">{t('cf.problems', { n: subjects(checks.checks).filter((x) => !x.ok).length })}</Tag>}</h3>
              <ul className="rows flush">
                {subjects(checks.checks).map((x) => <li key={x.what + x.name}><span className={x.ok ? 'sub' : 'err'}><Icon name={x.ok ? 'check' : 'warn'} size={15} /></span><b className="grow">{x.name ? t('cf.about.domain', { name: x.name }) : t('cf.about.' + x.what)}</b></li>)}
              </ul>
              <Support text={checks.checks.map((x) => `${x.ok ? '✓' : '✗'} ${[x.check, x.detail, x.fix].filter(Boolean).join(' ')}`).join('\n')} />
            </div>
          )}
          {dry && (
            <p className="note warn">
              {t('cf.dryResult', { n: dry.files, size: fmt.bytes(dry.bytes), snapshot: dry.snapshot })}{dry.unchanged ? ` ${t('cf.unchanged')}` : ''}
              {dry.wranglerCheck && !dry.wranglerCheck.ok ? ` ${t('cf.wranglerFailed')}` : ''}
            </p>
          )}
          {left.redirectsLeft && <div className="note warn"><Icon name="turn" /><div className="grow">{t('cf.redirectsLeft', { n: new Set(left.redirectsLeft.flatMap((x) => x.from)).size })}<Support text={left.redirectsLeft.map((x) => `${x.why} ${x.from.join(' ')}`).join('\n')} /></div></div>}
          {left.picturesLeft && <div className="note warn"><Icon name="image" /><div className="grow">{t('cf.picturesLeft', { n: left.picturesLeft.length })}<div>{rowOf(left.picturesLeft.map((x) => x.path), lang)}</div><Support text={left.picturesLeft.map((x) => `${x.path}: ${x.why}`).join('\n')} /></div></div>}
          {error ? <ErrorBox error={error} /> : null}
          {!checks && c.prerequisites.length > 0 && (
            <details><summary className="sub">{t('cf.prereq')}</summary><ul lang="en">{c.prerequisites.map((p) => <li key={p}>{p}</li>)}</ul></details>
          )}
          <div className="row wrap">
            <span className="hint grow">{t('cf.hint')}</span>
            {s.can('leads.pull') && <Btn small onClick={pull}>{t('cf.pull')}</Btn>}
          </div>
        </div>
      )}
    </div>
  );
}
