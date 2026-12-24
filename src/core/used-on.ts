// Where a site shows the entries of an item type: read from its sections, with the components, cards and forms that they name.
import type { SiteData } from './site.js';
import { buildUrlTable } from './urls.js';

/** A page, or the page of an entry, with those of its sections that show the type. `path` is null when it has no address. */
export interface ShownOn { kind: 'page' | 'entry'; id: string; title: string; locale: string; path: string | null; sections: string[] }

const TAG = /<kz-(slot|component|form)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
function attrOf(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  return m ? m[1] ?? m[2] ?? m[3] : undefined;
}

/** The item types whose entries a fragment shows: true when it lists them, itself or in its components and cards, false when they are only the choices of a form. */
function typesIn(d: SiteData, html: string): Map<string, boolean> {
  const types = new Map<string, boolean>();
  const components = new Set<string>();
  const read = (part: string) => {
    for (const [, tag, attrs] of part.replace(/<!--[\s\S]*?-->/g, '').matchAll(TAG)) {
      const name = attrOf(attrs!, 'name') ?? '';
      if (/^form$/i.test(tag!)) for (const f of d.forms.get(name)?.fields ?? []) { if (f.optionsFrom) types.set(f.optionsFrom.type, types.get(f.optionsFrom.type) ?? false); }
      if (/^component$/i.test(tag!)) components.add(name);
      if (!/^slot$/i.test(tag!) || name !== 'list') continue;
      const of = attrOf(attrs!, 'of') ?? '';
      types.set(of, true);
      components.add(attrOf(attrs!, 'card') ?? d.types.get(of)?.card ?? '');
    }
  };
  read(html);
  for (const name of components) read(d.components.get(name)?.html ?? ''); // grows while it runs
  return types;
}

/** For each item type the pages whose sections show its entries, drafts included: first those that list them, then those where a form offers them. */
export function typesOnPages(d: SiteData): Map<string, ShownOn[]> {
  const table = buildUrlTable(d, { drafts: true });
  const inSection = new Map([...d.sections].map(([id, html]) => [id, typesIn(d, html)]));
  const lists = new Map<string, ShownOn[]>(), forms = new Map<string, ShownOn[]>();
  for (const [kind, list] of [['page', d.pages], ['entry', d.entries]] as const) {
    for (const x of list) {
      const shown = new Map<string, string[]>(), listed = new Set<string>();
      for (const s of x.sections) for (const [type, list] of inSection.get(s) ?? []) { shown.set(type, [...(shown.get(type) ?? []), s]); if (list) listed.add(type); }
      for (const [type, sections] of shown) {
        const out = listed.has(type) ? lists : forms;
        out.set(type, [...(out.get(type) ?? []), { kind, id: x.id, title: x.title, locale: x.locale, path: table.pathOf(kind, x.id) ?? null, sections }]);
      }
    }
  }
  for (const [type, pages] of forms) lists.set(type, [...(lists.get(type) ?? []), ...pages]);
  return lists;
}
