// Edit section HTML by ELEMENT PATH and splice the change into the original text (parse5 source locations).
// Untouched markup keeps every byte, so diffs and revisions show only the node that changed.
import { parseFragment } from 'parse5';
import { fail } from '../errors.js';

type Node = any;
export type Path = number[] | string;
export type Position = 'before' | 'after' | 'prepend' | 'append';
export type Op =
  | { op: 'setText'; path: Path; text: string; node?: number }
  | { op: 'setAttr'; path: Path; name: string; value: string }
  | { op: 'removeAttr'; path: Path; name: string }
  | { op: 'setClass'; path: Path; class?: string; add?: string[]; remove?: string[] }
  | { op: 'insertHTML'; path: Path; position: Position; html: string }
  | { op: 'remove'; path: Path }
  | { op: 'move'; path: Path; to: Path; position: Position }
  | { op: 'duplicate'; path: Path }
  | { op: 'replaceHTML'; path: Path; html: string };

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const isEl = (n: Node) => typeof n?.tagName === 'string';
export const childEls = (n: Node): Node[] => (n.childNodes ?? []).filter(isEl);
export const getAttr = (el: Node, name: string): string | undefined => el.attrs?.find((a: any) => a.name === name)?.value;
export const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function parse(html: string): Node {
  return parseFragment(html, { sourceCodeLocationInfo: true });
}

export function toPath(p: Path): number[] {
  if (Array.isArray(p)) return p;
  if (typeof p !== 'string') fail('invalid_path', 'An element path must be an array of numbers or a string like "0.2.1".', 'Take paths from sections.get (field "outline"). The section root is "" or [].', 'path');
  const s = (p as string).trim();
  if (s === '') return [];
  const parts = s.split('.').map(Number);
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) fail('invalid_path', `Path "${p}" is not valid.`, 'Use child indexes separated by dots, for example "0.2.1"; the section root is "".', 'path');
  return parts;
}

/** Root element of a section: the first top-level element. */
export function rootOf(frag: Node): Node {
  const els = childEls(frag);
  if (!els.length) fail('no_root', 'The HTML has no root element.', 'A section must be one <section data-kz-section="…">…</section> element.', 'html');
  return els[0];
}

/** A section has exactly ONE root: <section data-kz-section="id">. */
export function assertSectionRoot(html: string, id: string, frag: Node = parse(html)): void {
  const els = childEls(frag);
  const stray = (frag.childNodes ?? []).some((n: Node) => n.nodeName === '#text' && n.value.trim());
  const root = els[0];
  if (els.length !== 1 || stray || root.tagName !== 'section' || getAttr(root, 'data-kz-section') !== id)
    fail('invalid_section_root', `Section "${id}" must have exactly one root element <section data-kz-section="${id}">.`, `Wrap all content in <section data-kz-section="${id}" class="kz-section">…</section> with no text or tags outside it.`, 'html');
  if (!root.sourceCodeLocation?.endTag) fail('invalid_section_root', `Section "${id}" is missing its closing </section>.`, 'Add </section> at the end.', 'html');
}

/** The HTML of a section for a copy of it with another id, however the old one is quoted. */
export function sectionCopy(html: string, as: string): string {
  const at = rootOf(parse(html)).sourceCodeLocation?.attrs?.['data-kz-section'];
  return at ? `${html.slice(0, at.startOffset)}data-kz-section="${as}"${html.slice(at.endOffset)}` : html;
}

function elAt(root: Node, path: number[]): Node {
  let el = root;
  path.forEach((i, depth) => {
    const kids = childEls(el.tagName === 'template' ? el.content : el);
    if (i >= kids.length)
      fail('path_not_found', `No element at path "${path.join('.')}" (level ${depth}: <${el.tagName}> has only ${kids.length} child elements).`, 'Call sections.get to read the current outline, then use a valid path. Paths after an insert or remove shift.', 'path');
    el = kids[i];
  });
  if (!el.sourceCodeLocation?.startTag)
    fail('implicit_element', `Element <${el.tagName}> at "${path.join('.')}" was added by the HTML parser (it is not in the source).`, `Write the <${el.tagName}> tag explicitly (replaceHTML on the parent), or target one of its children.`, 'path');
  return el;
}

