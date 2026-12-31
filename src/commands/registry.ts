// Command registry: ONE definition per operation. HTTP (/api/cmd), MCP (/mcp) and the CLI all call execute().
// Every write runs under the site's write lock and lands in the action journal (who, via, command, args summary, result).
import { z } from 'zod';
import { KzError, type Result } from '../core/errors.js';
import { hasScope, type Actor, type Scope } from '../core/instance.js';
import { namesAt, rightName } from '../core/names.js';
import { withoutPasswords } from '../core/net.js';
import type { Platform } from '../core/platform.js';
import { checkSeen, type Pending } from '../core/publish.js';
import { newStep, type Site } from '../core/site.js';
import { remade } from '../core/util.js';

export interface Ctx {
  platform: Platform;
  actor: Actor;
  /** Slug of the site the request targets (host, header or CLI flag). */
  siteSlug?: string;
  /** Request origin ("https://example.com") for absolute URLs in answers. */
  origin?: string;
  /** Set for the commands of a batch: the steps of all of them so far, the list whose review publish.pending found up to date, and the patches of the settings of which the caller knows what goes with them (ifUnchanged). */
  batch?: { steps: string[]; seen?: Pending; patches?: Record<string, unknown>[] };
}
export interface RunCtx extends Ctx {
  /** Present for site commands. */
  site: Site;
}
export interface SlowCtx extends RunCtx {
  /** What `fn` stores is one transaction under the write lock. All of them are one step of the history. */
  save<T>(fn: () => T): Promise<T>;
}

export interface Command<S extends z.ZodType = z.ZodType> {
  name: string;
  title: string;
  /** Text for agents; a function when it names a limit of the runtime. */
  description?: string | ((platform: Platform) => string);
  example?: unknown;
  input: S;
  scope: Scope;
  /** Writes: serialized per site and journaled. */
  write?: boolean;
  /**
   * run() has no awaits and is one transaction: nobody writes between what it reads and what it stores, also not another process
   * (the CLI beside a server), and an error stores nothing.
   */
  atomic?: boolean;
  /**
   * run() waits for other computers for many seconds, and nobody who saves something meanwhile should wait with it. So it runs without the write lock and
   * stores only with ctx.save (SlowCtx). Not in a batch, which holds the lock.
   */
  slow?: boolean;
  /**
   * For writes: what takes seconds and stores nothing, so nobody who saves something meanwhile should wait with it. It comes before the write lock, but for a
   * batch, which holds it. run() makes sure of it: somebody may have saved something since, and an error is told only there.
   */
  before?(ctx: RunCtx, input: z.infer<S>): Promise<unknown>;
  /** Instance commands do not need a site (site.create, site.list, tokens.*). */
  instance?: boolean;
  /**
   * For writes: only adds something new and changes, replaces, removes or sends nothing that is there. Every other write is
   * announced as destructive (MCP annotation destructiveHint), because apps ask the person before those.
   */
  additive?: boolean;
  /** Reaches the public internet or people outside (MCP annotation openWorldHint). */
  openWorld?: boolean;
  /** False hides the command from every list (HTTP, MCP, admin, guide) on a runtime that cannot run it. */
  available?: () => boolean;
  run(ctx: RunCtx, input: z.infer<S>): unknown | Promise<unknown>;
}

const registry = new Map<string, Command>();
const toolNames = new Map<string, string>();

export function define<S extends z.ZodType>(cmd: Command<S>): Command<S> {
  if (registry.has(cmd.name)) throw new Error('Duplicate command name: ' + cmd.name);
  registry.set(cmd.name, cmd as unknown as Command);
  toolNames.set(toolName(cmd.name), cmd.name);
  return cmd;
}
export const listCommands = () => [...registry.values()].filter((c) => c.available?.() ?? true);
export const getCommand = (name: string) => registry.get(name) ?? registry.get(toolNames.get(name) ?? '');
export const describe = (cmd: Command, platform: Platform) => (typeof cmd.description === 'function' ? cmd.description(platform) : cmd.description);
/** MCP tool names cannot contain dots: pages.create → pages_create. */
export const toolName = (cmdName: string) => cmdName.replace(/\./g, '_');
export const o = z.strictObject;

