// Rich text with Tiptap: which markup it knows, the HTML it gives back, and the check that a stored text survives it.
// Tiptap drops what it does not know (kz- tags, classes, tables), so a text is only opened in it when nothing gets lost.
import { Editor, type Extensions } from '@tiptap/core';
import { Image } from '@tiptap/extension-image';
import { StarterKit } from '@tiptap/starter-kit';
import { siteMedia } from '../../../src/core/media';

export const EXTENSIONS: Extensions = [
  // No target, rel or class of its own. Without autolink, typing behind a link does not make the link longer.
  StarterKit.configure({ link: { openOnClick: false, autolink: false, defaultProtocol: 'https', HTMLAttributes: { target: null, rel: null, class: null } } }),
  Image,
];

/** The same for the editor on the screen: it loads the pictures of `site`, also on the host of another one. The text keeps their plain address. */
export const editorExtensions = (site: string): Extensions => EXTENSIONS.map((x) => (x !== Image ? x : Image.extend({
  addNodeView: () => ({ HTMLAttributes }) => {
    const dom = document.createElement('img');
    for (const [name, value] of Object.entries(HTMLAttributes)) if (value != null) dom.setAttribute(name, name === 'src' ? siteMedia(value, site) : value);
    return { dom };
  },
})));

const parse = (html: string): DocumentFragment => {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return tpl.content;
};
const isEl = (n: Node | null | undefined): n is Element => n?.nodeType === 1;

/** Take the paragraph out of <li><p>…</p></li> (a nested list may follow it) and, with `quote`, out of a quote that is one paragraph. */
function unwrapParagraphs(root: DocumentFragment, quote = false) {
  for (const el of root.querySelectorAll(quote ? 'li, blockquote' : 'li')) {
    const [first, ...rest] = [...el.children];
    if (first?.localName !== 'p' || first.attributes.length || [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue!.trim())) continue;
    if (rest.every((x) => el.localName === 'li' && /^[uo]l$/.test(x.localName))) first.replaceWith(...first.childNodes);
  }
}

/** Tiptap keeps an empty paragraph at the end to type in; it is not part of the text. */
function dropEmptyEnd(root: DocumentFragment) {
  while (isEl(root.lastElementChild) && root.lastElementChild.localName === 'p' && !root.lastElementChild.childNodes.length) root.lastElementChild.remove();
}

/**
 * Pasted HTML without styles, which the CSP of the admin blocks: bold and italic that a style says become tags
 * (word processors write them so, and wrap a whole text in <b style="font-weight:normal">).
 */
export function cleanPaste(html: string): string {
  // The attribute gets another name before the text is parsed, because the parser already applies the CSP.
  const root = parse(html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[a-z][^>]*>/gi, (tag) => tag.replace(/\sstyle\s*=/gi, ' data-pasted-style=')));
  for (const el of [...root.querySelectorAll('[data-pasted-style]')]) {
    const style = el.getAttribute('data-pasted-style')!;
    el.removeAttribute('data-pasted-style');
    const weight = /font-weight\s*:\s*(\w+)/i.exec(style)?.[1]?.toLowerCase();
    const bold = weight && /^(bold(er)?|[6-9]\d\d)$/.test(weight);
    if (weight && !bold && tagOf(el) === 'strong') { el.replaceWith(...el.childNodes); continue; }
    // A heading is bold by itself.
    if (/^h[1-6]$/.test(el.localName)) continue;
    for (const tag of [bold && tagOf(el) !== 'strong' && 'strong', /font-style\s*:\s*italic/i.test(style) && tagOf(el) !== 'em' && 'em']) {
      if (!tag) continue;
      const mark = document.createElement(tag);
      mark.append(...el.childNodes);
      el.append(mark);
    }
  }
  const box = document.createElement('template');
  box.content.append(root);
  return box.innerHTML;
}

/** HTML of the editor, "" when it is empty. */
export function editorHtml(editor: Editor): string {
  const root = parse(editor.getHTML());
  unwrapParagraphs(root);
  dropEmptyEnd(root);
  const box = document.createElement('template');
  box.content.append(root);
  return box.innerHTML;
}

