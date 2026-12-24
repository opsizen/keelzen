// Where the files of the library are used: read from the pages, the entries of the lists, the parts and the settings of the draft.
import type { Entry, PageSummary } from '../screens/shared';
import type { SiteState } from './session';

/** `to`: the parts of the address of the screen that changes it. `where`: a key of the i18n tables for what has no title. */
export interface Use { title?: string; where?: 'design' | 'settings'; to: string[] }
export type Usage = Map<string, Use[]>;

const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
/** The files that a text names: in HTML, in CSS and in the fields of a record. */
export const filesIn = (text: string): string[] => [...new Set([...text.matchAll(/\/media\/(?!_v\/)([^"'\\\s)?#<>,]+)/g)].map((m) => decode(m[1]!)))];

/** `fn` for each of `list`, a few at a time. */
async function each<T, R>(list: T[], fn: (x: T) => Promise<R>, at = 8): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(at, list.length) }, async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i]!); } }));
  return out;
}

export async function readUsage(site: Pick<SiteState, 'call' | 'info' | 'types'>): Promise<Usage> {
  const usage: Usage = new Map();
  const note = (text: string, use: Use) => {
    for (const f of filesIn(text)) {
      const have = usage.get(f) ?? [];
      if (!have.some((x) => x.to.join('/') === use.to.join('/') || (x.title && x.title === use.title))) usage.set(f, [...have, use]);
    }
  };
  const { pages } = await site.call<{ pages: PageSummary[] }>('pages.list');
  const work = pages.flatMap((p) => p.sections.map((id) => ({ p, id })));
  const html = await each([...new Set(work.map((w) => w.id))], async (id) => [id, (await site.call<{ html: string }>('sections.get', { id })).html] as const).then((x) => new Map(x));
  for (const { p, id } of work) note(html.get(id) ?? '', { title: p.title, to: ['pages', p.id, 'sections', id] });
  for (const p of await each(pages, (x) => site.call<{ id: string; title: string; seo?: unknown }>('pages.get', { id: x.id }))) note(JSON.stringify(p.seo ?? {}), { title: p.title, to: ['pages', p.id] });
  for (const type of site.types ?? []) {
    const { entries } = await site.call<{ entries: Entry[] }>('entries.list', { type: type.id, limit: 1000 });
    for (const e of entries) note(JSON.stringify(e.fields), { title: e.title, to: type.kind === 'article' ? ['blog', 'edit', e.id] : ['items', type.id] });
  }
  const parts = await site.call<{ components?: { name: string }[] }>('components.list');
  for (const c of await each(parts.components ?? [], (x) => site.call<{ html?: string }>('components.get', { name: x.name }))) note(c.html ?? '', { where: 'design', to: ['design'] });
  note(JSON.stringify(site.info?.settings ?? {}), { where: 'settings', to: ['settings'] });
  return usage;
}
