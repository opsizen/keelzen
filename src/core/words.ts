// The words of a text, and when those of an entry changed last. Every save gives an entry a new `updatedAt`, also one that only sets a tag; readers
// and search engines are told the moment from which its words are.
import { dateValue, isEntryDate } from './dates.js';
import { parse } from './html/ops.js';
import type { Entry, ItemType } from './schema.js';
import { textWidth } from './util.js';

type Node = any;

const INLINE = /^(?:a|abbr|b|cite|code|del|em|font|i|ins|kbd|mark|q|s|small|span|strong|sub|sup|time|u|wbr)$/;
/** The text of a node with a space at each end of a paragraph, a cell or a line. */
const textIn = (n: Node): string => {
  if (n.nodeName === '#text') return n.value;
  const gap = INLINE.test(n.nodeName) ? '' : ' ';
  return gap + (n.childNodes ?? []).map(textIn).join('') + gap;
};
/** The words of a node in one line. */
export const wordsOf = (n: Node): string => textIn(n).replace(/\s+/g, ' ').trim();

/** The beginning of a text in whole words, not wider than so many letters: "On the page that opens …". */
export function beginning(text: string, width: number): string {
  if (text.length <= 4 * width && textWidth(text) <= width) return text;
  let at = 0, room = width;
  for (const c of text) { if ((room -= textWidth(c)) < 0) break; at += c.length; }
  return `${text.slice(0, at + 1).replace(/\s\S{0,20}$/, '').slice(0, at).replace(/[\s,;:.…–—、，；：。-]+$/, '')}…`;
}

/** Digits of other scripts as those of a program: "２" and "२" are "2". */
export const plainDigits = (s: string): string => s.replace(/[０-９०-९]/g, (c) => String(c.charCodeAt(0) - (c > '\uff00' ? 0xff10 : 0x966)));
/** One to ten in the languages of Keelzen that write them with letters, for "Step one:". */
const SPELLED = ['one two three four five six seven eight nine ten', 'en|ein|én to tre fire fem seks sju|syv åtte ni ti', 'eins zwei drei vier fünf sechs sieben acht neun zehn', 'un|une deux trois quatre cinq six sept huit neuf dix', 'uno dos tres cuatro cinco seis siete ocho nueve diez',
  'एक दो तीन चार पाँच|पांच छह|छः सात आठ नौ दस', 'một hai ba bốn năm sáu bảy tám chín mười'].map((x) => x.split(' ').map((y) => y.split('|')));
/** "Step 2" in the languages of Keelzen and those beside them, also "Step no. 2". The number stands behind the word, in Chinese often in the middle of it. */
const STEP = new RegExp(`^(?:(?:step|schritt|étape|etape|paso|passo|etapa|trinn|trin|steg|stap|krok|шаг|adım|langkah|bước|चरण|स्टेप|ステップ|手順|步骤|步驟)\\s*(?:(?:n(?:[or]\\.?|[.º°])|№|#|số)\\s*)?(?:([0-9０-９०-९]{1,2})(?![\\p{Script=Latin}\\p{N}])|([一二三四五六七八九十]{1,3})|(${SPELLED.flat(2).join('|')})(?=\\s*(?:[:：.)–—-]|$)))|第\\s*([0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})\\s*步)([\\s.:：,、)）–—-]*)`, 'iu');
const COUNT = '〇一二三四五六七八九十';
/** Behind these words of Japanese and Chinese "Step 1" is what a sentence speaks of. */
const SPEAKS = /^(?:[はがでをにもとの]|から|まで|是|的|就|也|都|很|最|总|總|和|与|與|及|比)/;
/** The number of a step at the beginning of a text, and what stands there for it: "Step 2: ". "Step 2 is the hardest" is a sentence: it goes on with a small letter, and no sign stands before it. */
export function stepOf(text: string): { n: number; label: string } | undefined {
  const m = STEP.exec(text);
  if (!m) return undefined;
  const [label, digits, count, spelled, middle, gap] = m as unknown as [string, ...(string | undefined)[]], rest = text.slice(label.length), n = digits ?? count ?? middle;
  if (rest && !/\S/.test(gap!) && !(/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(rest) ? !SPEAKS.test(rest) : /^[\p{Lu}\P{L}]/u.test(rest))) return undefined;
  if (spelled) return { n: SPELLED.flatMap((x) => x.findIndex((y) => y.includes(spelled.toLowerCase()))).find((i) => i >= 0)! + 1, label };
  return { n: /\d/.test(plainDigits(n!)) ? Number(plainDigits(n!)) : [...n!].reduce((sum, c) => (c === '十' ? (sum || 1) * 10 : sum + COUNT.indexOf(c)), 0), label };
}

/** Whether two states of an entry say the same: in the title and the texts, whatever their markup, links and pictures are. */
const sameWords = (a: Entry, b: Entry, type: ItemType | undefined): boolean => a.title === b.title && (type?.fields ?? []).every((f) => {
  const [x, y] = [a, b].map((e) => String(e.fields[f.name] ?? ''));
  return x === y || (f.type === 'richtext' ? wordsOf(parse(x!)) === wordsOf(parse(y!)) : f.type !== 'text');
});

/** When the words of an entry changed last. */
export const textMoment = (e: Entry): string => e.textAt ?? e.updatedAt;

/** Whether the words of an entry are more than a day younger than its date, a day that begins at midnight in the time zone of the site. */
const changedSince = (e: Entry, tz: string): boolean => !!e.date && isEntryDate(e.date) && dateValue(textMoment(e), tz) - dateValue(e.date, tz) > 86_400_000;
/** An entry that somebody gives a date of the past is a text of that day, not one that changed today. */
export function ofItsDay(e: Entry, tz: string): Entry {
  if (!changedSince(e, tz)) return e;
  const { changedAt: _, ...rest } = e;
  return { ...rest, textAt: e.date! };
}

/**
 * An entry as it is saved over `before`. A moment that comes with it stays. Else it has that of the words before when these are the same, or when
 * they bring nothing new to a reader (`keep`). `textAt` is there only where it is not the time of the save.
 */
export function withTextMoment(e: Entry, before: Entry | undefined, type: ItemType | undefined, tz: string, keep = false): Entry {
  const { textAt, changedAt, ...rest } = e;
  if (textAt !== undefined) return textAt === e.updatedAt && !changedAt ? rest : e;
  const old = before && (keep || sameWords(e, before, type)) && Date.parse(textMoment(before)) < Date.parse(e.updatedAt) ? before : undefined;
  const next = old ? { ...rest, textAt: textMoment(old), ...(old.changedAt ? { changedAt: old.changedAt } : {}) } : rest;
  return before && before.date !== e.date && !changedSince(before, tz) ? ofItsDay(next, tz) : next;
}