function inputError(e: z.ZodError, cmd: Command): KzError {
  // A name that is none goes first: the field that is missing is mostly the one that somebody meant with it.
  const i = e.issues.find((x) => x.code === 'unrecognized_keys') ?? e.issues[0]!, at = i.path.join('.');
  const wrong = (i as { keys?: string[] }).keys ?? [], example = cmd.example ? ` Example: ${JSON.stringify(cmd.example)}.` : '';
  const names = namesAt(cmd.input, wrong.length ? i.path : []), takes = `${wrong.length && at ? `"${at}"` : cmd.name} takes`;
  return new KzError('invalid_input', `Invalid input for ${cmd.name}${at ? ` at "${at}"` : ''}: ${wrong.length ? `there is no ${wrong.map((x) => `"${x}"`).join(', no ')}` : i.message}.`,
    (!wrong.length && example ? 'Send input matching the command schema.' : wrong.length === 1 ? rightName(wrong[0]!, names, takes) : `${takes} ${names.join(', ') || 'nothing'}.`) + example, [...i.path, ...wrong.slice(0, 1)].join('.') || undefined,
    // The rule that was broken, for a form that says it in its own words.
    e.issues.slice(0, 8).map((x) => { const { code, maximum: max, minimum: min, format } = x as { code: string; maximum?: number; minimum?: number; format?: string }; return { field: x.path.join('.'), message: x.message, code, ...(max !== undefined ? { max } : {}), ...(min !== undefined ? { min } : {}), ...(format ? { format } : {}) }; }));
}

/** A text of the field `name` without the password that somebody has typed into an address, or with a colon behind the name of the user. */
const told = (name: string, text: string): string => (name === 'user' ? text.replace(/:[^]*$/, ':…') : withoutPasswords(text, /^(?:url|file|list|skip)$/.test(name) || undefined));
/** What is sent about an order or a discount code without the email of its buyer, whatever the field is called, and without the note, which may say who it is: orders need the scope content and codes the scope publish, the journal only read. The code itself is left out by summarize. */
export const aboutOrder = (v: object): object => withoutEmails({ ...v, ...('note' in v && typeof v.note === 'string' ? { note: `[${v.note.length} chars]` } : {}) });
export const withoutEmails = <T>(v: T): T => remade(v, (x) => (typeof x === 'string' ? x.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[email]') : undefined));
/** Short summary of command input for the journal, which every key may read: without secrets, also those in an address, and without the code of a script. */
export function summarize(v: unknown, depth = 0, name = ''): unknown {
  if (typeof v === 'string') { const s = told(name, v.slice(0, 2000)); return v.length > 200 ? s.slice(0, 200) + `…(${v.length} chars)` : s; }
  if (Array.isArray(v)) return depth > 3 ? `[${v.length} items]` : v.slice(0, 20).map((x) => summarize(x, depth + 1, name));
  if (v && typeof v === 'object') {
    if (depth > 3) return '{…}';
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = /token|secret|password|base64|data|^(?:code|key)$/i.test(k) && typeof x === 'string' ? `[${x.length} chars]` : summarize(x, depth + 1, k);
    return out;
  }
  return v;
}

/** The stored summary as it is read. Older releases kept the beginning of a script there, and the passwords in addresses. */
export function journalArgs(command: string, args: string): unknown {
  const all = (x: unknown, name = ''): unknown => (typeof x === 'string' ? told(name, x) : Array.isArray(x) ? x.map((y) => all(y, name)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, all(y, k)])) : x);
  let v: unknown;
  // One that was too long is cut off and no JSON: each of its texts may be an address.
  try { v = all(JSON.parse(args)); } catch { return args.replace(/(?<=")(?:[^"\\]|\\.)+/g, (x) => withoutPasswords(x, true)); }
  const code = command === 'scripts.set' ? (v as { code?: unknown }).code : undefined;
  return typeof code === 'string' && !/^\[\d+ chars\]$/.test(code) ? { ...(v as object), code: `[${/…\((\d+) chars\)$/.exec(code)?.[1] ?? code.length} chars]` } : v;
}