const splice = (s: string, start: number, end: number, text: string) => s.slice(0, start) + text + s.slice(end);
const nlOf = (html: string) => (html.includes('\r\n') ? '\r\n' : '\n');
/** Leading whitespace when the element starts its own line; otherwise null. */
function leadOf(html: string, start: number): string | null {
  const nl = html.lastIndexOf('\n', start - 1);
  const lead = html.slice(nl + 1, start);
  return /^[ \t]*$/.test(lead) && (nl >= 0 || start === 0 || lead.length > 0) ? lead : null;
}
function innerRange(el: Node): [number, number] {
  const loc = el.sourceCodeLocation;
  return [loc.startTag.endOffset, loc.endTag ? loc.endTag.startOffset : loc.endOffset];
}
/** Where a new attribute goes: right before `>` (or before `/>`). */
function attrInsertAt(html: string, el: Node): number {
  const st = el.sourceCodeLocation.startTag;
  let at = st.endOffset - 1;
  if (html[at - 1] === '/') {
    const lastAttrEnd = Math.max(0, ...Object.values(st.attrs ?? {}).map((a: any) => a.endOffset));
    if (lastAttrEnd < at) at -= 1; // the slash belongs to self-closing syntax, not to an unquoted value
  }
  return at;
}
const attrLoc = (el: Node, name: string) => {
  const attrs = el.sourceCodeLocation.startTag.attrs ?? {};
  return attrs[name] ?? attrs[Object.keys(attrs).find((k) => k.toLowerCase() === name.toLowerCase()) ?? ''];
};

function checkFragment(html: string, field = 'html') {
  if (typeof html !== 'string' || !html.trim()) fail('empty_html', 'The HTML is empty.', 'Send the HTML fragment to insert.', field);
}
function checkAttrName(name: string) {
  if (!/^[a-zA-Z_:][\w:.-]*$/.test(name)) fail('invalid_attr', `Attribute name "${name}" is not valid.`, 'Use a valid HTML attribute name, for example "href", "alt", "aria-label".', 'name');
  if (/^on/i.test(name)) fail('forbidden_attr', `Event attributes like "${name}" are not allowed in sections.`, 'Content never runs scripts. Use links, forms (<kz-form>) or platform features instead.', 'name');
  if (name.toLowerCase() === 'style') fail('forbidden_attr', 'style= is not allowed in sections.', 'Use token classes (for example c-accent, fs-xl, p-m, r-l) with setClass, or add a class to the site CSS (theme.setCss).', 'name');
}

function insertion(html: string, el: Node, position: Position, text: string): { at: number; text: string } {
  const loc = el.sourceCodeLocation;
  const nl = nlOf(html);
  if (position === 'before') {
    const lead = leadOf(html, loc.startOffset);
    return { at: loc.startOffset, text: lead !== null ? text + nl + lead : text };
  }
  if (position === 'after') {
    const lead = leadOf(html, loc.startOffset);
    return { at: loc.endOffset, text: lead !== null ? nl + lead + text : text };
  }
  if (VOID.has(el.tagName)) fail('void_element', `<${el.tagName}> cannot contain content.`, 'Use position "before" or "after".', 'position');
  const [a, b] = innerRange(el);
  if (position === 'prepend') return { at: a, text };
  if (position === 'append') return { at: b, text };
  return fail('invalid_position', `Position "${position}" is not valid.`, 'Use one of: before, after, prepend, append.', 'position');
}
/** Range to delete for an element; when it sits alone on its line, the whole line goes. */
function removalRange(html: string, el: Node): [number, number] {
  const loc = el.sourceCodeLocation;
  let s = loc.startOffset;
  let e = loc.endOffset;
  const lead = leadOf(html, s);
  const nextNl = html.indexOf('\n', e);
  if (lead !== null && nextNl >= 0 && /^[ \t\r]*$/.test(html.slice(e, nextNl))) {
    s -= lead.length;
    e = nextNl + 1;
  }
  return [s, e];
}

