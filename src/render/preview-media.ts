// The addresses of files in a draft preview: pictures (/media/…), scripts and fonts of the site (/_kz/site/…). A preview page has an origin
// of its own, so no cookie goes with them, and each one carries the ticket that opens the files of the draft (http/site-files.ts). On the host
// of another site (one admin for several sites) it also says which site it is from: ?site=. The forms and the search carry tickets of their own:
// without them only the forms of the live site take a request, and a search finds what is live. And a frame of another website, which does not run
// there, says so in its place (core/frames.ts).
import { parse } from 'parse5';
import { FRAME_CSS, cssForFrames, frameNote } from '../core/frames.js';
import { fileQuery, mediaUrl } from '../core/media.js';
import type { SiteData } from '../core/site.js';
import { ICON_FILES, iconMediaPath } from '../core/site-icon.js';
import { escAttr, escHtml } from '../core/util.js';

type Node = any;
/** Attributes with one address. srcset has a list of them. */
const ADDRESS = new Set(['src', 'href', 'xlink:href', 'poster']);
const inside = (n: Node): Node[] => (n.tagName === 'template' ? n.content : n).childNodes ?? [];
const attrsOf = (el: Node): Record<string, string> => Object.fromEntries((el?.attrs ?? []).map((a: Node) => [a.name, a.value]));
const langOf = (root: Node): string => attrsOf(inside(root).find((x) => x.tagName === 'html')).lang ?? 'en';
/** The frames of a page, in their order. */
const framesOf = (n: Node): Node[] => inside(n).flatMap((el) => (el.tagName === 'iframe' ? [el] : framesOf(el)));

/**
 * The page with `site` and `ticket` in the address of each file: in attributes, in srcset and in the stylesheet, and with `site` and a ticket of
 * its own, `forms` and `search`, in the address that a form is sent to and in that of the search, which also says how the draft is looked at (`as`).
 * In place of each frame stands a note, with a link to `alone` and its number where that is given (frameAlone). Everything else stays byte for byte.
 */
export function previewMedia(html: string, d: Pick<SiteData, 'settings' | 'media'>, { forms, search, as, alone, ...add }: { site?: string; ticket?: string; forms?: string; search?: string; as?: string; alone?: string }): string {
  const file = (src: string) => fileQuery(src, add);
  const path = iconMediaPath(d);
  const icon = path ? d.media.get(path) : undefined;
  const own = (address: string, ticket?: string, more?: Record<string, string>) => (ticket ? `${address}?${new URLSearchParams({ ...(add.site ? { site: add.site } : {}), ...more, ticket })}` : address);
  const edits: { start: number; end: number; text: string }[] = [];
  const valueOf = (tag: string, name: string, value: string): string => {
    if (name === 'srcset') return value.replace(/(^|[\s,])(\/media\/[^\s,]+)/g, (_, before: string, src: string) => before + file(src));
    if (tag === 'form' && name === 'action') return value === '/_kz/lead' ? own(value, forms) : value;
    if (name === 'data-kz-search') return value.startsWith('/_kz/search/') ? own(value, search, as ? { as } : {}) : value;
    // An element of the site (<my-gallery first="/media/a.jpg">) can have an address anywhere.
    if (!ADDRESS.has(name) && !tag.includes('-')) return value;
    // The icon files (/favicon.ico …) are those of the host, so the page shows the picture they are made from.
    if (add.site && tag === 'link' && icon && value in ICON_FILES) return file(mediaUrl(icon, true));
    return /^\s*\/(?:media|_kz)\//.test(value) ? file(value.trim()) : value;
  };
  const root = parse(html, { sourceCodeLocationInfo: true });
  const notes = new Map(framesOf(root).map((el, i) => [el, frameNote(attrsOf(el), langOf(root), alone && alone + (i + 1))] as const).filter(([, note]) => note));
  const walk = (n: Node) => {
    for (const el of inside(n)) {
      if (!el.tagName) continue;
      const note = notes.get(el);
      if (note) {
        edits.push({ start: el.sourceCodeLocation.startOffset, end: el.sourceCodeLocation.endOffset, text: note });
        continue;
      }
      if (el.tagName === 'style') {
        for (const { value, sourceCodeLocation: at } of el.childNodes) {
          const css = value.replace(/(["'(\s])(\/(?:media|_kz\/site)\/[^"')\s]+)/g, (_: string, before: string, src: string) => before + file(src));
          const text = notes.size ? FRAME_CSS + cssForFrames(css) : css;
          if (text !== value) edits.push({ start: at.startOffset, end: at.endOffset, text });
        }
        continue;
      }
      for (const a of el.attrs) {
        const name = a.prefix ? `${a.prefix}:${a.name}` : a.name;
        const at = el.sourceCodeLocation?.attrs?.[name];
        const value = at ? valueOf(el.tagName, name, a.value) : a.value;
        if (value !== a.value) edits.push({ start: at.startOffset, end: at.endOffset, text: `${name}="${escAttr(value)}"` });
      }
      walk(el);
    }
  };
  walk(root);
  let out = '';
  let pos = 0;
  for (const e of edits.sort((a, b) => a.start - b.start)) {
    out += html.slice(pos, e.start) + e.text;
    pos = e.end;
  }
  return out + html.slice(pos);
}

/** The frame with this number (1 = the first of the page) by itself, as large as the window; undefined when the page has not so many. */
export function frameAlone(html: string, nr: number): string | undefined {
  const root = parse(html, { sourceCodeLocationInfo: true }), el = framesOf(root)[nr - 1];
  if (!el) return undefined;
  const { startOffset, endOffset } = el.sourceCodeLocation, { title, src } = attrsOf(el);
  return `<!doctype html><html lang="${escAttr(langOf(root))}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escHtml(title || src || '')}</title><style>iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style></head><body>${html.slice(startOffset, endOffset)}</body></html>`;
}
