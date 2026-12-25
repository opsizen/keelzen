// What a person sees of a section: its name, where the rest of its content comes from, whether it is shown, and a copy of it.
import type { MediaItem } from '../screens/shared';
import { newSection } from '../../../src/core/starter';
import type { TextGroup } from './sectionText';

export interface Stored { html: string; version: string; usedBy?: string[] }

const rootOf = (html: string): Element | null => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; };

/** Taken off the page and kept: the attribute `hidden` of its element, which every stylesheet of Keelzen respects. */
export const isHidden = (html: string) => rootOf(html)?.hasAttribute('hidden') ?? false;

/** Content of a section that is kept elsewhere: entries of a list, a form, the details of the business, a part that several pages have. */
export type Source = { kind: 'list' | 'form' | 'part'; name: string } | { kind: 'business' };
export function sourcesOf(html: string): Source[] {
  const out = new Map<string, Source>();
  for (const el of rootOf(html)?.querySelectorAll('kz-slot,kz-form,kz-component') ?? []) {
    const name = el.getAttribute(el.localName === 'kz-slot' && el.getAttribute('name') === 'list' ? 'of' : 'name') ?? '';
    const s: Source | undefined = el.localName === 'kz-form' ? { kind: 'form', name } : el.localName === 'kz-component' ? { kind: 'part', name }
      : el.getAttribute('name') === 'list' ? { kind: 'list', name } : /^(hours|contact|business|map)$/.test(name) ? { kind: 'business' } : undefined;
    if (s) out.set(JSON.stringify(s), s);
  }
  return [...out.values()];
}

/** What a section is called: its first heading, else its first text, else what is said of its picture or its form. Undefined: it has none. The server says the same (titleIn). */
export function nameOf(groups: TextGroup[]): string | undefined {
  const text = (groups.find((g) => g.kind === 'heading' && g.text) ?? groups.find((g) => g.text))?.text ?? groups.flatMap((g) => g.fields).find((f) => (f.kind === 'alt' || f.kind === 'title') && f.value)?.value;
  return text && (text.length > 70 ? text.slice(0, 68).trimEnd() + '…' : text);
}

/**
 * The HTML of a section for a copy. The server gives the copy an id of its own; the ids inside, which links and labels point to, get a number
 * that no other section of the page has.
 */
export function copyOf(html: string, others: string[]): string {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!));
  const taken = others.join('\n');
  let n = 2;
  while ([...ids].some((id) => taken.includes(` id="${id}-${n}"`))) n++;
  const next = (id: string) => (ids.has(id) ? `${id}-${n}` : id);
  return html.replace(/\sdata-kz-section\s*=\s*(?:"[^"]*"|'[^']*')/, '')
    .replace(/(\s(?:id|for|aria-(?:labelledby|describedby|controls|owns))=")([^"]*)"/g, (_, a: string, v: string) => `${a}${v.split(/\s+/).map(next).join(' ')}"`)
    .replace(/(\shref="#)([^"]+)"/g, (_, a: string, v: string) => `${a}${next(v)}"`);
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** A new section for a page in `locale`: a heading with a text, with a picture beside it, or with the button that the site has at its top. */
export function layout(locale: string, more: { picture?: Pick<MediaItem, 'src'> & { alt?: string }; button?: { label: string; href: string } } = {}): string {
  const html = newSection(locale);
  if (more.button) return html.replace('</p>\n', `</p>\n    <div class="kz-cluster"><a class="kz-btn primary" href="${attr(more.button.href)}">${attr(more.button.label)}</a></div>\n`);
  if (!more.picture) return html;
  return html.replace('kz-container kz-stack', 'kz-container kz-split').replace('    <h2>', '    <div class="kz-stack">\n    <h2>')
    .replace('</p>\n', `</p>\n    </div>\n    <div class="kz-media"><img src="${attr(more.picture.src)}" alt="${attr(more.picture.alt ?? '')}"></div>\n`);
}
