// One parse5 walker for every "script vector" in content HTML: used when sections are saved, by validate (source and rendered page),
// and by the draft preview filter. Content never runs scripts.
import { parse as parseDoc, parseFragment } from 'parse5';

type Node = any;
export interface Vector {
  code: 'script_tag' | 'style_tag' | 'inline_handler' | 'inline_style' | 'unsafe_url' | 'iframe_srcdoc' | 'unsafe_tag' | 'meta_refresh';
  tag: string;
  attr?: string;
  value?: string;
  /** Range in the source text to cut to neutralise the vector (the element, or one attribute). */
  start: number;
  end: number;
  el: Node;
}

const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'data', 'xlink:href', 'poster', 'background', 'ping', 'manifest', 'codebase', 'cite', 'longdesc', 'srcset', 'srcdoc', 'content', 'mobile-src']);
const BAD_TAGS = new Set(['object', 'embed', 'base', 'applet', 'frame', 'frameset', 'link', 'meta']);
/** SVG animation (SMIL) tags and the attributes whose values get assigned to the target attribute. */
const SMIL_TAGS = new Set(['animate', 'set', 'animatemotion', 'animatetransform']);
const SMIL_VALUE_ATTRS = new Set(['values', 'to', 'from', 'by']);
const SAFE_DATA_IMG = /^data:image\/(png|jpe?g|gif|webp|avif);base64,/;

/** An address as a browser reads it: without white space and control characters, in lower case. */
export const bareUrl = (value: string): string => Array.from(String(value)).filter((ch) => { const c = ch.codePointAt(0)!; return !(c <= 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0xad || (c >= 0x200b && c <= 0x200f) || c === 0x2028 || c === 0x2029 || c === 0xfeff); }).join('').toLowerCase();

/** URL with a script-running scheme (javascript:, vbscript:, data: that is not a bitmap). */
export function dangerousUrl(value: string, opts: { allowDataImage?: boolean } = {}): boolean {
  const s = bareUrl(value);
  if (/^(javascript|vbscript|livescript|jscript|mocha):/.test(s)) return true;
  if (s.startsWith('data:')) return !(opts.allowDataImage && SAFE_DATA_IMG.test(s));
  return false;
}

/** Platform scripts (never content): JSON-LD blocks and /_kz/*.js files. */
export function isPlatformScript(el: Node): boolean {
  const attrs: { name: string; value: string }[] = el.attrs ?? [];
  const get = (n: string) => attrs.find((a) => a.name === n)?.value;
  if ((get('type') ?? '').toLowerCase() === 'application/ld+json') return attrs.every((a) => a.name === 'type');
  const src = get('src');
  return !!src && /^\/_kz\/[a-zA-Z0-9._/-]+\.js$/.test(src) && !src.includes('..') && attrs.every((a) => ['src', 'defer', 'async'].includes(a.name));
}

export interface VectorOpts {
  /** Skip platform scripts, styles and head tags (rendered pages). */
  platform?: boolean;
}

