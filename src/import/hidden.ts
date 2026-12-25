// Words that nobody saw on the old website. Most often somebody has broken in there and put links into an article for search engines, with one of a dozen tricks
// that keep them out of sight. Here they would stand in the text for everybody. Far more words are out of sight only until a visitor does something: the answer
// below a question, the parts of tabs, a hint at a word, what comes in while the reader scrolls. Those belong to the article. Pure: it loads nothing.
import { getAttr } from '../core/html/ops.js';
import { above, after, before, every, OPENS, wordsOf, type Node } from './tree.js';

/** The declarations of a style by their names. */
type Style = Map<string, string>;
const styleOf = (css: string): Style => new Map(css.toLowerCase().split(';').map((x) => { const at = x.indexOf(':'); return [x.slice(0, at).trim(), x.slice(at + 1).replace(/[\s,]+/g, ' ').trim()]; }));
/** What a browser says of the attribute "hidden". */
const AWAY: Style = new Map([['display', 'none']]);
/** Styles on top of each other. What is "!important" stays. */
function together(styles: Style[]): Style {
  const out: Style = new Map();
  for (const s of styles) for (const [k, v] of s) if (v.includes('!important') || !out.get(k)?.includes('!important')) out.set(k, v);
  return out;
}

const PIXELS: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 38, mm: 3.8, em: 16, rem: 16 };
/** Comes in with a movement. */
const MOVES = /anim|\bwow|\baos|fade|reveal|appear|parallax|viewport|lazy|scroll|slid|zoom|bounce|motion|effect|transition|\bult-/i;
const moves = (el: Node, r: Style): boolean => MOVES.test(`${getAttr(el, 'class') ?? ''} ${el.attrs.map((a: { name: string }) => a.name).join(' ')} ${[...r.keys()].join(' ')}`);

