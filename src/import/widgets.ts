// A block of a page builder that is one thing: a counter, a button, a box that turns over, a line whose words change. Its words stand in elements
// of their own, one of them often a heading, and a script counts its number up from 0. Taken apart they are loose lines and headings that
// belong to nothing, so they become one paragraph, or one list where it has several titles. Pure: it loads nothing.
import { getAttr } from '../core/html/ops.js';
import { plain, textWidth } from '../core/util.js';
import { allBold, lineText, marked, PANEL_LEVEL, textOf, tidy, type Block, type Line } from './blocks.js';
import { above, all, every, fill, find, HEADING, isText, nameOf, PANEL, readNow, wordsOf, type Node } from './tree.js';

const KIND = 'counters?|count-?up|odometer|progress(?:-?bar)?|single_bar|(?:pie|round|line)[-_]?chart|chart|stats(?:-block)?|flip-?box|hover-?box|ihover|cube-?box|animated-(?:text|headline)|typed(?:-text)?|typewriter|(?:info-?|icon-?|image-?|feature-?|content-?)box(?:es)?|icon-column|aio-icon|(?:circle|connected)-icons|(?:icon|info)[-_]list|callout|cta\\d?|call-to-action|promo|blurb|pricing(?:[-_](?:box|table|column))?|price-(?:table|list|box)|testimonials?|quote|team[-_]?member|buttons?|btn\\d?|lightbox|modal|popup|tooltip|hotspot|interactive_image|qr-?code|timeline|ribbon|star-rating|message_box|tabs';
/** The name begins with that of its builder: an article about buttons may have elements of its own that are called like that. */
const called = (kinds: string) => new RegExp(`(?:^|\\s)((?:mpc|vc|wpb|elementor|et_pb|fusion|fl|ult|uvc|uael|eael|kt|kb|wp-block-(?:kadence|uagb)|wp-block(?=-button(?![a-z]))|nectar|qodef?|edgtf|mkdf)[-_](?:[a-z\\d]+[-_]+)*?(?:${kinds}))(?=[-_\\s]|$)`, 'i');
const WIDGET = called(KIND), ORNAMENT = called('icon|divider|separator');
/** Around several of them, or a part of the page that opens or turns: what stands in it is looked at one by one. */
const AROUND = /carousel|slider|slides|vc_tta|elementor-(?:widget-)?(?:tabs|accordion|toggle)|et_pb_tabs|popup-trigger/i;
/** Its name in the old website, when the element is one. */
export const widgetIn = (name: string): string | undefined => (AROUND.test(name) ? undefined : WIDGET.exec(name)?.[1]);
/** A sign or a line that only looks nice. Where the words above it announce it, the report names it. */
export const ornamentIn = (name: string): string | undefined => ORNAMENT.exec(name)?.[1];

const BUTTON = /(?:^|[\s_-])(?:button|btn\d?)(?:[\s_-]|$)/i;
/** What stands in no button. A whole box can be called like the button in it: "link-type-button". */
const MORE = /^(?:h[1-6]|p|ul|ol|dl|table|blockquote|pre|figure|img|iframe|video|form)$/, LINE = /^(?:h[1-6]|p|li|dd|td|th|blockquote)$/;
const QUOTE = /quote|testimonial/i;
const TABS = /tabs/i;
/** Its words follow each other like a sentence: "We make" "beautiful things". */
const SENTENCE = /animated|typed|typewriter/i;
const VALUES = ['data-to', 'data-to-value', 'data-number-value', 'data-counter-value', 'data-value', 'data-pie-value', 'data-percentage-value', 'data-count', 'data-count-to', 'data-end', 'data-stop'];
const UNITS = ['data-unit', 'data-units', 'data-pie-units', 'data-suffix'];
/** Where a builder writes the number of a counter, and what it calls the words beside it. */
const PLACE = /value|number|percent(?!age-sign|-sign)/i, LABEL = /title|label|heading|header/i;
/** What stands in a price behind the point, in an element of its own. */
const CENTS = /fraction|decimal|cents/i;
const first = (el: Node, names: string[], ok: RegExp): string | undefined => names.map((a) => getAttr(el, a)?.trim()).find((v) => v && ok.test(v));
const digitsOf = (s: string): string => s.replace(/\D/g, '');
const textsIn = (n: Node): Node[] => (isText(n) ? [n] : (n.childNodes ?? []).flatMap(textsIn));