/** How a caller without the scope `need` gets on. A person and an app that somebody connected have no token to exchange. */
export function widerScope(actor: Actor, need: Scope): string {
  if (actor.session) return `Ask an admin for the role "${need}", on the screen People.`;
  if (!actor.app) return `Ask an admin for a token with scope "${need}" (auth.tokens.create).`;
  if (need === 'admin') return 'Connected apps never get this. The owner does it in the admin.';
  return need === 'publish' ? 'Ask the owner to do it in the admin (publish there), or to connect the app again and choose "Change and publish".' : 'Ask the owner to do it in the admin, or to connect the app again and allow more.';
}

export async function execute(ctx: Ctx, name: string, rawInput: unknown): Promise<Result> {
  return executeInternal(ctx, name, rawInput, false);
}

async function executeInternal(ctx: Ctx, name: string, rawInput: unknown, locked: boolean): Promise<Result> {
  const cmd = getCommand(name);
  const failed = (e: KzError): Result => ({ ok: false, error: e.toJSON() });
  if (!cmd) return failed(new KzError('unknown_command', `Unknown command "${name}".`, 'List commands with GET /api/commands, MCP tools/list, or `keelzen help`.'));
  if (!hasScope(ctx.actor.scopes, cmd.scope))
    return failed(new KzError('forbidden', `${cmd.name} needs scope "${cmd.scope}"; ${ctx.actor.name} has [${ctx.actor.scopes.join(', ')}].`, widerScope(ctx.actor, cmd.scope)));
  let site: Site | undefined;
  if (!cmd.instance) {
    const slug = ctx.siteSlug ?? ctx.actor.site ?? undefined;
    if (!slug) return failed(new KzError('site_required', `${cmd.name} needs a target site.`, 'Call it on the site host, send header "X-Keelzen-Site: <slug>", or pass --site <slug> on the CLI.'));
    if (ctx.actor.site && ctx.actor.site !== slug) return failed(new KzError('forbidden', `${ctx.actor.session ? 'You have access' : 'This token belongs'} to site "${ctx.actor.site}", not "${slug}".`, ctx.actor.session ? 'Ask an admin, who can change that on the screen People.' : 'Use a token issued for this site.'));
    try {
      site = ctx.platform.site(slug);
    } catch (e) {
      if (e instanceof KzError) return failed(e);
      throw e;
    }
  }
  const parsed = cmd.input.safeParse(rawInput ?? {});
  if (!parsed.success) return failed(inputError(parsed.error, cmd));
  const run = async (): Promise<Result> => {
    let res: Result;
    const outer = site?.step, step = cmd.write && site ? newStep(ctx.actor) : undefined, held = step && !cmd.slow;
    if (step) ctx.batch?.steps.push(step.id);
    if (held) site!.step = step;
    try {
      const save: SlowCtx['save'] = (fn) => ctx.platform.withLock(site!.slug, async () => site!.marked(step!, () => site!.db.transaction(fn)));
      const go = () => cmd.run({ ...ctx, site: site!, ...(cmd.slow ? { save } : {}) }, parsed.data);
      res = { ok: true, data: await (cmd.atomic && site ? site.db.transaction(go) : go()) };
    } catch (e: any) {
      if (e instanceof KzError) res = failed(e);
      else if (e instanceof z.ZodError) res = failed(inputError(e, cmd));
      else {
        ctx.platform.log('error', `command ${cmd.name} crashed`, { error: String(e?.stack ?? e) });
        res = failed(new KzError('internal', `Internal error in ${cmd.name}: ${String(e?.message ?? e).slice(0, 300)}`, 'Try again; if it persists, report it with this message.'));
      }
    } finally {
      if (held) site!.step = outer;
    }
    const ops = cmd.name === 'batch' ? (parsed.data as { ops: { cmd: string }[] }).ops.map((op) => op.cmd) : undefined;
    // A batch that only reads is no write, like the one that asks what a delete would take from others.
    if (ops ? ops.some((x) => getCommand(x)?.write) : cmd.write) {
      try {
        const args = ops ? JSON.stringify({ ops }) : JSON.stringify(summarize(/^(?:orders|discounts)\./.test(cmd.name) ? aboutOrder(parsed.data as object) : parsed.data)).slice(0, 4000);
        const who = `${ctx.actor.name} (${ctx.actor.id})`;
        if (site) site.journal(who, ctx.actor.via, cmd.name, args, res.ok, res.ok ? undefined : res.error.code);
        else ctx.platform.instance.journal(who, ctx.actor.via, cmd.name, args, res.ok, res.ok ? undefined : res.error.code);
      } catch { /* the journal must never break a command */ }
    }
    return res;
  };
  if (cmd.before && site && !locked) await cmd.before({ ...ctx, site }, parsed.data).catch(() => undefined);
  return cmd.write && site && !locked && !cmd.slow ? ctx.platform.withLock(site.slug, run) : run();
}