function hides(el: Node, r: Style): boolean {
  const of = (name: string): string => (r.get(name) ?? '').replace('!important', '').trim();
  const long = (value = ''): number | undefined => { const [, n, unit] = /^(-?[\d.]+)([a-z]+|%)?$/.exec(value) ?? []; return n === undefined ? undefined : parseFloat(n) * (PIXELS[unit!] ?? 1); };
  /** Not more than so many pixels. */
  const small = (name: string, most: number): boolean => { const n = long(of(name)); return n === 0 || (n !== undefined && n > 0 && n <= most && /(?:\d|px)$/.test(of(name))); };
  const far = (least: number, ...names: string[]): boolean => names.some((x) => (long(of(x)) ?? 0) <= -least), pictures = el.tagName === 'img' || el.held.pictures > 0;
  /** The room on the left of a line. */
  const left = (kind: string): number => { const all = of(kind).split(' '); return Math.max(0, long(of(`${kind}-left`) || (all[3] ?? all[1] ?? all[0])) ?? 0); };
  if (of('display') === 'none' || of('clip').startsWith('rect(') || /^(?:inset\((?:50|100)%|(?:circle|ellipse)\(0|polygon\(0 0 0 0 0)/.test(of('clip-path')) || /scale\(0(?: 0)?\)|[ (]-\d{4}/.test(of('transform'))) return true;
  // The number of an item stands to the left of its lines, as Word writes a list.
  if ((long(of('text-indent')) ?? 0) + left('margin') + left('padding') <= -100) return true;
  // Beside the window. A box that a theme moves over the one above it goes some hundred pixels up at most.
  if (far(900, 'left', 'right', 'top', 'bottom', 'margin-left', 'margin-right', 'margin-top') || /(?:^| )-\d{4}/.test(of('margin'))) return true;
  if (/^(?:absolute|fixed)$/.test(of('position')) && far(100, 'left', 'right', 'top', 'bottom')) return true;
  // A box without room for a line.
  if ((el.tagName === 'marquee' || /hidden|clip/.test(`${of('overflow')} ${of('overflow-x')} ${of('overflow-y')}`)) && ['height', 'width', 'max-height', 'max-width'].some((x) => small(x, 5))
    && ![...r].some(([k, v]) => /^(?:padding|min-height|aspect-ratio)/.test(k) && /[1-9]/.test(v))) return true;
  // Letters without a size. The parts in it can have one of their own: then it only closes the gaps between them.
  if (small('font-size', 2) && !pictures && !el.held.sized) return true;
  if (/^(?:hidden|collapse)$/.test(of('visibility'))) return !moves(el, r);
  const seen = of('opacity');
  return !!seen && parseFloat(seen) / (seen.endsWith('%') ? 100 : 1) < 0.02 && !pictures && !el.held.headings && !moves(el, r);
}

// ---------- the styles in a text ----------

/** A part of a selector, like "p.note#a1:hover". `odd`: it asks for more than names. `to`: how it stands to the part behind it, " ", ">", "+" or "~". */
interface Part { tag: string; names: string[]; odd: boolean; to: string }
/** `parts`: from the last one to the first. `wide`: it is for windows of some width alone. */
interface Rule { n: number; parts: Part[]; style: Style; weight: number; wide: boolean }
/** So many rules of a text are read, and so many for one name. */
const RULES = 5000, EACH = 40;
/** What brings something out of sight, or back. */
const SIGHT = /^(?:display|visibility|opacity|clip(?:-path)?|transform|position|left|right|top|bottom|text-indent|font-size|aspect-ratio|(?:margin|padding|overflow)(?:-\w+)?|(?:(?:min|max)-)?(?:height|width))$/;
/** A class that a script gives to what is to be seen now. */
const STATE = /^\.(?:.*[-_])?(?:shown?|open(?:ed)?|active|visible|expanded|selected|current|in|on)$/i;

function partsOf(selector: string): Part[] {
  const bits = selector.trim().split(/\s*([>+~])\s*|\s+/);
  // What stands before or behind an element is another thing.
  if (!bits[0] || bits.length > 19 || /::|:(?:before|after|first-l)/.test(selector)) return [];
  return bits.flatMap((x, i): Part[] => (i % 2 ? [] : [{ tag: /^[a-z][\w-]*/i.exec(x!)?.[0].toLowerCase() ?? '', names: x!.match(/[.#][\w-]+/g) ?? [], odd: /[:!]/.test(x!), to: bits[i + 1] ?? ' ' }])).reverse();
}
function rulesIn(styles: Node[]): Rule[] {
  const out: Rule[] = [];
  for (const el of styles) {
    const css: string = (el.childNodes ?? []).map((x: Node) => x.value ?? '').join('').replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '').replace(/@[^@{};]*;/g, ''), bits = css.split(/([{}])/), open: string[] = [];
    for (let i = 0; i + 1 < bits.length && out.length < RULES; i += 2) {
      if (bits[i + 1] === '{') { open.push(bits[i]!.trim()); continue; }
      const names = open.pop();
      // On paper, in the steps of a movement and within another rule it says nothing of what people see at first.
      if (!names || names.startsWith('@') || open.length > 4 || open.some((x) => !/^@(?:media|container|supports|layer)\b/i.test(x) || /\bprint\b/i.test(x))) continue;
      const style = styleOf(bits[i]!), wide = open.some((x) => /^@(?:media|container)/i.test(x) && !/^@media\s+(?:only\s+)?(?:screen|all)$/i.test(x));
      if (![...style.keys()].some((k) => SIGHT.test(k))) continue;
      for (const x of names.replace(/\[[^[\]]*\]|\([^()]*\)/g, '!').split(',')) {
        const parts = partsOf(x), all = parts.flatMap((p) => p.names);
        if (parts.length) out.push({ n: out.length, parts, style, wide, weight: all.filter((y) => y[0] === '#').length * 10_000 + (all.filter((y) => y[0] === '.').length + parts.filter((p) => p.odd).length) * 100 + parts.filter((p) => p.tag).length });
        if (out.length >= RULES) break;
      }
    }
  }
  return out;
}

/** The id and the classes of an element, as a selector writes them. */
const namesOf = (el: Node): string[] => (el.names ??= [`#${getAttr(el, 'id')?.trim()}`, ...(getAttr(el, 'class') ?? '').slice(0, 1000).split(/\s+/, 30).filter(Boolean).map((x: string) => `.${x}`)]);
/** Whether a part is for an element: 2 as it is, 1 at some times or with one more name, 0 never. */
function meets(p: Part, el: Node): 0 | 1 | 2 {
  if (p.tag && p.tag !== el.tagName) return 0;
  const own = namesOf(el), n = p.names.filter((x) => own.includes(x)).length;
  return n === p.names.length ? (p.odd ? 1 : 2) : n ? 1 : 0;
}
function fits(r: Rule, el: Node): 0 | 1 | 2 {
  const sure = meets(r.parts[0]!, el);
  let at = el;
  for (let i = 1; sure === 2 && i < r.parts.length; i++) {
    const p = r.parts[i]!, beside = (most: number): Node[] => { const out: Node[] = []; for (let x = before(at); x && out.length < most; x = before(x)) out.push(x); return out; };
    at = (p.to === '+' ? beside(1) : p.to === '~' ? beside(20) : above(at, p.to === '>' ? 1 : 30)).find((x) => meets(p, x) === 2);
    if (!at) return 1;
  }
  return sure;
}

// ---------- what opens something ----------

/** What a script does with something that it brings into sight. */
const SHOWS = /toggle|show|open|block|visib|fade|slide|expand|class/i;
/** The ids and classes that a script, a button or a link in the text names. */
function openedIn(root: Node): Set<string> {
  const out = new Set<string>(), say = (text: string): void => { for (const [x] of text.slice(0, 200_000).matchAll(/[\w-]+/g)) out.add(x); };
  for (const el of every(root)) {
    const code: string = el.tagName === 'script' ? (el.childNodes ?? []).map((x: Node) => x.value ?? '').join('') : '';
    if (SHOWS.test(code)) say(code);
    for (const { name, value } of el.attrs as { name: string; value: string }[]) if (/^(?:on|for$|popovertarget$|commandfor$|aria-(?:controls|describedby)$)/.test(name)) say(value); else if (/^#[\w-]+$/.test(value)) out.add(value.slice(1));
  }
  return out;
}
/** People click on it. A link that leads somewhere does something else. */
function isControl(el: Node): boolean {
  const { tagName: tag } = el, href = getAttr(el, 'href')?.trim(), kind = getAttr(el, 'type') ?? '';
  return /^(?:button|summary|label)$/.test(tag) || (tag === 'input' && /^(?:button|checkbox|radio|submit)$/i.test(kind)) || (tag === 'a' && !!wordsOf(el) && (href === undefined || /^(?:$|#!?$|javascript:)/i.test(href)))
    || getAttr(el, 'role') === 'button' || OPENS.test(getAttr(el, 'class') ?? '') || el.attrs.some(({ name }: { name: string }) => /^(?:onclick|aria-expanded|data-(?:bs-)?(?:toggle|target))$/.test(name));
}

// ---------- what somebody saw ----------

/** Links to other websites with hardly a word around them. */
function isSpam(el: Node, base: string): boolean {
  const host = (href: string): string | undefined => { const u = URL.parse(href, base); return u && /^https?:$/.test(u.protocol) ? u.host.replace(/^www\./, '') : undefined; }, own = host(base);
  const n = [el, ...every(el)].filter((a) => { const to = a.tagName === 'a' ? host(getAttr(a, 'href') ?? '') : undefined; return to !== undefined && to !== own; }).length;
  return n > 0 && wordsOf(el).length < 200 * n;
}

/** What people saw of a text on the old website, as far as its own styles and scripts say it. */
export class Sight {
  /** The rules by the names that they are for, else by the tag. */
  private readonly rules = new Map<string, Rule[]>();
  /** Those that show whatever gets one more class. */
  private readonly states: Rule[] = [];
  private opened?: Set<string>;
  constructor(private readonly root: Node, private readonly base: string, styles: Node[]) {
    for (const r of rulesIn(styles)) {
      const [{ names, tag }] = r.parts as [Part];
      for (const key of names.length ? names : [tag || '*']) { const some = this.rules.get(key); if (!some) this.rules.set(key, [r]); else if (some.length < EACH) some.push(r); }
      if (names.length === 1 && STATE.test(names[0]!) && this.states.length < EACH) this.states.push(r);
    }
  }

  /** How an element was out of sight; undefined: it belongs to the article. "copy": the text for narrow windows, which can stand there a second time. */
  of(el: Node): 'hidden text' | 'hidden text, probably spam' | 'copy' | undefined {
    const hidden = getAttr(el, 'hidden'), style = getAttr(el, 'style'), role = getAttr(el, 'role'), now: Rule[] = [], maybe: Rule[] = [];
    if (this.rules.size) for (const key of [...namesOf(el), el.tagName, '*']) for (const r of this.rules.get(key) ?? []) { const n = fits(r, el); if (n) (n === 2 && !r.wide ? now : maybe).push(r); }
    const first = hidden !== undefined && hidden.toLowerCase() !== 'until-found' ? [AWAY] : [], last = style ? [styleOf(style)] : [];
    if (!first.length && !last.length && !now.length) return undefined;
    const under = [...first, ...now.sort((a, b) => a.weight - b.weight || a.n - b.n).map((r) => r.style)], all = together([...under, ...last]);
    if (!hides(el, all) || el.held.opens || el.held.slides || /^(?:tabpanel|tooltip|dialog)$/.test(role ?? '') || (role === 'region' && getAttr(el, 'aria-labelledby'))) return undefined;
    // At some time it is to be seen: below the mouse, behind a tick, in a narrow window, with one more class.
    const spam = isSpam(el, this.base), shown = (r: Rule): boolean => !hides(el, together([...under, r.style, ...last]));
    const state = maybe.sort((a, b) => Number(a.wide) - Number(b.wide)).find(shown) ?? (spam ? undefined : this.states.find(shown));
    if (state) return state.wide ? 'copy' : undefined;
    if (this.isOpened(el)) return undefined;
    if (spam) return 'hidden text, probably spam';
    // Words that only have to appear come in with a movement or a script.
    all.delete('opacity');
    all.delete('visibility');
    return hides(el, all) ? 'hidden text' : undefined;
  }

  /** Something in the text opens it: what names it, or a button right beside it. The parts of a group stand one behind the other. */
  private isOpened(el: Node): boolean {
    this.opened ??= openedIn(this.root);
    if (namesOf(el).some((x) => this.opened!.has(x.slice(1)))) return true;
    const name = getAttr(el, 'class'), next = (x: Node, step: typeof before): Node | undefined => step(x) ?? (x.parentNode.tagName ? step(x.parentNode) : undefined);
    let one = el;
    for (let n = 0, x = before(el); name && x && n < 50 && getAttr(x, 'class') === name; n++, x = before(x)) one = x;
    return [next(one, before), next(el, after)].some((x) => x && wordsOf(x).length <= 200 && [x, ...every(x)].some(isControl));
  }
}

/** A text with what its scripts write into it while a browser reads the page: often the beginning of a box that nobody sees. */
export const written = (html: string): string => html.replace(/<script\b[^<>]*>\s*document\.write(?:ln)?\(\s*(?:'((?:[^'\\]|\\[\s\S])*)'|"((?:[^"\\]|\\[\s\S])*)")\s*\)[\s;]*<\/script>/gi,
  (_, one?: string, two?: string) => (one ?? two)!.replace(/\\([\s\S])/g, '$1'));
