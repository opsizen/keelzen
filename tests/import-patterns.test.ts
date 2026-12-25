// Every pattern with which an import reads the texts of an old website, tried with texts made from the pattern itself: something that fits it, with one piece of
// it some thousand times. A pattern that begins anew at each letter takes minutes for a megabyte, and nobody gets an answer from the server meanwhile.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const ANY = [...'a <>"\'[](){}/=:;,.-_&%#@!?*+\n\t0Zé'], SOME: Record<string, string> = { s: ' \n\t', S: 'a</', w: 'a0_', W: ' -<', d: '10', D: 'a-', p: 'aé', P: ' 1', n: '\n', r: '\r', t: '\t', b: '', B: '' };

/** Writes texts that fit a pattern, or nearly: what has to stand before or behind it is left out. */
function writer(source: string, random: () => number): () => string {
  type Write = () => string;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!, said: string[] = [];
  let i = 0, groups = 0;
  /** The next sign, or some of those that it stands for. */
  const signs = (): string[] => {
    const c = source[i++]!, x = c === '\\' ? source[i++]! : '', code = x === 'u' ? /^\{?(\w+?)(?:\}|(?<=^\w{4}))/.exec(source.slice(i)) : null;
    if (code) { i += code[0].length; return [String.fromCodePoint(parseInt(code[1]!, 16))]; }
    if (/^[pP]$/.test(x)) i = source.indexOf('}', i) + 1;
    return x ? [...(SOME[x] ?? x)] : [c];
  };
  const inBrackets = (): Write => {
    const not = source[i] === '^', all: string[] = [];
    if (not) i++;
    while (source[i] !== ']') { all.push(...signs()); if (source[i] === '-' && source[i + 1] !== ']') i++; }
    i++;
    const some = not ? ANY.filter((x) => !all.includes(x)) : all;
    return () => pick(some);
  };
  const one = (): Write => {
    const c = source[i]!;
    if (c === '[') { i++; return inBrackets(); }
    if (c === '(') {
      const kind = /^\((?:\?(?::|<?[=!]))?/.exec(source.slice(i))![0], n = kind === '(' ? ++groups : 0;
      i += kind.length;
      const inside = either();
      i++;
      return /[=!]/.test(kind) ? () => '' : () => { const x = inside(); if (n) said[n] = x; return x; };
    }
    const back = /^\\([1-9])/.exec(source.slice(i))?.[1];
    if (back) { i += 2; return () => said[Number(back)] ?? ''; }
    if (/[.^$]/.test(c)) { i++; return c === '.' ? () => pick([...'a (")<']) : () => ''; }
    const all = signs();
    return () => (all.length ? pick(all) : '');
  };
  const often = (x: Write): Write => {
    const [all, sign, least, open, most] = /^(?:([*+?])|\{(\d+)(,?)(\d*)\})\??/.exec(source.slice(i)) ?? [];
    if (!all) return x;
    i += all.length;
    const from = sign ? Number(sign === '+') : Number(least), to = sign === '?' ? 1 : sign || (open && !most) ? from + 3 : Number(most || least);
    return () => Array.from({ length: Math.min(to, from + Math.floor(random() * 4)) }, x).join('');
  };
  const row = (): Write => { const all: Write[] = []; while (i < source.length && !/[|)]/.test(source[i]!)) all.push(often(one())); return () => all.map((x) => x()).join(''); };
  const either = (): Write => { const all = [row()]; while (source[i] === '|') { i++; all.push(row()); } return () => pick(all)(); };
  return either();
}

/** Whether the time runs away: a line of text has to take none at all, and a text that is four times as long about four times as long. */
function runsAway(re: RegExp, long: (size: number) => string): boolean {
  const time = (size: number, times: number): number => { const text = long(size); return Math.min(...Array.from({ length: times }, () => { const began = performance.now(); text.replace(re, ''); return performance.now() - began; })); };
  for (let size = 16; size < 200; size += 8) if (time(size, 1) > 3 && time(size, 3) > 3) return true;
  const some = time(2000, 1);
  return some > 100 || (some > 1 && time(8000, 2) > 8 * Math.max(1, time(2000, 5)));
}
/** A text for which it does; undefined: there is none among some thousand. */
function awkwardFor(source: string, flags: string): string | undefined {
  let seed = 7;
  const write = writer(source, () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31), re = new RegExp(source, `${flags.replace('g', '')}g`), tried = new Set<string>();
  for (let n = 0; n < 16; n++) {
    const fits = write().slice(0, 50);
    for (let at = 0; at < fits.length; at++) for (let to = at + 1; to <= Math.min(fits.length, at + 4); to++) for (const [head, tail] of [[fits.slice(0, at), fits.slice(to)], [fits.slice(0, at), '\u0001'], ['', '\u0001']] as const) {
      const piece = fits.slice(at, to), name = JSON.stringify([head, piece, tail]);
      if (tried.has(name)) continue;
      tried.add(name);
      if (runsAway(re, (size) => head + piece.repeat(size / piece.length) + tail)) return name;
    }
  }
  return undefined;
}

it('no pattern of an import begins anew at each letter of a long text', () => {
  const dir = path.join(import.meta.dirname, '../src/import'), slow: string[] = [];
  let count = 0;
  for (const file of readdirSync(dir)) {
    const source = ts.createSourceFile(file, readFileSync(path.join(dir, file), 'utf8'), ts.ScriptTarget.Latest, true);
    const look = (n: ts.Node): void => {
      if (ts.isRegularExpressionLiteral(n)) {
        const end = n.text.lastIndexOf('/'), text = awkwardFor(n.text.slice(1, end), n.text.slice(end + 1));
        count++;
        if (text) slow.push(`${file}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.text} with ${text}`);
      }
      ts.forEachChild(n, look);
    };
    look(source);
  }
  expect(count).toBeGreaterThan(200);
  expect(slow).toEqual([]);
});
