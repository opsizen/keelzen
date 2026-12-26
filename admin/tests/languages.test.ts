// The texts of the admin: every language has the same ones, with the same places for names and numbers, and the program uses them all.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import en from '../src/i18n/en.json';
import { LANGS, makeFmt, tagOf, translate, type Dict } from '../src/i18n';
import { failureText } from '../../src/core/forms';
import { newSection } from '../../src/core/starter';
import siteEn from '../../src/i18n/locales/en.json';
import { SITE_TEXTS } from '../src/lib/siteTexts';

const root = path.join(import.meta.dirname, '../src');
const files = (dir: string, of: RegExp): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), of) : of.test(e.name) ? [path.join(dir, e.name)] : []));
const read = (f: string) => fs.readFileSync(f, 'utf8');
const table = (id: string): Dict => JSON.parse(read(path.join(root, 'i18n', `${id}.json`)));

const FORM = /\.(zero|one|two|few|many|other)$/;
/** A text that depends on a number counts once, with all of its forms. */
const texts = (d: Dict) => new Set(Object.keys(d).map((k) => (FORM.test(k) && `${k.replace(FORM, '')}.other` in d ? k.replace(FORM, '') : k)));
const places = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join(' ');
/** A language may have forms of a number where English has one text, and the other way round. */
const english = (k: string) => (en as Dict)[k] ?? (en as Dict)[`${k.replace(FORM, '')}.other`] ?? (en as Dict)[k.replace(FORM, '')];

describe('the tables', () => {
  it('there is one for each language that can be chosen', () => {
    const have = files(path.join(root, 'i18n'), /\.json$/).map((f) => path.basename(f, '.json'));
    expect(LANGS.map((l) => l.id).sort()).toEqual(have.sort());
  });
  const ids = LANGS.map((l) => l.id).filter((id) => id !== 'en');
  it.each(ids)('%s has the same texts as English, with the same places', (id) => {
    const d = table(id);
    expect([...texts(d)].filter((k) => !texts(en).has(k))).toEqual([]);
    expect([...texts(en)].filter((k) => !texts(d).has(k))).toEqual([]);
    // "1 price, $15" needs fewer than "3 prices, $15 to $40".
    expect(Object.keys(d).filter((k) => (k.endsWith('.one') ? !places(d[k]!).split(' ').every((p) => places((en as Dict)[k.replace(FORM, '.other')] ?? english(k)!).includes(p)) : places(d[k]!) !== places((en as Dict)[k.replace(FORM, '.other')] ?? english(k)!)))).toEqual([]);
  });
  it.each(['en', ...ids])('%s has the forms of its numbers', (id) => {
    const d = table(id);
    // "many" is for a million and more in Spanish and French; without it those get the form "other".
    const forms = new Intl.PluralRules(tagOf(id)).resolvedOptions().pluralCategories.filter((f) => f !== 'many');
    const counted = Object.keys(d).filter((k) => k.endsWith('.other') && FORM.test(k)).map((k) => k.slice(0, -6)).filter((k) => /\{n\}/.test(d[`${k}.other`]!));
    expect(counted.flatMap((k) => forms.map((f) => `${k}.${f}`)).filter((k) => !(k in d) && !(k.replace(FORM, '.other') in d && id !== 'en'))).toEqual([]);
  });
});