/** Makes its words what people saw. `leads`: this link leads somewhere; `again` notes what stands in the block now. What comes back: the words of the buttons that went. */
export function finish(n: Node, name: string, leads: (a: Node) => boolean, again: () => void): string[] {
  // Divi draws the number of a bar twice, for the part in colour and for the part without.
  for (const x of every(n)) if (/_amount\b.*\boverlay\b/.test(nameOf(x))) fill(x, '');
  const inside = [n, ...every(n)], text = readNow(n);
  for (const x of inside) {
    const value = first(x, VALUES, /^\d[\d.,]{0,20}$/);
    if (!value) continue;
    // The number stands there already, unless it is one of its label: "Haircuts since 2012".
    const own = readNow(x), label = all(x, (y) => HEADING.test(y.tagName) || LABEL.test(nameOf(y))).map(readNow).filter((y) => digitsOf(y) !== digitsOf(value));
    if (/[1-9]/.test(label.reduce((rest, y) => rest.replace(y, ''), own))) continue;
    // Many builders write the number a second time, to keep its room free.
    if (new RegExp(`(?<![\\d.,])${value.replace(/[.,]/g, '\\$&')}(?![\\d])`).test(text)) { if (/^0*$/.test(own)) fill(x, ''); continue; }
    const place = find(x, (y) => PLACE.test(nameOf(y)) && /^0*$/.test(readNow(y))), number = value + (first(x, UNITS, /./) ?? '');
    if (place) fill(place, number); else if (/^0*$/.test(own)) fill(x, number); else x.childNodes.unshift({ nodeName: '#text', value: `${number} `, parentNode: x });
  }
  wholePrices(inside);
  const gone = TABS.test(name) ? [] : idleButtons(inside, leads);
  again();
  // A number and its label beside each other, which only the style of the old website kept apart.
  for (const parent of inside) {
    let last = '';
    for (const x of [...(parent.childNodes ?? [])]) {
      const words = x.tagName ? wordsOf(x) : '';
      if (words && touch(last, words)) x.childNodes.unshift({ nodeName: '#text', value: ' ', parentNode: x });
      if (words || isText(x)) last = words;
    }
  }
  // Who said it stands behind what was said.
  if (QUOTE.test(name)) for (const x of inside) if (/signature|author|cite\b|person/i.test(nameOf(x)) && x !== n) { const beside = x.parentNode.childNodes; beside.push(...beside.splice(beside.indexOf(x), 1)); }
  if (TABS.test(name)) titled(n);
  return gone;
}
/** "Riders" and "42", "42" and "Riders", "Since 2012" and "18 000": without a space nobody can read them. A counter can have an element for each digit. */
const touch = (a: string, b: string): boolean => ((/[\p{L})]$/u.test(a) || (/\d$/.test(a) && /\p{L}/u.test(a))) && /^(?:\p{Sc}\s?)?\d/u.test(b)) || (/[\d%]$/.test(a) && /^(?:\p{L}{3}|\p{L}+\s+\p{L})/u.test(b));
/** "€89" and "50" are one number, and "a month" behind it stays in its line. */
function wholePrices(inside: Node[]): void {
  for (const x of inside) {
    const cents = CENTS.test(nameOf(x)) ? readNow(x) : '', price = /^\d{1,3}$/.test(cents) ? above(x).findLast((y) => inside.includes(y) && /price/i.test(nameOf(y))) : undefined;
    const said = price ? textsIn(price).filter((t) => t.value.trim()) : [], whole = said[said.findIndex((t) => above(t).includes(x)) - 1];
    if (!/\d\s*$/.test(whole?.value ?? '')) continue;
    whole.value = `${whole.value.trimEnd()}.${cents}`;
    fill(x, '');
    for (const y of above(x)) { if (above(whole).includes(y)) break; y.nodeName = y.tagName = 'span'; }
  }
}
/** Takes out the buttons that lead nowhere: they worked with a script, or stood in a sample. The box around one stays, whatever it is called. */
function idleButtons(inside: Node[], leads: (a: Node) => boolean): string[] {
  const works = new Set(inside.filter((a) => a.tagName === 'a' && leads(a)).flatMap((a) => [a, ...every(a), ...above(a)])), here = new Set(inside), named = new Set(inside.filter((x) => BUTTON.test(nameOf(x))));
  const isButton = (x: Node): boolean => named.has(x) || x.tagName === 'button' || (x.tagName === 'a' && getAttr(x, 'href') !== undefined && above(x).some((y) => named.has(y)));
  // One that opens a part of the page is the title of this part.
  const opens = (x: Node): boolean => [x, ...above(x, 3).filter((y) => here.has(y))].some((y) => PANEL.test(nameOf(y)));
  const all = new Set(inside.filter((x) => !works.has(x) && isButton(x) && !opens(x))), gone: string[] = [];
  // "Press Save to go on": a sentence about a button, or with a link that leads nowhere.
  const inSentence = (x: Node): boolean => { const line = above(x).find((y) => LINE.test(y.tagName)); return !!line && textsIn(line).some((t) => /[\p{L}\p{N}]/u.test(t.value) && !above(t).some((y) => all.has(y) && above(y).includes(line))); };
  for (const x of [...all].filter((y) => !inSentence(y))) {
    const label = readNow(x), within = every(x);
    if (!label || textWidth(label) > 60 || within.some((y) => MORE.test(y.tagName) || (all.has(y) && ![label, ''].includes(readNow(y))))) continue;
    gone.push(label);
    fill(x, '');
  }
  return gone;
}
/** Titles in a row above their parts: each goes to its own. */
function titled(n: Node): void {
  const row = find(n, (x) => x.tagName === 'ul'), titles = row ? all(row, (x) => x.tagName === 'li') : [];
  const parts = row && find(n, (x) => x !== row && !every(x).includes(row) && all(x, (y) => /tab|panel/i.test(nameOf(y))).length === titles.length);
  if (!parts || !titles.length) return;
  all(parts, (y) => /tab|panel/i.test(nameOf(y))).forEach((x, i) => { const head = { nodeName: 'h4', tagName: 'h4', attrs: [], parentNode: x, childNodes: [] }; fill(head, readNow(titles[i])); x.childNodes.unshift(head); });
  fill(row, '');
}