/** Walk a parse5 tree and return every vector. */
export function findVectors(root: Node, opts: VectorOpts = {}): Vector[] {
  const out: Vector[] = [];
  const walk = (n: Node, inHead: boolean) => {
    for (const el of (n.tagName === 'template' && n.content ? n.content : n).childNodes ?? []) {
      if (!el.tagName) continue;
      const tag = String(el.tagName).toLowerCase();
      const loc = el.sourceCodeLocation;
      const whole = { start: loc?.startOffset ?? 0, end: loc?.endOffset ?? 0, el };
      const head = inHead || tag === 'head';
      if (tag === 'script') {
        if (!(opts.platform && isPlatformScript(el))) out.push({ code: 'script_tag', tag, ...whole });
        continue;
      }
      if (tag === 'style') {
        if (!(opts.platform && head)) out.push({ code: 'style_tag', tag, ...whole });
        continue;
      }
      if (BAD_TAGS.has(tag) && !(opts.platform && head && (tag === 'link' || tag === 'meta'))) {
        const equiv = (el.attrs ?? []).find((a: any) => a.name === 'http-equiv');
        out.push({ code: tag === 'meta' && equiv && /refresh/i.test(equiv.value) ? 'meta_refresh' : 'unsafe_tag', tag, ...whole });
        continue;
      }
      // SMIL can set another element's href at runtime: <a><animate attributeName="href" values="javascript:…">.
      if (SMIL_TAGS.has(tag)) {
        const attrs: { name: string; value: string }[] = el.attrs ?? [];
        const target = attrs.find((a) => a.name.toLowerCase() === 'attributename');
        const bad = target && /href\s*$/i.test(target.value)
          ? target
          : attrs.find((a) => SMIL_VALUE_ATTRS.has(a.name.toLowerCase()) && a.value.split(';').some((part) => dangerousUrl(part)));
        if (bad) {
          out.push({ code: 'unsafe_url', tag, attr: bad.name, value: bad.value.slice(0, 80), ...whole });
          continue;
        }
      }
      for (const a of el.attrs ?? []) {
        const name = (a.prefix ? `${a.prefix}:${a.name}` : a.name).toLowerCase();
        const al = loc?.attrs?.[a.prefix ? `${a.prefix}:${a.name}` : a.name] ?? loc?.attrs?.[a.name];
        const at = al ? { start: al.startOffset, end: al.endOffset, el } : whole;
        if (/^on[a-z]/.test(name)) out.push({ code: 'inline_handler', tag, attr: name, value: a.value, ...at });
        else if (name === 'style' && !opts.platform) out.push({ code: 'inline_style', tag, attr: name, value: a.value.slice(0, 80), ...at });
        else if (tag === 'iframe' && name === 'srcdoc') out.push({ code: 'iframe_srcdoc', tag, attr: name, ...at });
        else if (tag === 'meta' && name === 'http-equiv' && /^(refresh|set-cookie|content-security-policy)$/i.test(a.value.trim())) out.push({ code: 'meta_refresh', tag, attr: name, value: a.value, ...whole });
        // A script of the site reads what is written on its own elements (<my-logo link="…">): no attribute of those holds code either.
        else if (tag.includes('-') && !tag.startsWith('kz-') && dangerousUrl(a.value, { allowDataImage: true })) out.push({ code: 'unsafe_url', tag, attr: name, value: a.value.slice(0, 80), ...at });
        else if (URL_ATTRS.has(name) && name !== 'content' && dangerousUrl(a.value, { allowDataImage: ((tag === 'img' || tag === 'source') && name === 'src') || (tag === 'video' && name === 'poster') })) out.push({ code: 'unsafe_url', tag, attr: name, value: a.value.slice(0, 80), ...at });
      }
      walk(el, head);
    }
  };
  walk(root, false);
  return out;
}

export const vectorsInFragment = (html: string, opts?: VectorOpts) => findVectors(parseFragment(html, { sourceCodeLocationInfo: true }), opts);
export const vectorsInDocument = (html: string, opts?: VectorOpts) => findVectors(parseDoc(html, { sourceCodeLocationInfo: true }), opts);

/** Cut every vector out of a full HTML page (platform scripts stay). Used for draft previews. */
export function stripActive(html: string): string {
  const cuts = vectorsInDocument(html, { platform: true }).filter((v) => v.end > v.start).sort((a, b) => a.start - b.start);
  let out = '';
  let pos = 0;
  for (const c of cuts) {
    if (c.start < pos) continue;
    out += html.slice(pos, c.start);
    pos = c.end;
  }
  return out + html.slice(pos);
}

/** Escape CSS before placing it inside <style>: the tag cannot be closed early. */
export const cssForStyleTag = (css: string) => css.replace(/<\/(?=s)/gi, '<\\/').replace(/<!--/g, '<\\!--');

const VECTOR_FIX: Record<Vector['code'], string> = {
  script_tag: 'Remove <script>. Content never runs scripts; use platform tags (<kz-form>, <kz-slot>) instead.',
  style_tag: 'Remove <style>. Put CSS in the site stylesheet (theme.setCss) and use classes.',
  inline_handler: 'Remove on* attributes. Content never runs scripts.',
  inline_style: 'Remove style=. Use token classes or a class from the site stylesheet (theme.setCss).',
  unsafe_url: 'Use http(s):, tel:, mailto:, a site path (/…) or #anchor.',
  iframe_srcdoc: 'Remove srcdoc. Embed only https URLs in <iframe src>.',
  unsafe_tag: 'Remove the tag (object, embed, base, frame, link, meta are not allowed in content).',
  meta_refresh: 'Remove the meta tag. Use redirects.set for redirects.',
};

/** Human-readable problems for an HTML fragment (empty: safe). `frag`: it is parsed already. */
export function fragmentProblems(html: string, frag?: Node): { code: string; message: string; fix: string }[] {
  return (frag ? findVectors(frag) : vectorsInFragment(html)).map((v) => ({
    code: v.code,
    message: `Unsafe ${v.attr ? `attribute ${v.attr} on <${v.tag}>` : `<${v.tag}>`}${v.value ? ` (${v.value})` : ''}.`,
    fix: VECTOR_FIX[v.code],
  }));
}