const named = o({ entity: z.string(), id: z.string(), title: z.string().optional() });
define({
  name: 'batch', title: 'Run several commands in order', scope: 'read', write: true, openWorld: true,
  description: 'One write lock for all ops; checks the scope of EVERY op before running. Each result has cmd, ok, data or error. Stops at the first error by default (stopOnError:false to continue). Not a transaction; no nested batch. publish.pending with a review, then your own changes, then publish: takes live only that list and your changes. ifUnchanged: what you go by when others edit too. No op runs (changed_since, with who and when in data) when one of records was saved after revision, the newest one that you have read (revisions.list), or when another version is live than live. With undoes (the ids that revisions.revert gets in ops) or goes (the records that ops delete or hide) no op runs either (used_elsewhere, with uses in data) when something that goes away with them is used by now on a page, in a menu or elsewhere, or when a section is hidden or comes back with them on another page, and uses does not name that; and none runs when one of undoes cannot be taken back. Send it with whatever would replace the work of others, like revisions.revert with force, and with a delete: whoever decides then knows which pages lose something with it.',
  input: o({
    ops: z.array(o({ cmd: z.string().min(1), input: z.unknown().optional() })).min(1).max(200),
    stopOnError: z.boolean().default(true),
    ifUnchanged: o({
      revision: z.number().int().min(0),
      records: z.array(z.string().regex(/^[a-z]+:./s)).max(5000).describe('"<entity>:<entityId>" as in revisions.list, like "section:home-hero", or one of the settings, like "settings:business.hours"'),
      live: z.number().int().positive().nullable().optional().describe('live of publish.pending'),
      undoes: z.array(z.number().int().positive()).max(5000).optional().describe('Every revision that ops take back'),
      patches: z.array(z.record(z.string(), z.unknown())).max(100).optional().describe('Every patch that ops send to site.update, checked like undoes: a language that goes is named by all that is written in it'),
      goes: z.array(z.string().regex(/^(section|page|entry|media|component|form|type|menu|script|font|redirect):./s)).max(5000).optional().describe('Every record that ops delete or hide, like "media:photos/door.jpg", checked like undoes'),
      uses: z.array(named.extend({ type: z.string().optional(), section: z.string().optional(), gone: named, as: z.enum(['hidden', 'back']).optional() })).max(5000).optional().describe('What may change with them: uses of the error, or of revisions.get'),
    }).optional(),
  }),
  example: { ops: [{ cmd: 'site.get', input: {} }, { cmd: 'pages.list', input: {} }] },
  async run(ctx, input) {
    for (const op of input.ops) {
      const child = getCommand(op.cmd);
      if (child?.name === 'batch') throw new KzError('batch_nested', 'Batches cannot be nested.', 'Put all commands in one ops array.', 'ops');
      if (child?.slow) throw new KzError('batch_slow', `${child.name} takes too long for a batch, which nobody can save beside.`, 'Call it by itself.', 'ops');
      if (child && !hasScope(ctx.actor.scopes, child.scope)) throw new KzError('forbidden', `${child.name} needs scope "${child.scope}".`, ctx.actor.app || ctx.actor.session ? widerScope(ctx.actor, child.scope) : `Use a token with scope "${child.scope}" for the whole batch.`, 'ops');
    }
    if (input.ifUnchanged) checkSeen(ctx.site, ctx.actor, input.ifUnchanged);
    const results: ({ cmd: string } & Result)[] = [];
    const batch = { steps: [], patches: input.ifUnchanged?.patches };
    for (const op of input.ops) {
      const r = await executeInternal({ ...ctx, siteSlug: ctx.site.slug, batch }, op.cmd, op.input, true);
      results.push({ cmd: op.cmd, ...r });
      if (!r.ok && input.stopOnError) break;
    }
    return { results };
  },
});
