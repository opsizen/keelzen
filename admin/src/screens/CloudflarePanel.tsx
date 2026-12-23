// "Publish to Cloudflare" panel (shown only when deploy.cloudflare.* commands exist and the token is admin).
// Settings, preflight checks, dry run and deploy all run on the server; credentials stay in the server env, never here.
import { useState } from 'react';
import { ApiError } from '../lib/api';
import { useSession, useSite } from '../lib/session';
import { useSiteFmt } from '../lib/fmt';
import { useT } from '../i18n';
import { Btn, Card, ErrorBox, Loading, Tag, useAction, useConfirm, useLoad, useToast } from '../ui/kit';

interface CfSettings { accountId?: string; workerName: string; domains: string[]; d1Name: string; email?: { provider: string; from?: string; to: string[] }; lastVersion?: string; lastDeployedAt?: string; lastSnapshot?: number; lastUrls?: string[]; prerequisites: string[] }
interface Check { check: string; ok: boolean; detail?: string; fix?: string }
interface DryRun { dryRun: true; worker: string; files: number; bytes: number; bundleBytes: number; unchanged: boolean; snapshot: number; wranglerCheck?: { ok: boolean; output?: string } }
interface Deployed { deployed: true; worker: string; versionId: string | null; urls: string[]; snapshot: number }

export function CloudflarePanel({ liveSnapshot }: { liveSnapshot: number | null }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const fmt = useSiteFmt();
  const run = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  const cfg = useLoad(() => site.call<CfSettings>('deploy.cloudflare.get'), [site.slug]);
  const [checks, setChecks] = useState<{ ok: boolean; checks: Check[] } | null>(null);
  const [dry, setDry] = useState<DryRun | null>(null);
  const [busy, setBusy] = useState<'' | 'preflight' | 'dry' | 'deploy'>('');
  const [error, setError] = useState<unknown>();
  const go = async <T,>(kind: 'preflight' | 'dry' | 'deploy', fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(kind);
    setError(undefined);
    try { return await fn(); } catch (e) { setError(e); toast(e instanceof ApiError ? e.message : String(e), 'bad'); return undefined; } finally { setBusy(''); }
  };
  const preflight = async () => { const r = await go('preflight', () => site.call<{ ok: boolean; checks: Check[] }>('deploy.cloudflare.preflight')); if (r) setChecks(r); };
  const dryRun = async () => { const r = await go('dry', () => site.call<DryRun>('deploy.cloudflare.publish', { dryRun: true })); if (r) setDry(r); };
  const deploy = async () => {
    if (!(await confirm(t('cf.confirmDeploy', { id: liveSnapshot ?? '—' }), { ok: t('cf.deploy') }))) return;
    const r = await go('deploy', () => site.call<Deployed>('deploy.cloudflare.publish', {}));
    if (r) { toast(t('cf.deployed', { worker: r.worker })); cfg.reload(); }
  };
  const pull = async () => {
    const r = await run(() => site.call<{ pulled: number; inserted: number }>('leads.pull', {}), '');
    if (r) toast(t('cf.pulled', { n: r.inserted }));
  };
  const c = cfg.data;
  return (
    <Card title={t('cf.title')} actions={c && <>
      {s.can('deploy.cloudflare.preflight') && <Btn small icon="check" busy={busy === 'preflight'} onClick={preflight}>{t('cf.preflight')}</Btn>}
      <Btn small busy={busy === 'dry'} onClick={dryRun}>{t('cf.dryRun')}</Btn>
      <Btn small kind="pri" icon="rocket" busy={busy === 'deploy'} disabled={!liveSnapshot} onClick={deploy}>{t('cf.deploy')}</Btn>
    </>}>
      {cfg.error ? <ErrorBox error={cfg.error} onRetry={cfg.reload} /> : !c ? <Loading /> : (
        <div className="stack">
          <dl className="meta">
            <dt>{t('cf.worker')}</dt><dd className="mono">{c.workerName}</dd>
            <dt>{t('sites.domains')}</dt><dd>{c.domains.length ? c.domains.join(', ') : <span className="sub">{t('cf.workersDev')}</span>}</dd>
            <dt>{t('cf.account')}</dt><dd className="mono">{c.accountId || <span className="sub">{t('cf.fromEnv')}</span>}</dd>
            <dt>{t('cf.email')}</dt><dd>{c.email ? `${c.email.provider}${c.email.to.length ? ' → ' + c.email.to.join(', ') : ''}` : '—'}</dd>
            <dt>{t('cf.last')}</dt><dd>{c.lastDeployedAt ? <>{fmt.relative(c.lastDeployedAt)} · #{c.lastSnapshot ?? '?'} {c.lastSnapshot !== undefined && liveSnapshot !== null && c.lastSnapshot !== liveSnapshot ? <Tag kind="warn">⚠ {t('cf.behind')}</Tag> : <Tag kind="ok">▲ {t('cf.current')}</Tag>}</> : <span className="sub">{t('cf.never')}</span>}</dd>
            {c.lastUrls && c.lastUrls.length > 0 && <><dt>URL</dt><dd>{c.lastUrls.map((u) => <a key={u} href={u} target="_blank" rel="noopener" className="block">{u}</a>)}</dd></>}
          </dl>
          {checks && (
            <div>
              <h3 className="h3">{t('cf.checks')} {checks.ok ? <Tag kind="ok">▲ {t('cf.allGood')}</Tag> : <Tag kind="bad">▼ {t('cf.problems', { n: checks.checks.filter((x) => !x.ok).length })}</Tag>}</h3>
              <ul className="issues">
                {checks.checks.map((x, i) => <li key={i}><Tag kind={x.ok ? 'ok' : 'bad'}>{x.ok ? '✓' : '✗'}</Tag> {x.check}{x.detail ? <span className="sub"> — {x.detail}</span> : null}{x.fix ? <span className="fix"> — {x.fix}</span> : null}</li>)}
              </ul>
            </div>
          )}
          {dry && (
            <p className="alert warn">
              {t('cf.dryResult', { files: dry.files, kb: Math.round(dry.bytes / 1024), snapshot: dry.snapshot })}{dry.unchanged ? ` ${t('cf.unchanged')}` : ''}
              {dry.wranglerCheck && !dry.wranglerCheck.ok ? ` ${t('cf.wranglerFailed')}` : ''}
            </p>
          )}
          {error ? <ErrorBox error={error} /> : null}
          {!checks && c.prerequisites.length > 0 && (
            <details><summary className="sub">{t('cf.prereq')}</summary><ul className="issues">{c.prerequisites.map((p) => <li key={p}>{p}</li>)}</ul></details>
          )}
          <div className="row wrap">
            <span className="hint grow">{t('cf.hint')}</span>
            {s.can('leads.pull') && <Btn small onClick={pull}>{t('cf.pull')}</Btn>}
          </div>
        </div>
      )}
    </Card>
  );
}