/** Apply ONE operation to section HTML. */
export function applyOp(html: string, op: Op): string {
  const root = rootOf(parse(html));
  const path = toPath(op.path);
  const el = elAt(root, path);
  const loc = el.sourceCodeLocation;
  switch (op.op) {
    case 'setText': {
      if (VOID.has(el.tagName)) fail('void_element', `<${el.tagName}> has no text inside.`, 'For images use setAttr alt; for inputs use setAttr value/placeholder.', 'path');
      if (typeof op.text !== 'string') fail('invalid_input', 'Missing text.', 'Send {op:"setText", path, text:"…"}.', 'text');
      if (op.node !== undefined) {
        const texts = (el.childNodes ?? []).filter((c: Node) => c.nodeName === '#text');
        const at = texts[op.node]?.sourceCodeLocation;
        if (!at) fail('text_not_found', `<${el.tagName}> at "${path.join('.')}" has ${texts.length} piece(s) of text of its own; there is no number ${op.node}.`, 'Count the text nodes directly inside the element from 0, or leave node out to replace everything inside it.', 'node');
        // The spaces around the piece stay: they separate it from the tags next to it.
        const src = html.slice(at.startOffset, at.endOffset);
        const lead = /^\s*/.exec(src)![0];
        const tail = lead.length < src.length ? /\s*$/.exec(src)![0] : '';
        return splice(html, at.startOffset, at.endOffset, lead + escText(op.text) + tail);
      }
      const [a, b] = innerRange(el);
      return splice(html, a, b, escText(op.text));
    }
    case 'setAttr': {
      checkAttrName(op.name);
      if (!path.length && op.name === 'data-kz-section') fail('forbidden_attr', 'The section id cannot be changed.', 'Create a new section when you need another id.', 'name');
      const text = `${op.name}="${escAttr(String(op.value ?? ''))}"`;
      const a = attrLoc(el, op.name);
      if (a) return splice(html, a.startOffset, a.endOffset, text);
      const at = attrInsertAt(html, el);
      return splice(html, at, at, (/\s/.test(html[at - 1] ?? '') ? '' : ' ') + text);
    }
    case 'removeAttr': {
      if (!path.length && op.name === 'data-kz-section') fail('forbidden_attr', 'The section id cannot be removed.', 'Keep data-kz-section on the root element.', 'name');
      const a = attrLoc(el, op.name);
      if (!a) return html;
      let s = a.startOffset;
      while (s > 0 && /\s/.test(html[s - 1]!)) s--;
      return splice(html, s, a.endOffset, '');
    }
    case 'setClass': {
      let list = (op.class !== undefined ? op.class : getAttr(el, 'class') ?? '').split(/\s+/).filter(Boolean);
      if (op.remove) list = list.filter((c) => !op.remove!.includes(c));
      for (const c of op.add ?? []) if (!list.includes(c)) list.push(c);
      if (!list.length) return applyOp(html, { op: 'removeAttr', path, name: 'class' });
      return applyOp(html, { op: 'setAttr', path, name: 'class', value: list.join(' ') });
    }
    case 'insertHTML': {
      checkFragment(op.html);
      if (!path.length && (op.position === 'before' || op.position === 'after')) fail('outside_root', 'Nothing can be inserted outside the section root.', 'Use position "prepend" or "append" on the root path, or create a new section with sections.create.', 'position');
      const ins = insertion(html, el, op.position, op.html);
      return splice(html, ins.at, ins.at, ins.text);
    }
    case 'remove': {
      if (!path.length) fail('outside_root', 'The root element cannot be removed with a patch.', 'Delete the whole section with sections.delete.', 'path');
      const [s, e] = removalRange(html, el);
      return splice(html, s, e, '');
    }
    case 'duplicate': {
      if (!path.length) fail('outside_root', 'The root element cannot be duplicated with a patch.', 'Duplicate the section with sections.create using the old section HTML.', 'path');
      const ins = insertion(html, el, 'after', html.slice(loc.startOffset, loc.endOffset));
      return splice(html, ins.at, ins.at, ins.text);
    }
    case 'move': {
      if (!path.length) fail('outside_root', 'The root element cannot be moved.', 'Reorder sections with pages.update (the "sections" array).', 'path');
      const toP = toPath(op.to);
      if (toP.length >= path.length && path.every((v, i) => toP[i] === v)) fail('move_into_self', 'An element cannot move into itself.', 'Choose a target outside the element being moved.', 'to');
      const target = elAt(root, toP);
      if (!toP.length && (op.position === 'before' || op.position === 'after')) fail('outside_root', 'Nothing can move outside the section root.', 'Use prepend/append with the root as target.', 'position');
      const text = html.slice(loc.startOffset, loc.endOffset);
      const [s, e] = removalRange(html, el);
      const ins = insertion(html, target, op.position, text);
      if (ins.at > s && ins.at < e) fail('move_into_self', 'The target is inside the element being moved.', 'Choose another target.', 'to');
      // Apply the later offset first so earlier offsets stay valid.
      if (ins.at >= e) return splice(splice(html, ins.at, ins.at, ins.text), s, e, '');
      return splice(splice(html, s, e, ''), ins.at, ins.at, ins.text);
    }
    case 'replaceHTML': {
      checkFragment(op.html);
      return splice(html, loc.startOffset, loc.endOffset, op.html);
    }
    default:
      return fail('unknown_op', `Unknown operation "${(op as any).op}".`, 'Use: setText, setAttr, removeAttr, setClass, insertHTML, remove, move, duplicate, replaceHTML.', 'op');
  }
}

