// The page as a still picture that can be clicked. A preview frame with the scripts of the site has an origin of its own, so nothing outside can
// tell what somebody clicks in it. This one has no scripts at all: the admin reads it, finds the text under the pointer and writes into it
// what somebody types. The page is drawn at its full height, so what is measured by the height of the window gets the height of a real one.
import { FRAME_CSS, cssForFrames, frameNote } from '../../../src/core/frames';
import { siteMedia } from '../../../src/core/media';
import { siteFile } from './api';
import type { Face } from './look';
import type { TextGroup } from './sectionText';

/** The HTML of a page of the draft, or as visitors get it with the next publish or have it now (`as`), however long it is. Whatever in the admin needs a page reads it here. `entry`: one of its entries with what is typed and not saved. undefined: the address leads to none. */
export async function pageHtml(call: <T>(name: string, input: Record<string, unknown>) => Promise<T>, path: string, as?: 'visitor' | 'live', entry?: Record<string, unknown>): Promise<string | undefined> {
  for (let at = path, steps = 0; steps < 5; steps++) {
    const r = await call<{ html?: string; location?: string }>('preview.render', { path: at, full: true, uncut: true, ...(as ? { as } : {}), ...(entry ? { entry } : {}) });
    if (!r.location?.startsWith('/')) return r.html;
    at = r.location;
  }
  return undefined;
}

/** The windows that a page is shown in: a computer and a phone. */
export const WINDOWS = { wide: [1440, 900], phone: [390, 780] } as const;
export type Window = keyof typeof WINDOWS;

/** The stylesheet of a page for a still picture: no motion that waits for a script, and 100vh is a window and not the whole page. */
export function stillCss(css: string, [w, h]: readonly [number, number]): string {
  const of: Record<string, number> = { vh: h, vb: h, vmin: Math.min(w, h), vmax: Math.max(w, h) };
  return css
    .replace(/\(\s*scripting\s*:\s*enabled\s*\)/g, '(max-width:0)')
    .replace(/([\s:(,+*/])(-?(?:\d+\.?\d*|\.\d+))[sld]?(vh|vb|vmin|vmax)\b/g, (_, before: string, n: string, unit: string) => `${before}${Math.round(Number(n) * of[unit]!) / 100}px`);
}

/** A tag with its attributes. The admin allows no style in HTML, so those of the page come in through `dress`, which it does allow. */
const TAG = /<[a-z][^\s/>]*(?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*\s*\/?>/gi;
export function dress(root: Element): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-style]')) { el.style.cssText = el.dataset.style!; el.removeAttribute('data-style'); }
}

const FACE = /@font-face\{[^}]*?url\(["']?(\/_kz\/site\/[^)"'?]+)[^}]*\}/g;
const said = (rule: string, name: string) => new RegExp(`${name}:([^;}]+)`).exec(rule)?.[1]?.replace(/^"|"$/g, '');
/** A stylesheet of the site for a still page: its pictures from the draft, and its rules for frames for what stands in their place. */
export const ownCss = (css: string, site: string) => cssForFrames(css).replace(/(["'(\s])(\/media\/[^"')\s]+)/g, (_, before: string, src: string) => before + siteMedia(src, site));

/** A page in parts: its stylesheet, the fonts of the site in it, which `loadFaces` loads, and its body without anything that runs. */
export interface StillPage { css: string; faces: Face[]; body: HTMLElement; lang: string }
/** The HTML of a page as such a page, with the address of its site in the address of every file. */
export function stillPage(html: string, site: string): StillPage {
  let css = '';
  const plain = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, rules: string) => { css += rules + '\n'; return ''; }).replace(TAG, (tag) => tag.replace(/\sstyle=/g, ' data-style='));
  const doc = new DOMParser().parseFromString(plain, 'text/html');
  for (const el of doc.querySelectorAll('script,noscript,link,template,object,embed,.kz-skip')) el.remove();
  for (const el of doc.querySelectorAll('iframe')) {
    const note = frameNote(Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])), doc.documentElement.lang);
    if (note) el.outerHTML = note.replace(' style=', ' data-style=');
    else for (const name of ['src', 'srcdoc']) el.removeAttribute(name);
  }
  for (const el of doc.querySelectorAll('video,audio')) { el.removeAttribute('autoplay'); el.setAttribute('preload', 'none'); }
  for (const el of doc.querySelectorAll('[src],[srcset],[poster]')) {
    for (const name of ['src', 'poster']) { const v = el.getAttribute(name); if (v) el.setAttribute(name, siteMedia(v, site)); }
    const set = el.getAttribute('srcset');
    if (set) el.setAttribute('srcset', set.replace(/(^|[\s,])(\/media\/[^\s,]+)/g, (_, before: string, src: string) => before + siteMedia(src, site)));
    el.removeAttribute('loading');
  }
  const faces = [...css.matchAll(FACE)].map((m): Face => ({ family: said(m[0], 'font-family') ?? '', src: m[1]!, weight: said(m[0], 'font-weight') ?? '400', style: said(m[0], 'font-style') ?? 'normal', range: said(m[0], 'unicode-range') }));
  return { css: FRAME_CSS + ownCss(css.replace(FACE, ''), site), faces, body: doc.body, lang: doc.documentElement.lang };
}

/**
 * What the logo stands on at the top of a page, as a colour: the nearest ground around it, which only the stylesheet of the site knows. A header
 * without one lets the page behind it through; then its writing tells whether that is dark. undefined: this browser cannot say.
 */