type Said = Extract<Block, { is: 'p' | 'h' }>;
const isLine = (b: Block | undefined): b is Said => b?.is === 'p' || b?.is === 'h';
const SAYS = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;
const linked = (b: Block): boolean => b.is === 'p' && b.line.every((r) => r === 'br' || r.marks.link || !SAYS.test(r.text));
const joined = (lines: Line[], between: Line): Line => lines.flatMap((x, i): Line => [...(i ? between : []), ...x]);
const space: Line = [{ text: ' ', marks: {} }];
/** Lines that follow each other become one. What stands between them, a list, a picture or a button, stays there. */
function inOrder(blocks: Block[], between: Line, own = (b: Block | undefined): b is Said => isLine(b) && !linked(b)): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    const last = out.at(-1);
    if (own(b) && own(last)) last.line = joined([last.line, b.line], between); else out.push(isLine(b) ? { is: 'p', line: b.line } : b);
  }
  return out;
}

const NUMBER = /^[^\p{L}\d]{0,3}\d[\d.,\s]*[^\s\d]{0,3}$/u;
const isNumber = (b: Block | undefined): boolean => isLine(b) && NUMBER.test(textOf(b));
/** A number goes to what it counts: "68791 Downloaded". That stands before it, as in "Speed" "80%", unless the block begins with a number or with a title for all of them. */
function counted(blocks: Block[]): Block[] {
  const all = [...blocks], lines = all.filter((b): b is Said => isLine(b) && !linked(b)), [head] = lines, done = new Set<Block>();
  const follows = isNumber(head) || (!isNumber(lines.at(-1)) && ((head?.is === 'h' && lines.every((b) => b === head || b.is === 'p' || b.level > head.level)) || all.some((b, i) => isNumber(b) && all[i - 1]?.is === 'p' && all[i + 1]?.is === 'h')));
  for (let i = 0; i < all.length; i++) {
    const n = all[i]!;
    if (!isLine(n) || !isNumber(n)) continue;
    let at = follows ? i + 1 : i - 1;
    // In a timeline a picture can stand between the year and its title.
    while (follows && all[at]?.is === 'pic') at++;
    const to = all[at], below = all[Math.max(i, at) + 1];
    if (!isLine(to) || linked(to) || isNumber(to) || done.has(to)) continue;
    const line = joined(follows ? [n.line, to.line] : [to.line, n.line], space), now: Block = to.is === 'h' && below && below.is !== 'h' && !isNumber(below) ? { ...to, line } : { is: 'p', line };
    all[at] = now;
    all.splice(i, 1);
    done.add(now);
    if (!follows) i--;
  }
  return all;
}

