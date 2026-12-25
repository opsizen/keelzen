// What people meant who had no button for it. An old editor has none for a caption, a list or a heading, so somebody centred a line below the
// picture, typed a dash before each line or took larger letters. Each rule reads the blocks of the whole article and leaves alone what is not
// certain: a wrong change is worse than none. Pure: it loads nothing.
import { videoOf } from '../core/player.js';
import { plain, textWidth } from '../core/util.js';
import { plainDigits, stepOf } from '../core/words.js';
import { DENIES, EMPTY, GREETS, JOINS, OF_FILM, OF_PICTURE, topic } from './phrases.js';
import { allBold, cut, isShort, lastLine, lineText, linesOf, marked, PANEL_LEVEL, picturesOf, short, textOf, within, type Block, type Line, type Picture, type Run } from './blocks.js';

type Paragraph = Extract<Block, { is: 'p' }>;
type Heading = Extract<Block, { is: 'h' }>;
const isP = (b: Block | undefined): b is Paragraph => b?.is === 'p';
const isH = (b: Block | undefined): b is Heading => b?.is === 'h';
const isPic = (b: Block | undefined): b is Picture => b?.is === 'pic';

/** The blocks of an article as somebody would have made them with the buttons of today. `title`: of the article. */
export function asMeant(blocks: Block[], title: string): Block[] {
  const lines = typedLists(captions(blocks.map(asText), title));
  largeLines(lines);
  titleAbove(lines, title);
  const all = steps(lines, title);
  countedLines(all);
  aboveFilms(all, title);
  const whole = announcing(all);
  titleAgain(whole, title);
  levels(whole);
  return whole;
}

// ---------- how a line looks ----------

/** Letters whose size nobody has set, in pixels. */
const NORMAL = 16;
const wordsIn = (line: Line): Run[] => line.filter((r): r is Run => r !== 'br' && !!r.text.trim());
/** What all words of a line share. `size`: undefined when they have several. */
function lookOf(line: Line): { size?: number; bold: boolean; centre: boolean; linked: boolean } {
  const runs = wordsIn(line), sizes = new Set(runs.map((r) => r.marks.size ?? NORMAL));
  return { ...(sizes.size === 1 ? { size: [...sizes][0] } : {}), bold: runs.every((r) => r.marks.strong), centre: runs.every((r) => r.marks.centre), linked: runs.every((r) => r.marks.link) };
}
/** The size of most letters of the text. */
function usualSize(blocks: Block[]): number {
  const count = new Map<number, number>();
  for (const b of blocks) if (!isH(b) && !isPic(b)) for (const r of linesOf(b).flatMap(wordsIn)) { const size = r.marks.size ?? NORMAL; count.set(size, (count.get(size) ?? 0) + r.text.length); }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? NORMAL;
}
/** Then bold letters say nothing. */
const mostlyBold = (blocks: Block[]): boolean => { const texts = blocks.filter(isP); return texts.filter((b) => lookOf(b.line).bold).length * 2 > texts.length; };
const isLarge = (line: Line, usual: number): boolean => { const { size, bold } = lookOf(line); return !!size && size >= usual * (bold ? 1.12 : 1.4); };
/** Without what the whole line has: a heading is bold by itself, and a caption looks like one. */
function bare(line: Line): Line {
  const runs = wordsIn(line);
  return marked(line, { ...(runs.every((r) => r.marks.strong) ? { strong: false } : {}), ...(runs.every((r) => r.marks.em) ? { em: false } : {}) });
}

// ---------- captions ----------

const isFilm = (b: Block | undefined): boolean => b?.is === 'video' || b?.is === 'film';
/** Who made a picture stays below each of them. */
const CREDIT = /[:：©]|\(c\)|\b(?:photos?|fotos?|bild(?:er)?|images?|source|quelle|fuente|kilde|crédits?)\b|写真|撮影|出典|图源|来源|फोटो|स्रोत/iu;

/**
 * A short line in the middle, right behind a picture, is its caption. Not where the ordinary text stands in the middle too, as in a poem or an
 * invitation, and not in bold where other bold lines of the article stand there without a picture, or text of its own stands below it: these are headings.
 */