const SAME: Record<string, string> = { b: 'strong', i: 'em', del: 's', strike: 's' };
const tagOf = (el: Element) => SAME[el.localName] ?? el.localName;
const MARKS = new Set(['strong', 'em', 's', 'u', 'code', 'a']);
const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'hr', 'img']);
const attrsOf = (el: Element) => [...el.attributes].map((a) => ` ${a.name}=${JSON.stringify(a.value)}`).sort().join('');

/** A text form that is equal for two HTML texts that say the same: spaces, <b> for <strong> and the order of nested marks do not count. */
export function canonical(html: string): string {
  const root = parse(html);
  dropEmptyEnd(root);
  unwrapParagraphs(root, true);
  // Text outside of a paragraph is a paragraph.
  let loose: Element | null = null;
  for (const n of [...root.childNodes]) {
    if (n.nodeType === 8 || (isEl(n) && !MARKS.has(tagOf(n)) && n.localName !== 'br')) { loose = null; continue; }
    if (!loose && n.nodeType === 3 && !n.nodeValue!.trim()) continue;
    if (!loose) { loose = document.createElement('p'); root.insertBefore(loose, n); }
    loose.append(n);
  }
  const out: string[] = [];
  let marksNow = '';
  let space = true; // the text so far ends with a space, or a block begins here
  const edge = () => { if (out.length && !/^</.test(out.at(-1)!)) out[out.length - 1] = out.at(-1)!.replace(/ $/, ''); marksNow = ''; space = true; };
  const walk = (n: Node, marks: string[], pre: boolean) => {
    if (n.nodeType === 3) {
      let s = n.nodeValue!;
      if (!pre) {
        s = s.replace(/[ \t\r\n\f]+/g, ' ');
        if (space) s = s.replace(/^ /, '');
      }
      if (!s) return;
      space = s.endsWith(' ');
      const m = [...new Set(marks)].sort().join('');
      out.push((m === marksNow ? '' : `{${m}}`) + s.replace(/</g, '&lt;'));
      marksNow = m;
      return;
    }
    if (n.nodeType === 8) { out.push(`<!--${n.nodeValue}-->`); return; }
    if (!isEl(n)) return;
    const tag = tagOf(n);
    if (MARKS.has(tag)) { for (const c of n.childNodes) walk(c, [...marks, `<${tag}${attrsOf(n)}>`], pre); return; }
    const block = BLOCKS.has(tag) || tag === 'br';
    if (block) edge();
    out.push(`<${tag}${attrsOf(n)}>`);
    for (const c of n.childNodes) walk(c, block ? [] : marks, pre || tag === 'pre');
    if (block) edge();
    out.push(`</${tag}>`);
  };
  for (const n of root.childNodes) walk(n, [], false);
  return out.join('');
}

/** Tags and attributes that are in `a` more often than in `b`: "<kz-icon>", "class". */
function lostParts(a: string, b: string): string[] {
  const count = (html: string) => {
    const m = new Map<string, number>();
    const add = (k: string) => m.set(k, (m.get(k) ?? 0) + 1);
    const visit = (root: ParentNode) => {
      for (const el of root.children) {
        if (tagOf(el) !== 'p') add(`<${tagOf(el)}>`);
        for (const x of el.attributes) add(x.name);
        visit(el.localName === 'template' ? (el as HTMLTemplateElement).content : el);
      }
    };
    visit(parse(html));
    return m;
  };
  const after = count(b);
  const lost = [...count(a)].filter(([k, n]) => n > (after.get(k) ?? 0)).map(([k]) => k);
  // The attributes of a tag that is gone say nothing new.
  const tags = lost.filter((k) => k.startsWith('<'));
  return tags.length ? tags : lost;
}

/** Whether the editor gives a stored text back as it was; if not, what it would drop (empty: only the order of things would change). */
export function survives(html: string): { ok: boolean; lost: string[] } {
  const editor = new Editor({ element: null, injectCSS: false, extensions: EXTENSIONS, content: html });
  const back = editorHtml(editor);
  editor.destroy();
  return canonical(html) === canonical(back) ? { ok: true, lost: [] } : { ok: false, lost: lostParts(html, back) };
}
