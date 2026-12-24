// The pages of a site as a tree: one row for a page in all of its languages, under the page that it belongs to.
import { addressFor, freeName } from '../../../src/core/util';
import { translationMatrix, type PageSummary } from '../screens/shared';

export interface PageRow { group: string; /** The page in the language that is open, else in the first one that has it. */ page: PageSummary; byLocale: Record<string, PageSummary | undefined>; under: PageRow[] }

export function pageTree(pages: PageSummary[], locales: string[], locale: string): PageRow[] {
  const rows = translationMatrix(pages, locales).map<PageRow>(({ group, byLocale }) => ({ group, byLocale, page: byLocale[locale] ?? locales.map((l) => byLocale[l]).find(Boolean) ?? Object.values(byLocale)[0]!, under: [] }));
  const groupOf = new Map(pages.map((p) => [p.id, p.group]));
  const byGroup = new Map(rows.map((r) => [r.group, r]));
  const top: PageRow[] = [];
  for (const r of rows) {
    const parent = r.page.parent ? byGroup.get(groupOf.get(r.page.parent) ?? '') : undefined;
    // A loop, which only a broken import can make, must not hide its pages.
    let up = parent;
    for (let n = 0; up && up !== r && n < 50; n++) up = up.page.parent ? byGroup.get(groupOf.get(up.page.parent) ?? '') : undefined;
    (parent && !up ? parent.under : top).push(r);
  }
  const home = (r: PageRow) => Number(!!r.page.slug);
  return top.sort((a, b) => home(a) - home(b));
}

/** Whether page `id` lies below page `top`. */
export function below(pages: PageSummary[], top: string, id: string): boolean {
  const parents = new Map(pages.map((p) => [p.id, p.parent]));
  let up = parents.get(id);
  for (let n = 0; up && n < 50; n++) { if (up === top) return true; up = parents.get(up); }
  return false;
}

const beside = (pages: PageSummary[], locale: string, parent = '') => (slug: string) => pages.some((p) => p.locale === locale && (p.parent ?? '') === parent && p.slug === slug);
/** The last part of the address that a new page gets when nobody writes one. The server finds it in the same way, so the screen can say it before. */
export const slugOfNew = (pages: PageSummary[], title: string, locale: string, parent?: string) => addressFor(title, 'page', beside(pages, locale, parent), pages.filter((p) => p.locale === locale).length + 1);
/** The same for a page in another language: it keeps the slug of the first one. `parent`: the page above it in that language. */
export function slugOfTranslation(pages: PageSummary[], slug: string, id: string, locale: string): { slug: string; parent?: PageSummary } {
  const up = pages.find((p) => p.id === pages.find((x) => x.id === id)?.parent);
  const parent = up && pages.find((p) => p.group === up.group && p.locale === locale);
  return { slug: slug && freeName(slug, beside(pages, locale, parent?.id)), parent };
}