function captions(blocks: Block[], title: string): Block[] {
  const centred = (b: Block | undefined) => isP(b) && lookOf(b.line).centre, usual = usualSize(blocks), own = blocks.filter((b, i) => isP(b) && !isPic(blocks[i - 1]));
  const parts = blocks.some((b, i) => { const x = blocks[i - 1]; return isP(b) && centred(b) && lookOf(b.line).bold && !isPic(x) && !isFilm(x) && x?.is !== 'gallery' && sayTitle(lineText(b.line), title) > 1; });
  // What stands above a film is the title of the film.
  const film = (b: Block | undefined) => isFilm(b) || (isPic(b) && !!videoOf(b.link?.href ?? ''));
  const ownText = (b: Block | undefined) => (isP(b) ? !stepOf(lineText(b.line)) : !!b && !isH(b) && !isPic(b) && b.is !== 'gallery' && b.is !== 'hr');
  // A line above each picture and none below the last: these are titles. A row of pictures can be long, so it is looked through once.
  let end = -1, titles = false;
  const titled = (at: number): boolean => {
    if (at <= end) return titles;
    let from = at;
    for (end = at; centred(blocks[end + 1]) && isPic(blocks[end + 2]);) end += 2;
    while (centred(blocks[from - 1]) && isPic(blocks[from - 2])) from -= 2;
    return (titles = centred(blocks[from - 1]) && !centred(blocks[end + 1]));
  };
  const out = own.filter(centred).length > own.length / 4 ? blocks : blocks.filter((b, i) => {
    const pic = blocks[i - 1], next = blocks[i + 1];
    if (!isP(b) || !centred(b) || !isPic(pic) || pic.caption.length || centred(next) || film(next) || titled(i - 1)) return true;
    const text = lineText(b.line), { bold, linked } = lookOf(b.line);
    // Two lines are a verse.
    if (b.line.includes('br') || textWidth(text) > 90 || /[:：]$|^[^\p{L}\p{N}]+$/u.test(text) || isLarge(b.line, usual) || linked || (bold && (parts || (ownText(next) && !OF_PICTURE.test(text))))) return true;
    pic.caption = bare(b.line);
    return false;
  });
  // A caption that says the title, the heading right above it or the same as all others says nothing about its picture.
  const all = out.flatMap(picturesOf).filter((x) => x.caption.length).map((x) => ({ x, text: lineText(x.caption) })), often = new Map<string, number>(), again = new Set<Picture>();
  for (const { text } of all) often.set(plain(text), (often.get(plain(text)) ?? 0) + 1);
  const said = (s: string) => compared(s.slice(stepOf(s)?.label.length ?? numberOf(s)?.label ?? 0)).join(' ');
  let head = '';
  for (const b of out) if (!isPic(b)) head = isH(b) ? said(textOf(b)) : ''; else if (head && b.caption.length && said(textOf(b)) === head) again.add(b);
  for (const { x, text } of all) {
    const n = often.get(plain(text))!, ofTitle = sayTitle(text, title) === 0, same = again.has(x) || (n > 2 && (all.length - n) * 10 <= all.length && !CREDIT.test(text));
    // It still names the picture for somebody who cannot see it.
    if (same && !ofTitle) x.pic.alt ||= text;
    if (same || ofTitle) x.caption = [];
  }
  return out;
}

// ---------- lists ----------

