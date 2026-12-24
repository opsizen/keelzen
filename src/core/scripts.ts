// Scripts that belong to a site: small files that define custom elements (<my-logo>) or give its pages a behaviour. They run in the browser
// of every visitor, so only an admin sets, changes, restores or removes one. The check sits where they are written (Site.putScript), so
// that every way in goes through it: commands, undo, the restore of a snapshot, and whatever is added later.
import { fail } from './errors.js';
import { hasScope, type Actor } from './instance.js';
import type { SiteData } from './site.js';
import { sha256Hex } from './sha256.js';

export interface SiteScript {
  code: string;
  /** Names of the custom elements it defines. */
  elements: string[];
  /** On every page, also those without one of its elements. */
  everywhere?: boolean;
  description?: string;
}

/** Largest script in bytes (UTF-8), and how many a site can have. */
export const MAX_SCRIPT_BYTES = 100_000;
export const MAX_SCRIPTS = 20;

/** Name of a custom element that a site may define. `kz-` is the platform's. */
export const elementName = (s: string): boolean => /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(s) && s.length <= 60 && !s.startsWith('kz-');

/** Everything under it belongs to one site: its scripts and its fonts. */
export const SITE_FILES = '/_kz/site/';
/** "<id>.<first 16 characters of the sha256>.<js or woff2>" */
export const siteFile = (name: string): { id: string; hash: string; type: 'js' | 'woff2' } | undefined => {
  const m = /^([a-z0-9][a-z0-9-]{0,79})\.([0-9a-f]{16})\.(js|woff2)$/.exec(name);
  return m ? { id: m[1]!, hash: m[2]!, type: m[3] as 'js' | 'woff2' } : undefined;
};

export const scriptBytes = (code: string): number => new TextEncoder().encode(code).length;
const hashes = new WeakMap<SiteScript, string>();
export function scriptHash(s: SiteScript): string {
  let h = hashes.get(s);
  if (!h) hashes.set(s, (h = sha256Hex(s.code).slice(0, 16)));
  return h;
}
/** The address changes with the content, so browsers keep a file for good. */
export const scriptUrl = (id: string, s: SiteScript): string => `${SITE_FILES}${id}.${scriptHash(s)}.js`;

/** The code without comments, as far as that is needed to look for words in it. */
const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[\s;{}(,])\/\/[^\n]*/g, '$1');

/** Elements that the code defines by a written name; `computed`: it also defines some whose name is only known when it runs. */
export function definedElements(code: string): { names: string[]; computed: boolean } {
  const names = new Set<string>();
  let computed = false;
  for (const [, name] of [...withoutComments(code).matchAll(/customElements\s*\.\s*define\s*\(\s*(?:(?:"([^"]*)"|'([^']*)'|`([^`$]*)`)|(?=[^\s"'`]))/g)].map((m) => [m[0], m[1] ?? m[2] ?? m[3]] as const)) {
    if (name === undefined) computed = true; else names.add(name);
  }
  return { names: [...names], computed };
}

/** What keeps the code from running as a plain deferred script under the content policy of the pages. `fault`: Ports.jsFault. */
export function scriptWarnings(code: string, fault?: (code: string) => string | undefined): string[] {
  const text = withoutComments(code), out: string[] = [];
  if (/^\s*<(?:script|!doctype|html)\b/i.test(text)) out.push('It begins with HTML: browsers read it as a script and stop there. Send only the code between <script> and </script>.');
  if (/^\s*(?:import\s*[\w{*"']|export\s+(?:default|const|let|var|function|class|async|\{|\*))/m.test(text)) out.push('It has import or export: it runs as a plain script, not as a module, and stops there with an error. Bundle it into one file without them (format "iife").');
  const broken = out.length ? undefined : fault?.(code);
  if (broken) out.push(`Browsers cannot read this code and run nothing of it: ${broken}. Repair it and set it again.`);
  if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(text)) out.push('It makes code from text (eval, new Function): the content policy of the pages refuses that.');
  if (/https?:\/\/[^\s"'`]+\.m?js\b/.test(text)) out.push('It names a script on another server: the content policy of the pages refuses to load one.');
  return out;
}

export function requireAdmin(actor: Actor, id: string): void {
  if (hasScope(actor.scopes, 'admin')) return;
  fail('forbidden', `The script "${id}" can only be set, changed, restored or removed by an admin: scripts run in the browser of every visitor.`, 'Ask an admin to do it (scripts.set, scripts.delete, undo or revisions.revert with an admin token).');
}

const uses = (html: string, name: string) => new RegExp(`<${name}[\\s>/]|\\sis="${name}"`).test(html);

/** The custom element that is the logo of the header: only one that a script of the site defines. Without it the header has the picture alone. */
export function logoElement(d: Pick<SiteData, 'scripts' | 'settings'>): string | undefined {
  const name = d.settings.logo.element;
  return name && [...d.scripts.values()].some((s) => s.elements.includes(name)) ? name : undefined;
}

/** The scripts that a page needs, by id: those with one of its elements on the page, and those that are for every page. */
export const scriptsFor = (d: Pick<SiteData, 'scripts'>, body: string): [string, SiteScript][] =>
  [...d.scripts].filter(([, s]) => s.everywhere || !s.elements.length || s.elements.some((name) => uses(body, name)));
