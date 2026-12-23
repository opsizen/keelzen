// A draft preview on the host of another site (one admin for several sites). /media/… belongs to the site of the host, so every
// picture and file on the page has to say which site it is from: siteMedia() adds ?site=.
import { parse } from 'parse5';
import { mediaUrl, siteMedia } from '../core/media.js';
import type { SiteData } from '../core/site.js';
import { ICON_FILES, iconMediaPath } from '../core/site-icon.js';
import { escAttr } from '../core/util.js';

type Node = any;
/** Attributes with one address. srcset has a list of them. */
const ADDRESS = new Set(['src', 'href', 'xlink:href', 'poster']);

/** The page with the site named in each /media/ address: in attributes, in srcset and in the stylesheet. Everything else stays byte for byte. */
export function previewMedia(html: string, d: Pick<SiteData, 'settings' | 'media'>, site: string): string {
  const path = iconMediaPath(d);
  const icon = path ? d.media.get(path) : undefined;
  const edits: { start: number; end: number; text: string }[] = [];
  const valueOf = (tag: string, name: string, value: string): string => {
    if (name === 'srcset') return value.replace(/(^|[\s,])(\/media\/[^\s,]+)/g, (_, before: string, src: string) => before + siteMedia(src, site));
    if (!ADDRESS.has(name)) return value;
    // The icon files (/favicon.ico …) are those of the host, so the page shows the picture they are made from.
    if (tag === 'link' && icon && value in ICON_FILES) return siteMedia(mediaUrl(icon, true), site);
    return siteMedia(value.trim(), site);
  };
  const walk = (n: Node) => {
    for (const el of (n.tagName === 'template' ? n.content : n).childNodes ?? []) {
      if (!el.tagName) continue;
      if (el.tagName === 'style') {
        for (const { value, sourceCodeLocation: at } of el.childNodes) {
          const css = value.replace(/(["'(\s])(\/media\/[^"')\s]+)/g, (_: string, before: string, src: string) => before + siteMedia(src, site));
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