/** A sign that somebody typed before a line. A dash or a plus belongs to the number behind it: "-5 °C", "+1 555 0100". */
const SIGN = /^(?:([•✓✔✅☑►▶➤▪■●◆◦▸‣·・･→]\ufe0f?)|(\*(?!\*)|\+(?!\d)|>(?=\s*[\p{Lu}\p{Lo}\p{N}]))|([-–−‐])(?=\s|\p{L}))\s*(?=[\p{L}\p{N}\p{S}"“„«‘'([¿¡「『【…])/u;
/** "1. ", "1 – ", "#1 ", "1.- ", "1、" or "① ", in the digits of several scripts. */
const NUMBER = /^(?:#\s?(\d{1,2})(?=[\s.):/])[.):/]?(?:\s[–—-](?=\s))?|([\d０-９०-९]{1,2})(?:\s?[.):/．、）：](?:[–—-]+(?=[\s\p{L}]))?|\s[–—-](?=\s))|([①-⑳]))\s*(?=[^\d０-９०-९\s])/u;
/** "3. 2 eggs", and not the date "3. 2. 2014". */
const COUNTS = /^([\d０-９०-९]{1,2})[.)．、）]\s+(?=[\d०-९０-９])(?!\d{1,2}[./]\s?(?:\d{1,2}[./]\s?)?\d{4}(?!\d)|\d{1,2}\.(?:\s|$))/u;
/** The number at the beginning of a line, and how long what stands there for it is. */
function numberOf(text: string): { n: number; label: number } | undefined {
  const [label = '', a, b, sign] = NUMBER.exec(text) ?? COUNTS.exec(text) ?? [];
  return label ? { n: sign ? sign.charCodeAt(0) - 0x245f : Number(plainDigits(a ?? b!)), label: label.length } : undefined;
}
/** "1. May", "2. May": where a date is written like this, it begins no list. */
const MONTH = /^(?:jan(?:uar)?|feb(?:ruar)?|märz|mars|apr(?:il)?|mai|juni|juli|aug(?:ust)?|sept?(?:ember)?|okt(?:ober)?|nov(?:ember)?|de[sz](?:ember)?)\b/iu;
/** A line as it was typed. `of`: the paragraph that it stands in; `sign`: '-' for all dashes, '1' for a number, then with its `n`. */
interface Typed { of: number; line: Line; text: string; sign?: string; n?: number; words: number }

function typedLine(line: Line, of: number): Typed {
  const text = lineText(line), first = line[0], found = SIGN.exec(text), number = numberOf(text);
  // ">" before a line is what somebody else wrote, as in an e-mail, unless it was made bold for its look.
  const sign = found?.[2] === '>' && !(first && first !== 'br' && first.marks.strong) ? null : found;
  return { of, line, text, words: sign?.[0].length ?? number?.label ?? 0, ...(sign ? { sign: sign[3] ? '-' : sign[1]?.[0] ?? sign[2]! } : number ? { sign: '1', n: number.n } : {}) };
}
/** Behind dashes stands a list, or what people say: then most of the lines end like a sentence, also below a colon or with a name before each, and one asks what the next answers. */
function isListed(lines: string[], before: string): boolean {
  const ends = (re: RegExp) => lines.filter((x) => re.test(x)).length, asks = ends(/[?？؟]["”»」』)]?$/u), calls = ends(/[!！]["”»」』)]?$/u), stops = ends(/[.。…।]["”»」』)]?$/u);
  // "– as always too late –" goes on with the sentence before it.
  if (ends(/[-–—]$/)) return false;
  if (asks === lines.length) return /[:：]$/.test(before) || lines.reduce((n, x) => n + textWidth(x), 0) >= 40 * lines.length;
  return asks || calls ? (asks + calls + stops) * 5 <= lines.length : stops * 2 < lines.length;
}
/** An amount of money. */
const MONEY = /(?:\p{Sc}|(?<!\p{L})(?:EUR|USD|GBP|CHF|NOK|SEK|DKK|JPY|CNY|INR|VND|kr|Rs)\.?)\s?\d|\d(?:\s?(?:\p{Sc}|[円元]|(?:EUR|USD|GBP|CHF|NOK|SEK|DKK|JPY|CNY|INR|VND|kr|Rs|euros?|dollars?|pounds?|francs?|kroner|đ|đồng|रुपये|रुपए)(?!\p{L}))|,[-–])/iu;
/** What stands before a line that is not so, beside others with a tick: a cross, or another picture. */
const TICK = /^[✓✔✅☑]/, CROSS = /^(?:[✗✘✕✖×❌❎☒⛔]|\p{Extended_Pictographic})/u;
/** "+ light" beside "- expensive", "+ Colour 30 €", "✅ pan" beside "❌ knife": here the signs say something. A line with a colon at its end only stands above others. */
function signsSpeak(row: Typed[], beside: (Typed | undefined)[]): boolean {
  const { sign = '' } = row[0]!, next = beside.filter((x): x is Typed => !!x && !/[:：]$/.test(x.text));
  if (TICK.test(sign)) return next.some((x) => CROSS.test(x.text) && !TICK.test(x.text));
  return /[+-]/.test(sign) && (row.some((x) => MONEY.test(x.text)) || next.some((x) => x.sign === (sign === '+' ? '-' : '+')));
}

/** Lines in a row that begin with the same sign, or with one number after the other, are a list, and the sign goes. */
function typedLists(blocks: Block[]): Block[] {
  const out: Block[] = [], numbers = new Set<number>();
  for (let at = 0; at < blocks.length;) {
    const b = blocks[at]!;
    // An item begins with a line of text, as the editor needs it.
    if (b.is === 'list') b.items = b.items.map((x) => { const now = typedLists(x); return isP(now[0]) ? now : x; });
    if (b.is === 'quote') b.blocks = typedLists(b.blocks);
    if (b.is === 'table') for (const c of b.rows.flat()) c.blocks = typedLists(c.blocks);
    if (!isP(b)) { const inside = within(b); for (const line of inside.length ? inside.filter(isP).map((x) => x.line) : linesOf(b)) numbers.add(typedLine(line, at).n ?? 0); if (b.is === 'list' && b.start !== undefined) b.items.forEach((_, i) => numbers.add(b.start! + i)); out.push(b); at++; continue; }
    // All paragraphs up to the next block of another kind, line by line.
    const lines: Typed[] = [], from = at;
    for (; isP(blocks[at]); at++) {
      let line: Line = [];
      for (const r of [...(blocks[at] as Paragraph).line, 'br' as const]) if (r !== 'br') line.push(r); else { if (line.length) lines.push(typedLine(line, at)); line = []; }
    }
    const before = lineText(lastLine(blocks[from - 1])), count = new Map<number, number>();
    for (const x of lines) count.set(x.of, (count.get(x.of) ?? 0) + 1);
    const keep = (some: Typed[]) => {
      for (let i = 0, end = 0; i < some.length; i = end) {
        const { of } = some[i]!;
        while (some[end]?.of === of) end++;
        out.push(end - i === count.get(of) ? blocks[of]! : { is: 'p', line: some.slice(i, end).flatMap((x, n): Line => [...(n ? ['br' as const] : []), ...x.line]) });
      }
    };
    let rest: Typed[] = [];
    for (let i = 0; i < lines.length;) {
      const first = lines[i]!;
      let to = i + 1;
      while (first.sign && lines[to]?.sign === first.sign && (first.n === undefined || lines[to]!.n === first.n + to - i)) to++;
      const row = lines.slice(i, to), said = row.map((x) => x.text.slice(x.words).trim());
      // The last line with a colon behind it stands above what follows: these are small headings.
      const isList = row.length > 1 && !/[:：]$/.test(said.at(-1)!) && (first.n !== undefined ? (first.n === 1 || numbers.has(first.n - 1)) && !said.every((x) => MONTH.test(x)) : !signsSpeak(row, [lines[i - 1], lines[to]]) && (first.sign !== '-' || isListed(said, lines[i - 1]?.text ?? before)));
      if (isList) { keep(rest); rest = []; out.push({ is: 'list', ...(first.n === undefined ? {} : { start: first.n }), items: row.map((x) => [{ is: 'p', line: cut(x.line, x.words)[1] }]) }); } else rest.push(...row);
      for (const x of row) numbers.add(x.n ?? 0);
      i = to;
    }
    keep(rest);
  }
  return out;
}

// ---------- contents ----------

/** The words above contents go with them when nothing else stands below them. */
export const headsContents = (b: Block | undefined): boolean => isH(b) || (isP(b) && isShort(b.line, 40) && (allBold(b.line) || /[:：]$/.test(lineText(b.line))));
/** Nothing but a link to a part of the same text, also behind a number or a sign. */
function leads(line: Line): boolean {
  const said = wordsIn(cut(line, typedLine(line, 0).words)[1]).filter((r) => /[\p{L}\p{N}]/u.test(r.text));
  return said.length > 0 && said.every((r) => r.marks.towards ?? r.marks.link?.place);
}
/** Contents that somebody typed go like a list of them: more than two such lines in a row, in one paragraph or in several, and a short line above them in the same one. `above`: gets the block above. */
export function typedContents(blocks: Block[], above: Set<Block>, gone: () => void): Block[] {
  const out: Block[] = [];
  for (let at = 0; at < blocks.length;) {
    let end = at, n = 0, titled = false;
    for (let b = blocks[end]; isP(b); b = blocks[++end]) {
      const lines = b.line.reduce<Line[]>((all, r) => { if (r === 'br') all.push([]); else all.at(-1)!.push(r); return all; }, [[]]).filter((x) => x.length), title = end === at && lines.length > 1 && !leads(lines[0]!) && headsContents({ is: 'p', line: lines[0]! });
      if (!lines.length || !lines.slice(title ? 1 : 0).every(leads)) break;
      n += lines.length - (title ? 1 : 0);
      titled ||= title;
    }
    if (n > 2) {
      const last = out.at(-1);
      if (!titled && last && headsContents(last)) above.add(last);
      gone();
      at = end;
    } else for (const to = Math.max(end, at + 1); at < to; at++) out.push(blocks[at]!);
  }
  return out;
}

// ---------- what did not come over ----------

/** A short line with a colon says what stands below it: "Like this:". Of a long one it reads only the end. */
export function announces(line: Line): boolean {
  const end = line.at(-1);
  return !!end && end !== 'br' && /[:：]/.test(end.text.slice(-1)) && line.length < 20 && line.every((r) => r !== 'br' && r.text.length <= SHORT) && textWidth(lineText(line)) <= SHORT;
}
/** Where that did not come over, and the next part or the end follows, the line goes too. The report has its words then. */
const announcing = (blocks: Block[]): Block[] => blocks.filter((b, i) => {
  const lost = isP(b) ? wordsIn(b.line)[0]?.marks.announced : undefined, next = blocks[i + 1], above = blocks[i - 1];
  if (!lost || (next && !isH(next))) return true;
  lost.what += `, below "${textOf(b)}"`;
  if (above) lost.after = short(textOf(above), 60); else delete lost.after;
  return false;
});

// ---------- headings ----------

/** Without the titles of an accordion or of tabs. */
const realOnes = (blocks: Block[]): Heading[] => blocks.filter(isH).filter((b) => b.level !== PANEL_LEVEL);
/** The level of a heading that has none above it. */
const top = (heads: Heading[]): number => (heads.length ? heads.reduce((n, b) => Math.min(n, b.level), 9) : 2);
/** A line as a heading, one level below the one before it. */
const newHeading = (line: Line, before: Heading | undefined, heads: Heading[]): Heading => ({ is: 'h', level: before ? before.level + 1 : top(heads), line });

/** A greeting, or an offer with its price: somebody made it large, bold or put it above a film to be seen, and it is no heading. */
const calls = (text: string): boolean => GREETS.test(text.normalize('NFC')) || (MONEY.test(text) && !numberOf(text) && !stepOf(text));

/** A text of several lines that somebody has made a heading for its look. */
const asText = (b: Block): Block => (isH(b) && b.level !== PANEL_LEVEL && textWidth(textOf(b)) > 1.6 * LONG ? { is: 'p', line: b.line } : b);

/** Large letters in one short line of its own, with text below it: a heading. It stands beside the real ones that look like it, else one level below the last. */
function largeLines(blocks: Block[]): void {
  const usual = usualSize(blocks), real = realOnes(blocks), like = new Map(real.map((x) => [lookOf(x.line).size, x.level] as const).reverse()), found = new Map<number, Heading>();
  let last: Heading | undefined;
  blocks.forEach((b, i) => {
    if (isH(b) && b.level !== PANEL_LEVEL) last = b;
    const next = blocks[i + 1];
    // Above a link alone, like a button, it is a price or an invitation.
    if (!isP(b) || !next || (isP(next) && lookOf(next.line).linked) || b.line.includes('br') || wordsIn(b.line).some((r) => r.marks.link) || !isLarge(b.line, usual)) return;
    const text = lineText(b.line), { size } = lookOf(b.line), many = (re: RegExp) => text.match(re)?.length ?? 0;
    if (textWidth(text) > 100 || !/^["“„«‘'(¿¡「『【]?[\p{L}\p{N}]/u.test(text) || /[.!…,;。！，、；।]["”»」』)]?$/u.test(text)) return;
    // Nor is it one when it is a telephone number, what somebody said, or what one has to type.
    if (calls(text) || many(/\p{N}/gu) > many(/\p{L}/gu) || /^["“”„«»‘'「『].*["“”»«’'」』]$/u.test(text) || wordsIn(b.line).every((r) => r.marks.code)) return;
    const line = bare(b.line), level = like.get(size), head = level === undefined ? newHeading(line, last, real) : { is: 'h' as const, level, line };
    // With the next part right below it, it says nothing about this one.
    if (!isH(next) || next.level === PANEL_LEVEL || next.level > head.level) found.set(i, head);
  });
  // Two in a row are the lines of an address or an advertisement.
  for (const [i, h] of found) if (!found.has(i - 1) && !found.has(i + 1)) blocks[i] = h;
}

/** A sentence ends here, and not only a shortened word. */
const SENTENCE = /(?<=[\p{L}\p{N}"”»')\]]{2})(?<!\b(?:etc|bzw|ca|vgl|nr|evtl|ggf|inkl|dr|mr|mrs|st|vs|approx|fig|no|sr|sra|ud|uds|ex|env))[.!?…]+["”»')\]]*(?=\s+["“„«(¿¡]?[\p{Lu}\p{N}])|[。！？।]["”」』）)]*(?=.)/giu;
/** Behind it another part of the sentence can begin; what is in brackets, when it is the end of the text. */
const CLAUSE = /[,;:](?=\s)|[，、；：]|\s(?:→|[-–—=]>|[–—-](?=\s\p{Ll}))(?=\s)|\s(?=\([^()]*\)[^\p{L}\p{N}]*$)/gu;
/** "and" and "or" in the languages of Keelzen. */
let joining: RegExp | undefined;
const andOr = (): RegExp => joining ??= new RegExp(`\\s(?:${['en', 'nb', 'de', 'fr', 'es', 'hi', 'vi'].flatMap((l) => (['conjunction', 'disjunction'] as const).map((type) => new Intl.ListFormat(l, { type }).format(['a', 'b']).slice(1, -1).trim())).join('|')})\\s`, 'iu');
/** As much room as a heading takes on a phone in four lines, and as in two. */
const LONG = 100, SHORT = 60;

/** A step as a heading, and the rest of what is said about it: a short line as a whole, else up to the end of its first sentence or clause. */
function split(line: Line, label: string): [Line, Line] {
  const end = line.indexOf('br'), text = lineText(end < 0 ? line : line.slice(0, end)), from = label.length;
  // Nothing far behind the beginning can end a heading.
  const near = text.length > 4 * LONG ? `${text.slice(0, 4 * LONG)}x` : text;
  // What is in brackets or between quotation marks stays together.
  const whole = (s: string) => (s.match(/[([（「『【“«]/g)?.length ?? 0) <= (s.match(/[)\]）」』】”»]/g)?.length ?? 0);
  const ends = (re: RegExp, least: number, ok = (_rest: string, _sign: string) => true): number | undefined => {
    for (const m of near.matchAll(re)) {
      const at = m.index + m[0].length, head = near.slice(0, at);
      if (textWidth(head) > LONG + 2) return undefined;
      if (at > from && textWidth(head.slice(from)) >= least && whole(head) && ok(near.slice(at), m[0])) return at;
    }
    return undefined;
  };
  // "Enter your name, address and city, then …": a comma with little behind it is one between the parts of a list. "Tools → options": a path.
  const more = (rest: string, sign: string) => rest.startsWith('(') || (textWidth(rest.split(andOr())[0]!.split(/[,;:.(，、；：。（]/)[0]!.trim()) >= 15 && !(/[→>]/.test(sign) && /^\s*\p{Ll}/u.test(rest)));
  const sentence = ends(SENTENCE, 4) ?? (textWidth(text) <= LONG ? text.length : undefined);
  // A long sentence ends the heading where its first part says enough for one, also without a sign before "and then".
  const places = [sentence], enough = 40 - textWidth(label);
  if (sentence === undefined || textWidth(text.slice(0, sentence)) > SHORT) places.push(ends(CLAUSE, sentence === undefined ? 15 : enough, more), ends(JOINS, enough, more));
  const nearest = Math.min(...places.map((x) => x ?? Infinity)), at = nearest === Infinity ? from : nearest;
  const [head, rest] = cut(line, at), [first] = rest;
  // Its first word stays as it is written where it is one like "iPhone" or an address.
  if (at < text.length && first && first !== 'br' && /^\p{Ll}[\p{Ll}\p{M}]*(?![\p{L}\p{N}./@_-])/u.test(first.text)) first.text = first.text[0]!.toUpperCase() + first.text.slice(1);
  return [asHeading(head), rest];
}
/** Without the sign at its end, and bold only by being a heading. */
function asHeading(line: Line): Line {
  const last = line.at(-1);
  if (last && last !== 'br') last.text = last.text.replace(/(?<![\s.:：,，、;；。।–—→-]|[–—=-]>)(?:[\s.:：,，、;；。।–—→-]|[–—=-]>)+$/u, '');
  return marked(bare(line), { strong: false });
}

/** A guide without headings: its steps are the parts of it. Two of them are enough where another heading makes three. */
function steps(blocks: Block[], title: string): Block[] {
  const heads = realOnes(blocks), found = blocks.flatMap((b, i) => { const step = isP(b) && stepOf(lineText(b.line)); return step ? [{ i, b: b as Paragraph, ...step }] : []; });
  const least = heads.length ? 2 : 3;
  if (found.length < least || heads.filter((b) => sayTitle(textOf(b), title) > 2).length > 2 || found.some((x, k) => k && x.n < found[k - 1]!.n && x.n !== 1)) return blocks;
  const parts = new Map(found.map((x) => [x.i, split(x.b.line, x.label)])), rows: (typeof found)[] = [];
  for (const x of found) if (x.n === 1 || !rows.length) rows.push([x]); else rows.at(-1)!.push(x);
  // Steps with nothing between them are a summary, also where the guide itself counts them once more.
  for (const row of rows) if (row.filter((x) => !parts.get(x.i)![1].length && (!blocks[x.i + 1] || parts.has(x.i + 1))).length * 2 > row.length) for (const x of row) parts.delete(x.i);
  if (parts.size < least) return blocks;
  const like = heads.find((b) => stepOf(textOf(b))), last = realOnes(blocks.slice(0, [...parts.keys()][0])).at(-1);
  return blocks.flatMap((b, i): Block[] => { const [line, rest] = parts.get(i) ?? []; return line ? [like ? { is: 'h', level: like.level, line } : newHeading(line, last, heads), ...(rest!.length ? [{ is: 'p' as const, line: rest! }] : [])] : [b]; });
}

/** The steps of an article that have the number of the one before them: "Step 4" and once more "Step 4". Not "Step 4.1" and "Step 4.2". */
export function countedTwice(blocks: Block[]): string[] {
  const all = realOnes(blocks).flatMap((b) => { const text = textOf(b), step = stepOf(text); return step && !/^\d/.test(text.slice(step.label.length)) ? [{ ...step, level: b.level }] : []; });
  return all.flatMap(({ n, level, label }, i) => (all[i - 1]?.n === n && all[i - 1]!.level === level ? [label.replace(/(?<=[\p{L}\p{M}\p{N}])[^\p{L}\p{M}\p{N}]+$/u, '')] : []));
}

/** Bold lines with a number, one after the other and each with something below it, are headings, also where real ones have the numbers before or behind them. */
function countedLines(blocks: Block[]): void {
  if (mostlyBold(blocks)) return;
  // `first` and `last`: the first and the last real heading with a number; `above`: the heading before a line.
  const heads = realOnes(blocks), rows: { i: number; n: number; above?: Heading }[][] = [], first = new Map<number, { i: number; level: number }>(), last = new Map<number, { i: number; level: number }>();
  let above: Heading | undefined;
  blocks.forEach((b, i) => {
    const text = isP(b) || isH(b) ? lineText(b.line) : '', { n, label } = numberOf(text) ?? { n: 0, label: 0 };
    if (isH(b) && b.level !== PANEL_LEVEL) { above = b; if (n) { if (!first.has(n)) first.set(n, { i, level: b.level }); last.set(n, { i, level: b.level }); } }
    if (!isP(b) || !n || b.line.includes('br') || wordsIn(b.line).some((r) => r.marks.link) || textWidth(text) > LONG || /[,;，；、]$/u.test(text) || !lookOf(cut(b.line, label)[1]).bold) return;
    const row = rows.at(-1);
    const x = { i, n, ...(above ? { above } : {}) };
    if (row?.at(-1)!.n === n - 1) row!.push(x); else rows.push([x]);
  });
  for (const row of rows) {
    const [a, z] = [row[0]!, row.at(-1)!], before = first.get(a.n - 1), behind = last.get(z.n + 1), beside = row.some((x) => first.has(x.n)) ? undefined : before && before.i < a.i ? before : behind && behind.i > z.i ? behind : undefined;
    if ((row.length < 2 && !beside) || row.some((x, k) => !blocks[x.i + 1] || row[k + 1]?.i === x.i + 1)) continue;
    for (const { i } of row) { const line = asHeading((blocks[i] as Paragraph).line); blocks[i] = beside ? { is: 'h', level: beside.level, line } : newHeading(line, a.above, heads); }
  }
}

/**
 * A short line right above a film is its heading, one level below the last heading that is no step, where it names the film, is bold or large, or where most
 * of several films have one. "Hope you like it" above a single film is a line like all others.
 */
function aboveFilms(blocks: Block[], title: string): void {
  const heads = realOnes(blocks), usual = usualSize(blocks), marks = !mostlyBold(blocks), rows: { i: number; last: Heading | undefined; sure: boolean }[] = [];
  let last: Heading | undefined;
  blocks.forEach((b, i) => {
    if (isH(b) && b.level !== PANEL_LEVEL && !stepOf(textOf(b))) last = b;
    if (!isP(b) || !isFilm(blocks[i + 1]) || isH(blocks[i - 1]) || b.line.includes('br') || wordsIn(b.line).some((r) => r.marks.link)) return;
    const text = lineText(b.line);
    if (textWidth(text) > 60 || !/^["“„«‘'(¿¡「『【]?[\p{Lu}\p{Lo}\p{N}].*[\p{L}\p{M}\p{N}]["”»」』)】]?$/u.test(text) || numberOf(text) || stepOf(text) || CREDIT.test(text) || calls(text) || sayTitle(text, title) === 0) return;
    rows.push({ i, last, sure: (marks && lookOf(b.line).bold) || isLarge(b.line, usual) || OF_FILM.test(text.normalize('NFC')) });
  });
  const all = rows.length > 1 && rows.length * 2 > blocks.filter(isFilm).length;
  for (const { i, last, sure } of rows) if (sure || all) blocks[i] = newHeading(bare((blocks[i] as Paragraph).line), last, heads);
}

// ---------- the title once more ----------

/** In a script without spaces each character is a word. */
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}])[\p{L}\p{N}\p{M}])+/gu;
/** The words of a line without capitals, accents and signs. */
const compared = (s: string): string[] => plain(s).normalize('NFC').match(WORD) ?? [];
/** Whether a line that says the title says more than the title, or leaves out its "not". Then it stays: what stands in it alone would be lost. */
function saysMore(line: string, title: string): boolean {
  const wordsOf = (s: string): string[] => topic(s).match(WORD) ?? [], b = wordsOf(title), keys = b.map(plain), left = new Set(b.keys());
  let at = 0;
  for (const x of wordsOf(line)) {
    const to = EMPTY.has(x) ? (keys[at] === plain(x) ? at : -1) : keys.indexOf(plain(x), at);
    if (to < 0) { if (EMPTY.has(x)) continue; return true; }
    left.delete(to);
    at = to + 1;
  }
  return [...left].some((i) => DENIES.has(b[i]!));
}
/** How far a line is from saying the title: 0 it does, 1 with a word more or less here and there, 2 with others in one or two places, 3 it does not. */
function sayTitle(line: string, title: string): 0 | 1 | 2 | 3 {
  const a = compared(line), b = compared(title), word = b.filter((x) => /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]$/u.test(x)).length * 2 > b.length ? 2 : 1;
  if (a.join(' ') === b.join(' ')) return a.length ? 0 : 3;
  const [least, most] = [Math.min(a.length, b.length), Math.max(a.length, b.length)];
  // With a number that the title does not have it speaks of something else: "6 reasons for …", or another year.
  if (least < 4 * word || least < 0.6 * most || most > 200 || a.some((x) => /^\p{N}/u.test(x) && !b.includes(x))) return 3;
  const same = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) same[i]![j] = a[i] === b[j] ? same[i + 1]![j + 1]! + 1 : Math.max(same[i + 1]![j]!, same[i]![j + 1]!);
  if (same[0]![0]! < 0.6 * most) return 3;
  let places = 0, other = false;
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    let x = 0, y = 0;
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) if (j >= b.length || (i < a.length && same[i + 1]![j]! >= same[i]![j + 1]!)) { i++; x++; } else { j++; y++; }
    if (x || y) { places++; other ||= !!x && !!y; } else { i++; j++; }
    // One word at a place, or two or three short ones, as Vietnamese writes one.
    if (places > 2 || Math.max(x, y) > 3 * word || (x > word && textWidth(a.slice(i - x, i).join('')) > 10)) return 3;
  }
  return other ? 2 : 1;
}

