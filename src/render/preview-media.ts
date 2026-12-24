// The addresses of files in a draft preview: pictures (/media/…), scripts and fonts of the site (/_kz/site/…). A preview page has an origin
// of its own, so no cookie goes with them, and each one carries the ticket that opens the files of the draft (http/site-files.ts). On the host
// of another site (one admin for several sites) it also says which site it is from: ?site=. The forms carry a ticket of their own: without it
// only those of the live site take a request.
import { parse } from 'parse5';
import { fileQuery, mediaUrl } from '../core/media.js';
import type { SiteData } from '../core/site.js';
import { ICON_FILES, iconMediaPath } from '../core/site-icon.js';
import { escAttr } from '../core/util.js';

type Node = any;
/** Attributes with one address. srcset has a list of them. */
const ADDRESS = new Set(['src', 'href', 'xlink:href', 'poster']);

/**
 * The page with `site` and `ticket` in the address of each file: in attributes, in srcset and in the stylesheet, and with `site` and `forms`,
 * their ticket, in the address that a form is sent to. Everything else stays byte for byte.
 */
export function previewMedia(html: string, d: Pick<SiteData, 'settings' | 'media'>, { forms, ...add }: { site?: string; ticket?: string; forms?: string }): string {
  const file = (src: string) => fileQuery(src, add);
  const path = iconMediaPath(d);
  const icon = path ? d.media.get(path) : undefined;
  const edits: { start: number; end: number; text: string }[] = [];
  const valueOf = (tag: string, name: string, value: string): string => {
    if (name === 'srcset') return value.replace(/(^|[\s,])(\/media\/[^\s,]+)/g, (_, before: string, src: string) => before + file(src));
    if (tag === 'form' && name === 'action') return forms && value === '/_kz/lead' ? `${value}?${new URLSearchParams({ ...(add.site ? { site: add.site } : {}), ticket: forms })}` : value;
    // An element of the site (<my-gallery first="/media/a.jpg">) can have an address anywhere.
    if (!ADDRESS.has(name) && !tag.includes('-')) return value;
    // The icon files (/favicon.ico …) are those of the host, so the page shows the picture they are made from.
    if (add.site && tag === 'link' && icon && value in ICON_FILES) return file(mediaUrl(icon, true));
    return /^\s*\/(?:media|_kz)\//.test(value) ? file(value.trim()) : value;
  };
  const walk = (n: Node) => {
    for (const el of (n.tagName === 'template' ? n.content : n).childNodes ?? []) {
      if (!el.tagName) continue;
      if (el.tagName === 'style') {
        for (const { value, sourceCodeLocation: at } of el.childNodes) {
          const css = value.replace(/(["'(\s])(\/(?:media|_kz\/site)\/[^"')\s]+)/g, (_: string, before: string, src: string) => before + file(src));
          if (css !== value) edits.push({ start: at.startOffset, end: at.endOffset, text: css });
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
  walk(parse(html, { sourceCodeLocationInfo: true }));
  let out = '';
  let pos = 0;
  for (const e of edits.sort((a, b) => a.start - b.start)) {
    out += html.slice(pos, e.start) + e.text;
    pos = e.end;
  }
  return out + html.slice(pos);
}