/** Apply several operations in order (re-parsing after each), then check the section root. One failure rejects the batch. */
export function applyOps(html: string, ops: Op[], sectionId?: string): string {
  let out = html;
  ops.forEach((op, i) => {
    try {
      out = applyOp(out, op);
    } catch (e: any) {
      if (e?.code) {
        e.message = `Operation #${i} (${op.op}): ${e.message}`;
        e.field = `ops.${i}${e.field ? '.' + e.field : ''}`;
      }
      throw e;
    }
  });
  if (sectionId !== undefined) assertSectionRoot(out, sectionId);
  return out;
}

/** Visit every source element in the same order applyOp counts paths. */
export function walk(root: Node, fn: (el: Node, path: number[]) => void, path: number[] = []) {
  fn(root, path);
  childEls(root.tagName === 'template' ? root.content : root).forEach((c, i) => walk(c, fn, [...path, i]));
}

/** Elements whose text nobody reads as text of the page. */
export const UNREAD = new Set(['svg', 'math', 'script', 'style', 'template', 'noscript', 'iframe', 'textarea', 'select', 'title']);
/** What a person calls a section: its first heading, else its first text, else what is said of its picture or its form. Undefined: it has none. The admin names an open section the same way (nameOf). */
export function titleIn(html: string): string | undefined {
  const text = (n: Node): string => (n.nodeName === '#text' ? n.value : UNREAD.has(n.tagName) ? '' : n.tagName === 'br' ? ' ' : (n.childNodes ?? []).map(text).join(''));
  const first = (el: Node, of: (el: Node) => string | undefined): string | undefined => {
    if (UNREAD.has(el.tagName)) return undefined;
    const own = of(el)?.replace(/\s+/g, ' ').trim();
    if (own) return own;
    for (const c of childEls(el)) { const x = first(c, of); if (x) return x; }
    return undefined;
  };
  const [root] = childEls(parse(html));
  if (!root) return undefined;
  const title = first(root, (el) => (/^h[1-6]$/.test(el.tagName) ? text(el) : undefined))
    ?? first(root, (el) => ((el.childNodes ?? []).some((n: Node) => n.nodeName === '#text' && n.value.trim()) ? text(el) : undefined))
    ?? first(root, (el) => getAttr(el, el.tagName === 'img' ? 'alt' : el.tagName === 'kz-form' ? 'title' : ''));
  return title && (title.length > 70 ? `${title.slice(0, 68).trimEnd()}…` : title);
}

export interface OutlineNode { path: string; tag: string; class?: string; text?: string; attrs?: Record<string, string> }
/** Element outline so agents can pick paths. */
export function outline(html: string, limit = 400): OutlineNode[] {
  const out: OutlineNode[] = [];
  walk(rootOf(parse(html)), (el, path) => {
    if (out.length >= limit) return;
    const n: OutlineNode = { path: path.join('.'), tag: el.tagName };
    const cls = getAttr(el, 'class');
    if (cls) n.class = cls;
    const text = (el.childNodes ?? []).filter((c: Node) => c.nodeName === '#text').map((c: Node) => c.value).join(' ').replace(/\s+/g, ' ').trim();
    if (text) n.text = text.length > 70 ? text.slice(0, 70) + '…' : text;
    const keep: Record<string, string> = {};
    // Besides identifying attributes: every attribute without a value and every attribute of kz-* tags — they decide what renders.
    const all = String(el.tagName).startsWith('kz-');
    for (const a of (el.attrs ?? []) as { name: string; value: string }[]) {
      if (a.name === 'class') continue;
      if (all || a.value === '' || ['href', 'src', 'alt', 'name', 'id'].includes(a.name)) keep[a.name] = a.value;
    }
    if (Object.keys(keep).length) n.attrs = keep;
    out.push(n);
  });
  return out;
}