/** The title once more as the first thing in the text, as a heading or in bold or large letters. Sometimes it stands there twice. */
function titleAbove(blocks: Block[], title: string): void {
  const usual = usualSize(blocks), i = blocks.findIndex((b) => !isPic(b) && b.is !== 'gallery' && b.is !== 'hr'), b = blocks[i];
  const says = (x: Block | undefined, far: number) => (isH(x) || (isP(x) && (lookOf(x.line).bold || isLarge(x.line, usual)))) && sayTitle(textOf(x), title) <= far && !saysMore(textOf(x), title);
  const above = isH(b) && blocks.every((x) => x === b || !isH(x) || x.level > b.level || x.level === PANEL_LEVEL);
  if (!says(b, above ? 2 : 1)) return;
  let n = 1;
  while (says(blocks[i + n], 0)) n++;
  blocks.splice(i, n);
}
/** Behind an introduction it says where the guide begins. Above three other headings it only takes their place in the list of contents. */
function titleAgain(blocks: Block[], title: string): void {
  const heads = realOnes(blocks);
  // Beside others of its level it has to say the title word by word or have nothing below it, and stand before them.
  const again = heads.find((b, i) => {
    const far = sayTitle(textOf(b), title), next = heads[i + 1], certain = !far || (far < 3 && !!next && next.level <= b.level && blocks[blocks.indexOf(b) + 1] === next);
    return far < 3 && !saysMore(textOf(b), title) && heads.every((x, k) => x === b || x.level > b.level || (x.level === b.level && k > i && certain));
  });
  // What stood below it takes its place (levels).
  if (again && heads.length > 3) blocks.splice(blocks.indexOf(again), 1);
}