export async function logoGround(page: StillPage): Promise<string | undefined> {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const top = page.body.querySelector('.kzh');
  if (!paint || !top) return undefined;
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  Object.assign(frame.style, { position: 'fixed', insetInlineStart: '-9999px', top: '0', width: `${WINDOWS.wide[0]}px`, height: '200px', visibility: 'hidden' });
  frame.srcdoc = '<!doctype html><html><head></head><body></body></html>';
  try {
    await new Promise((loaded) => { frame.onload = loaded; document.body.append(frame); });
    const doc = frame.contentDocument!, view = doc.defaultView as globalThis.Window & typeof globalThis;
    const sheet = new view.CSSStyleSheet();
    sheet.replaceSync(page.css);
    doc.adoptedStyleSheets = [sheet];
    doc.body.className = page.body.className;
    const header = doc.importNode(top, true);
    dress(header);
    doc.body.append(header);
    /** Red, green, blue and how much covers what lies behind, whichever way the colour is written. */
    const seen = (color: string) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); return [...paint.getImageData(0, 0, 1, 1).data] as [number, number, number, number]; };
    const logo = header.querySelector('.kzh-brand') ?? header;
    for (let el: Element | null = logo; el && el !== doc.body; el = el.parentElement) {
      const [r, g, b, cover] = seen(view.getComputedStyle(el).backgroundColor);
      if (cover > 127) return `rgb(${r} ${g} ${b})`;
    }
    const [r, g, b] = seen(view.getComputedStyle(header.querySelector('.kzh-nav a:not([aria-current])') ?? logo).color);
    return view.getComputedStyle(doc.documentElement).getPropertyValue(r * 0.3 + g * 0.6 + b * 0.1 > 150 ? '--kz-surface-dark' : '--kz-surface').trim() || undefined;
  } finally { frame.remove(); }
}

const files = new Map<string, Promise<ArrayBuffer>>();
const covers = (range: string | undefined, text: string) => !range || range.split(',').some((r) => { const m = /U\+([0-9a-f]+)(?:-([0-9a-f]+))?/i.exec(r); return !!m && [...text].some((c) => { const n = c.codePointAt(0)!; return n > 32 && n >= parseInt(m[1]!, 16) && n <= parseInt(m[2] ?? m[1]!, 16); }); });
/** Loads fonts of the site into a document, those of this window or of a frame. */
export function loadFaces(doc: Document, faces: Face[], site: string, text: string): void {
  const Font = (doc.defaultView as (globalThis.Window & typeof globalThis) | null)?.FontFace;
  if (!Font) return;
  for (const f of faces) if (covers(f.range, text)) {
    const key = f.src + '?' + site;
    if (!files.has(key)) files.set(key, siteFile(f.src, site));
    files.get(key)!.then((bytes) => new Font(f.family, bytes, { weight: f.weight, style: f.style, ...(f.range ? { unicodeRange: f.range } : {}) }).load()).then((x) => { doc.fonts.add(x); }, () => files.delete(key));
  }
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const fileOf = (src: string) => src.replace(/[?#].*$/, '');

/** Where the fields of a section are on the page: for each its text node or picture. The page has the texts in the same order, with more between them. */
export function locate(root: Element, groups: TextGroup[]): Map<string, Text | HTMLImageElement> {
  const out = new Map<string, Text | HTMLImageElement>();
  const texts: Text[] = [];
  const walk = root.ownerDocument.createTreeWalker(root, 4 /* text */);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (collapse(n.nodeValue!) && !n.parentElement!.closest('kz-frame')) texts.push(n as Text);
  const pictures = [...root.querySelectorAll('img')];
  let at = 0, pic = 0;
  for (const f of groups.flatMap((g) => g.fields)) {
    if (f.kind === 'text' && f.value) {
      const want = collapse(f.value);
      const i = texts.findIndex((x, n) => n >= at && collapse(x.nodeValue!) === want);
      if (i >= 0) { out.set(f.key, texts[i]!); at = i + 1; }
    } else if (f.kind === 'src' && f.value) {
      const i = pictures.findIndex((x, n) => n >= pic && fileOf(x.getAttribute('src') ?? '') === fileOf(f.value));
      if (i >= 0) { out.set(f.key, pictures[i]!); pic = i + 1; }
    }
  }
  return out;
}

const elementOf = (n: Text | HTMLImageElement): Element => (n.nodeType === 3 ? n.parentElement! : (n as HTMLImageElement));

/** The field of what lies under the pointer: the text itself, else the only one in the element, else the picture around it. */
export function fieldAt(hit: Element, places: Map<string, Text | HTMLImageElement>): string | undefined {
  const all = [...places];
  const exact = all.find(([, n]) => elementOf(n) === hit);
  if (exact) return exact[0];
  const inside = all.filter(([, n]) => hit.contains(elementOf(n)));
  if (inside.length === 1) return inside[0]![0];
  return all.find(([, n]) => elementOf(n).contains(hit))?.[0];
}

/** Write a value into the page; whether it was another one before. The spaces around a text belong to the words next to it. */
export function show(place: Text | HTMLImageElement, value: string, site: string): boolean {
  if (place.nodeType === 3) {
    const was = place.nodeValue!;
    const now = /^\s*/.exec(was)![0] + collapse(value) + (/\S(\s*)$/.exec(was)?.[1] ?? '');
    if (now !== was) place.nodeValue = now;
    return now !== was;
  }
  const img = place as HTMLImageElement;
  if (!/^(\/media\/|https:\/\/).+\.\w{3,4}$/.test(value) || fileOf(img.getAttribute('src') ?? '') === fileOf(value)) return false;
  img.closest('picture')?.querySelectorAll('source').forEach((x) => x.remove());
  img.removeAttribute('srcset');
  img.src = siteMedia(value, site);
  return true;
}