describe('the program', () => {
  const code = files(root, /\.tsx?$/).map(read).join('\n');
  it('has every text that it asks for, and asks for every text', () => {
    const asked = [...code.matchAll(/\bt\(\s*'([a-zA-Z]+(?:\.[a-zA-Z_]+)+)'/g)].map((m) => m[1]!);
    expect([...new Set(asked)].filter((k) => !texts(en).has(k))).toEqual([]);
    const built = [...new Set([...code.matchAll(/['`]([a-zA-Z]+(?:\.[a-zA-Z_]+)*\.)(?:['`]\s*\+|\$\{)/g)].map((m) => m[1]!))]; // t('status.' + x)
    expect([...texts(en)].filter((k) => !code.includes(`'${k}'`) && !code.includes(`\`${k}\``) && !code.includes(`k="${k}"`) && !built.some((p) => k.startsWith(p)))).toEqual([]);
  });
  it('asks for no text of a site that the build leaves out', () => {
    const asked = [...code.matchAll(/\bsiteText\([^,()]+, '([\w.]+)'/g)].map((m) => m[1]!).flatMap((k) => (k.endsWith('.') ? Object.keys(siteEn).filter((x) => x.startsWith(k)) : [k]));
    asked.push(...`${newSection}${failureText}`.match(/\b(?:starter|form)\.\w+/g)!); // what it has from the server
    asked.push(...[...code.matchAll(/'(\w+(?:\.\w+)+)'/g)].map((m) => m[1]!).filter((k) => k in siteEn && !(k in en))); // what stands in a list, like the texts of Settings
    expect(asked.length).toBeGreaterThan(12);
    expect(asked.filter((k) => !(k in siteEn) || !SITE_TEXTS.test(k))).toEqual([]);
  });
  it('glues no sentence together from two texts', () => {
    expect(code.match(/\$\{t\([^`]*?\)\}[ ,(]+\$\{t\(|\bt\([^()]*\) \+ ' ' \+/g) ?? []).toEqual([]);
  });
  it('puts no mark of its own behind a text: a sentence in Japanese, Chinese or Hindi has another full stop', () => {
    expect(code.match(/\bt\((?:[^()]|\([^()]*\))*\)\}[.,;:!?]/g) ?? []).toEqual([]);
    for (const id of ['ja', 'zh', 'hi']) expect(Object.entries(table(id)).filter(([, text]) => /[\u0900-\u097f\u3040-\u30ff\u3400-\u9fff」』”）]\.(?![\w{])/.test(text))).toEqual([]);
  });
  it('gives each text what its places ask for', () => {
    const wrong: string[] = [];
    const keysOf = (e: ts.Expression): string[] => (ts.isStringLiteralLike(e) ? [e.text] : ts.isConditionalExpression(e) ? [...keysOf(e.whenTrue), ...keysOf(e.whenFalse)] : ts.isParenthesizedExpression(e) ? keysOf(e.expression) : []);
    for (const f of files(root, /\.tsx?$/)) {
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && /^(t|translate)$/.test(node.expression.getText())) {
          const [key, vars] = node.expression.getText() === 't' ? node.arguments : node.arguments.slice(1);
          const given = !vars ? [] : ts.isObjectLiteralExpression(vars) && !vars.properties.some(ts.isSpreadAssignment) ? vars.properties.map((p) => p.name!.getText()) : undefined;
          for (const k of key && given ? keysOf(key) : []) {
            // {year} of this one is what somebody types.
            const lacks = k === 'settings.ownLineHint' ? [] : (places(english(k) ?? '').match(/\w+/g) ?? []).filter((x) => !given!.includes(x));
            if (lacks.length) wrong.push(`${path.basename(f)}: ${k} has no ${lacks.join(' ')}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(ts.createSourceFile(f, read(f), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
    }
    expect(wrong).toEqual([]);
  });
  it('leaves the marks between the things of a list to the language', () => {
    // In a sentence `t` writes a list by itself; for values there is rowOf.
    const marks = files(root, /\.tsx?$/).filter((f) => path.basename(f) !== 'langs.ts').flatMap((f) => (read(f).match(/.{0,60}\.join\((['"`])(?:, |; |: |、|，)\1\)/g) ?? []).map((x) => `${path.basename(f)}: ${x.trim()}`));
    expect(marks).toEqual([]);
    expect(translate('en', 'forms.on', { pages: ['Home', 'Prices', 'Contact'] })).toBe('On: Home, Prices, and Contact');
  });
  it('writes numbers, money and days as the language does', () => {
    expect(code.match(/\.toLocale(Date|Time)?String\(|\.toFixed\(/g) ?? []).toEqual([]);
    // An hour is written in one way, alone and with its day, in every region too.
    const languages = vi.spyOn(navigator, 'languages', 'get');
    for (const tag of [...LANGS.map((l) => l.id), 'en-GB', 'en-AU', 'en-CA', 'en-IN', 'en-ZA', 'de-AT', 'de-CH', 'es-MX', 'es-AR', 'fr-CA', 'fr-CH', 'zh-TW', 'zh-HK']) {
      languages.mockReturnValue([tag]);
      const f = makeFmt(tag.slice(0, 2), { timeZone: 'UTC' }), at = f.clock('09:30');
      expect([tag, f.weekday('2026-12-26', '09:30').includes(at) && f.time('2026-12-26T09:30:00Z') === at]).toEqual([tag, true]);
    }
    languages.mockRestore();
  });
  it('lays out from start to end, not from left to right', () => {
    for (const f of files(root, /\.css$/)) {
      const css = read(f).replace(/\.site-pic iframe\{[^}]*\}/, ''); // scaled from its corner, in every language
      expect({ f: path.basename(f), sides: css.match(/[{;](?:(?:margin|padding|border)-(?:left|right)[\w-]*|left|right|text-align:(?:left|right)|float)[:;]?/g) ?? [] }).toEqual({ f: path.basename(f), sides: [] });
    }
  });
});