// ---------- levels ----------

/**
 * The title is the h1 of the page, so the headings of a text begin with h2. Each old level gets one for the whole article, in their order.
 * Two of them share one where nothing says that the smaller belongs to the larger: it follows directly below none, and closes none.
 * What stands before the first h2 has nothing above it, so its headings move up together until the first of them can be one.
 */
function levels(blocks: Block[]): void {
  const heads = blocks.filter(isH), real = heads.map((b) => b.level).filter((x) => x !== PANEL_LEVEL), to = new Map<number, number>();
  let is = 2;
  const below = (level: number) => {
    let last = 0; // the heading before, without those that are smaller than this level
    return real.some((x, i) => { const yes = x === level ? i > 0 && to.get(real[i - 1]!) === is : is > 2 && to.get(x) === is && last === level; if (x <= level) last = x; return yes; });
  };
  [...new Set(real)].sort((a, b) => a - b).forEach((level, i) => { if (i && below(level)) is++; to.set(level, Math.min(is, 6)); });
  // The parts of an accordion or of tabs stand side by side, below the heading before them.
  let last = 0, panel = 0;
  for (const b of heads) {
    if (b.level === PANEL_LEVEL) { b.level = panel = Math.min(6, last ? to.get(last)! + 1 : 2); continue; }
    if (b.level <= (last || 2)) panel = 0;
    if (!panel) last = b.level;
    b.level = Math.max(to.get(b.level)!, panel ? Math.min(6, panel + 1) : 0);
  }
  const first = heads.findIndex((b) => b.level === 2), early = first < 0 ? heads : heads.slice(0, first), up = top(early) - 2;
  for (const b of early) b.level -= up;
}
