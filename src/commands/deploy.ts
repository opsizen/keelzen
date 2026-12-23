// Publishing to Cloudflare Workers (static assets + a small Worker for forms) and pulling leads back from D1.
// Settings live in site meta (no secrets). The runtime work (export to disk, bundling, wrangler, credentials from env)
// is done by a deployer the entry point registers; Node registers src/adapters/node/deploy-cloudflare.ts.
import { z } from 'zod';
import { define, o, type RunCtx } from './registry.js';
import { fail } from '../core/errors.js';
import { CfConfigSchema, CfInputSchema, readCfConfig, writeCfConfig, prerequisites, d1NameOf, workerNameOf } from '../deploy/cloudflare/config.js';

export interface CfPublishOptions {
  dryRun?: boolean;
  /** Overrides for this run; saved to the site's deploy settings after a successful real deploy. */
  accountId?: string;
  workerName?: string;
  domains?: string[];
  /** Keep the generated files here instead of a temp dir. */
  outDir?: string;
  /** Dry run only: skip `wrangler deploy --dry-run` validation. */
  skipWranglerCheck?: boolean;
}
/** Preflight overrides (CLI --account / --worker-name / --domain); unset ones fall back to the saved deploy settings. Never saved. */
export type CfPreflightOptions = Pick<CfPublishOptions, 'accountId' | 'workerName' | 'domains'>;
export interface CloudflareDeployer {
  publish(ctx: RunCtx, opts: CfPublishOptions): Promise<unknown>;
  rollback(ctx: RunCtx, version: string, message?: string): Promise<unknown>;
  pullLeads(ctx: RunCtx): Promise<unknown>;
  preflight(ctx: RunCtx, opts?: CfPreflightOptions): Promise<unknown>;
}
const deployers: { cloudflare?: CloudflareDeployer } = {};
export const registerCloudflareDeployer = (d: CloudflareDeployer) => { deployers.cloudflare = d; };
const cf = (): CloudflareDeployer => deployers.cloudflare ?? fail('deploy_unavailable', 'This Keelzen runtime cannot deploy to Cloudflare.', 'Run Keelzen on Node (keelzen serve or the CLI) with wrangler installed (npm install).');
/** The deploy commands and leads.pull are listed only where a deployer is registered (not on Workers). */
const canDeploy = () => !!deployers.cloudflare;

const emailPatch = z.object({ provider: z.enum(['send_email', 'resend', 'webhook', 'none']).optional(), from: z.string().optional(), to: z.array(z.string()).optional() }).strict();
/** Where a deploy or a preflight goes when it is not where the saved settings say. */
const target = CfInputSchema.pick({ accountId: true, workerName: true, domains: true }).shape;

define({
  name: 'deploy.cloudflare.get', title: 'Cloudflare deploy settings', scope: 'admin', available: canDeploy,
  description: 'Account, Worker name, custom domains, D1 database, email provider/sender/recipients, analytics (CSP for Cloudflare Web Analytics), last deployed version and export hash, plus what must be set up in Cloudflare before go-live. No secrets are stored.',
  input: o({}),
  run(ctx) {
    const cfg = readCfConfig(ctx.site);
    return { ...cfg, workerName: workerNameOf(ctx.site.slug, cfg), d1Name: d1NameOf(ctx.site.slug, cfg), prerequisites: prerequisites(ctx.site.slug, cfg, cfg.email.to) };
  },
});

define({
  name: 'deploy.cloudflare.set', title: 'Change Cloudflare deploy settings', scope: 'admin', write: true, available: canDeploy,
  description: 'Change the deploy settings you send; the others stay as they are (domains is replaced whole, [] removes all). analytics cloudflare (default) lets the page CSP load the Cloudflare Web Analytics beacon; none keeps the strict same-origin CSP. email.provider send_email (default) uses Cloudflare Email Routing: email.from must be on a domain with Email Routing enabled and email.to must be verified destination addresses. Credentials are never stored; they come from the server env (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID).',
  input: o({ ...CfInputSchema.shape, d1Name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).optional(), email: emailPatch.optional() }),
  example: { domains: ['example.com', 'www.example.com'], email: { from: 'booking@example.com', to: ['owner@example.net'] } },
  run(ctx, input) {
    const cur = readCfConfig(ctx.site);
    const { d1Name, email, ...rest } = input;
    const next = CfConfigSchema.parse({
      ...cur, ...rest,
      email: { ...cur.email, ...(email ?? {}) },
      ...(d1Name ? { d1: { name: d1Name, ...(cur.d1?.name === d1Name && cur.d1.id ? { id: cur.d1.id } : {}) } } : {}),
    });
    return writeCfConfig(ctx.site, next);
  },
});

define({
  name: 'deploy.cloudflare.publish', title: 'Publish the live site to Cloudflare Workers', scope: 'admin', write: true, openWorld: true, available: canDeploy,
  description: 'Exports the PUBLISHED snapshot, bundles the forms Worker, writes wrangler.jsonc, creates the D1 database when missing and deploys with wrangler (new version goes live only after upload). dryRun:true writes the files and validates them without touching Cloudflare. Credentials come only from the server env. Only deploy when the site owner asked for it.',
  input: o({
    dryRun: z.boolean().default(false),
    ...target,
    outDir: z.string().min(1).optional().describe('CLI only: keep the generated files in this directory.'),
    skipWranglerCheck: z.boolean().default(false),
  }),
  example: { dryRun: true },
  run(ctx, input) {
    return cf().publish(ctx, input);
  },
});

define({
  name: 'deploy.cloudflare.rollback', title: 'Roll the Cloudflare Worker back to a version', scope: 'admin', write: true, openWorld: true, available: canDeploy,
  description: 'Makes an earlier Worker version (with its static assets) live again via wrangler rollback. Version ids are printed by publish and listed by `npx wrangler versions list --name <worker>`.',
  input: o({ version: z.string().regex(/^[0-9a-f-]{8,64}$/), message: z.string().max(200).optional() }),
  run(ctx, input) {
    return cf().rollback(ctx, input.version, input.message);
  },
});

define({
  name: 'deploy.cloudflare.preflight', title: 'Check the Cloudflare account before go-live', scope: 'admin', openWorld: true, available: canDeploy,
  description: 'Read-only API checks: token, account, D1, each custom domain (zone, conflicting DNS), Email Routing enabled on the sender zone and recipients verified. Reports each check with a fix. accountId / workerName / domains check those values instead of the saved settings (for a first deploy); they are not saved.',
  input: o(target),
  example: { domains: ['example.com', 'www.example.com'] },
  run(ctx, input) {
    return cf().preflight(ctx, input);
  },
});

define({
  name: 'leads.pull', title: 'Pull new leads from Cloudflare D1', scope: 'admin', write: true, additive: true, openWorld: true, available: canDeploy,
  description: 'Copies leads stored by the Cloudflare Worker into this site (idempotent by id, resumes from the last pulled row). Needs CLOUDFLARE_API_TOKEN (D1 Read) in the server env.',
  input: o({ from: z.enum(['cloudflare']).default('cloudflare') }),
  run(ctx) {
    return cf().pullLeads(ctx);
  },
});
