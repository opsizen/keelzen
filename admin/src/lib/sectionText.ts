// The texts, link addresses and pictures of a section as plain fields, and the sections.patch operations that write them back.
// Paths count child elements like src/core/html/ops.ts does. A text field is ONE text node, so the tags next to it
// (<strong>, <br>, a link) are never touched.

export type FieldKind = 'text' | 'href' | 'src' | 'alt' | 'title';
export interface TextField { key: string; path: string; kind: FieldKind; /** Number of the text node; none: the element is empty. */ node?: number; value: string }
export type GroupKind = 'heading' | 'paragraph' | 'listItem' | 'quote' | 'button' | 'link' | 'picture' | 'form' | 'text';
export interface TextGroup { key: string; kind: GroupKind; /** 1–6 for a heading. */ level?: number; /** The whole text as a reader sees it. */ text: string; fields: TextField[] }
export type PatchOp = { op: 'setText'; path: string; text: string; node?: number } | { op: 'setAttr'; path: string; name: string; value: string };

/** Elements whose text is not text of the page, or is read differently by a browser and by the server. */
const SKIP = new Set(['svg', 'math', 'script', 'style', 'template', 'noscript', 'iframe', 'textarea', 'select', 'title']);
const BLOCKS: Record<string, GroupKind> = { h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', p: 'paragraph', li: 'listItem', blockquote: 'quote' };
/** Elements inside a line: the text goes on after them without a space. */
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'cite', 'code', 'del', 'em', 'i', 'ins', 'kbd', 'label', 'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var']);
const MAY_BE_EMPTY = new Set([...Object.keys(BLOCKS), 'a', 'button']);

const isButton = (el: Element) => el.localName === 'button' || (el.localName === 'a' && el.classList.contains('kz-btn'));
const collapse = (s: string) => s.replace(/[ \t\r\n\f]+/g, ' ').replace(/^ | $/g, '');

/** The element a text belongs to for a reader: its button, heading, paragraph or list item, else its link. */
function ownerOf(el: Element, root: Element): { el: Element; kind: GroupKind } {
  let link: Element | undefined;
  for (let cur: Element | null = el; cur && cur !== root; cur = cur.parentElement) {
    if (isButton(cur)) return { el: cur, kind: 'button' };
    if (BLOCKS[cur.localName]) return { el: cur, kind: BLOCKS[cur.localName]! };
    if (cur.localName === 'a') link = cur;
  }
  return link ? { el: link, kind: 'link' } : { el, kind: 'text' };
}

export function sectionTexts(html: string): TextGroup[] {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const root = tpl.content.firstElementChild;
  if (!root) return [];
  const groups = new Map<Element, TextGroup>();
  const whole = new Map<Element, string>();
  const read = (owner: Element, text: string) => whole.set(owner, (whole.get(owner) ?? '') + text);
  const add = (owner: { el: Element; kind: GroupKind }, f: Omit<TextField, 'key'>) => {
    const key = `${f.path}|${f.kind}${f.node ?? ''}`;
    let g = groups.get(owner.el);
    if (!g) {
      g = { key, kind: owner.kind, ...(owner.kind === 'heading' ? { level: Number(owner.el.localName[1]) } : {}), text: '', fields: [] };
      groups.set(owner.el, g);
    }
    g.fields.push({ key, ...f });
  };
  const walk = (el: Element, path: number[]) => {
    if (SKIP.has(el.localName)) return;
    const at = path.join('.');
    const own = ownerOf(el, root);
    if (!INLINE.has(el.localName)) read(own.el, ' ');
    if (el.localName === 'img') {
      const owner = { el, kind: 'picture' as const };
      add(owner, { path: at, kind: 'src', value: el.getAttribute('src') ?? '' });
      add(owner, { path: at, kind: 'alt', value: el.getAttribute('alt') ?? '' });
      return;
    }
    if (el.localName === 'kz-form' && el.hasAttribute('title')) add({ el, kind: 'form' }, { path: at, kind: 'title', value: el.getAttribute('title')! });
    let node = 0, child = 0, texts = 0;
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) {
        read(own.el, n.nodeValue!);
        const value = el.closest('pre') ? n.nodeValue! : collapse(n.nodeValue!);
        if (value) { add(own, { path: at, kind: 'text', node, value }); texts++; }
        node++;
      } else if (n.nodeType === Node.ELEMENT_NODE) walk(n as Element, [...path, child++]);
    }
    if (!INLINE.has(el.localName)) read(own.el, ' ');
    if (!texts && !child && MAY_BE_EMPTY.has(el.localName)) add(own, { path: at, kind: 'text', value: '' });
    if (el.localName === 'a' && el.hasAttribute('href')) add(own, { path: at, kind: 'href', value: el.getAttribute('href')! });
  };
  walk(root, []);
  for (const [el, g] of groups) g.text = collapse(whole.get(el) ?? '');
  return [...groups.values()];
}

/** Address as a person types it: "example.com" and "me@example.com" get what makes them a link. */
export function cleanHref(s: string): string {
  const v = s.trim();
  if (!v || /^([a-z][a-z0-9+.-]*:|\/|#|\{)/i.test(v)) return v;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v)) return 'mailto:' + v;
  if (/^[^\s/]+\.[a-z]{2,}([/?#]\S*)?$/i.test(v)) return 'https://' + v;
  return '/' + v;
}

/** Operations for the edited fields (key → new value), last field first: a text that is emptied would shift the ones after it. */
export function textPatch(groups: TextGroup[], edits: Record<string, string>): PatchOp[] {
  return groups.flatMap((g) => g.fields).filter((f) => f.key in edits && edits[f.key] !== f.value).reverse().map((f) => {
    const v = edits[f.key]!;
    if (f.kind === 'text') return { op: 'setText', path: f.path, text: v, ...(f.node === undefined ? {} : { node: f.node }) };
    return { op: 'setAttr', path: f.path, name: f.kind, value: f.kind === 'href' ? cleanHref(v) : v };
  });
}

/** Whether every edited field still says in `now` what it said in `then`, so that the edits fit a version somebody else saved. */
export function editsFit(then: TextGroup[], now: TextGroup[], edits: Record<string, string>): boolean {
  const values = (g: TextGroup[]) => new Map(g.flatMap((x) => x.fields.map((f) => [f.key, `${x.kind}|${f.value}`])));
  const a = values(then), b = values(now);
  return Object.keys(edits).every((k) => a.get(k) === b.get(k));
}