/** What stands in it as one thing. `sample`: something of it is worth a look by a person. */
export function asOne(blocks: Block[], name: string): { blocks: Block[]; sample: boolean } {
  const said = blocks.filter((b) => !isLine(b) || SAYS.test(textOf(b))), pics = said.filter((b) => b.is === 'pic');
  // Pictures, a list, a button with its link: nothing of them came apart.
  if (said.filter(isLine).every(linked)) return { blocks: said, sample: !said.length };
  if (QUOTE.test(name)) {
    // With the pictures of several people each stands above what this one said.
    if (pics.length > 1 && said[0]!.is !== 'pic') return { blocks: said, sample: false };
    const out: Block[] = [];
    for (const b of pics.length > 1 ? said : [...pics, ...said.filter((x) => x.is !== 'pic')]) {
      const last = out.at(-1), x: Block = b.is === 'h' ? { is: 'p', line: marked(b.line, { strong: true }) } : b;
      if (b.is === 'pic') out.push(b); else if (last?.is === 'quote') last.blocks.push(x); else out.push({ is: 'quote', blocks: [x] });
    }
    return { blocks: out, sample: true };
  }
  if (SENTENCE.test(name)) return { blocks: inOrder(said, space, isLine), sample: true };
  const all = counted(said);
  // A title with what stands below it. Some builders write it in bold, with a line break behind it.
  const items: { title?: Line; level?: number; under: Block[] }[] = [];
  for (const b of all) {
    const end = b.is === 'p' ? b.line.indexOf('br') : -1;
    const above = items.at(-1);
    // A smaller title right below another is its second line.
    if (b.is === 'h' && above?.title && !above.under.length && b.level > above.level!) above.under.push({ is: 'p', line: b.line });
    else if (b.is === 'h') items.push({ title: b.line, level: b.level, under: [] });
    else if (b.is === 'p' && end > 0 && allBold(b.line.slice(0, end)) && !allBold(b.line)) items.push({ title: tidy(b.line.slice(0, end)), under: [{ is: 'p', line: b.line.slice(end + 1) }] });
    else { if (!items.length) items.push({ under: [] }); items.at(-1)!.under.push(b); }
  }
  const titles = items.filter((x) => x.title), names = new Set(titles.map((x) => plain(lineText(x.title!)))), shown = all.flatMap((b, i) => (isLine(b) || b.is === 'list' ? [] : [i])), long = all.filter(isLine).map((b) => textWidth(textOf(b)));
  // A part of the page that somebody put into a box: several titles with more than one thing below them, pictures with text between them, or a long text. A sample has the same title each time.
  const isPart = (names.size > 1 && titles.some((x) => x.under.filter((b) => !linked(b)).length > 1)) || (names.size === titles.length && shown.length > 1 && all.slice(shown[0], shown.at(-1)).some((b) => isLine(b) && !linked(b)))
    || long.some((n) => n > 200) || long.reduce((sum, n) => sum + n, 0) > 400;
  if (TABS.test(name) && (isPart || all.map(textOf).join(' ').length > 200)) return { blocks: items.flatMap((x): Block[] => [...(x.title ? [{ is: 'h' as const, level: PANEL_LEVEL, line: x.title }] : []), ...x.under]), sample: false };
  if (isPart) return { blocks: all, sample: false };
  const one = ({ title, under }: (typeof items)[number]): Block[] => {
    const named = title && marked(title, { strong: true }), [text, ...more] = under;
    if (!named) return inOrder(under, ['br']);
    if (text?.is !== 'p' || linked(text) || more.some((b) => b.is === 'p' && !linked(b))) return inOrder([{ is: 'p', line: named }, ...under], ['br']);
    return [{ is: 'p', line: [...named, { text: /[\p{L}\p{N})]$/u.test(lineText(named)) ? ': ' : ' ', marks: {} }, ...text.line] }, ...more];
  };
  return { blocks: titles.length > 1 ? [...items.filter((x) => !x.title).flatMap(one), { is: 'list', items: titles.map(one) }] : items.flatMap(one), sample: true };
}
