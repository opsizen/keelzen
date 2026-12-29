// Commands as people type them. Printed ones can be copied into sh, bash, zsh and PowerShell, whatever words of another website stand in them, and `inputOf` reads them.
import fs from 'node:fs';
import { callsWritten } from '../core/calls.js';
import { shown } from '../core/util.js';

/** What is refused in the shell: one sentence that says why, and one with the way on. */
export class Refused extends Error { constructor(message: string, readonly fix = '') { super(message); } }

/** A field of an input and its value: "from=/old" is a text, "code:=410" anything else, "patch.locales.0=en" stands deeper. Names of fields never begin with "_". */
const FIELD = /^((?!_)[\w-]+(?:\.(?!_)[\w-]+)*)(:?)=([^]*)$/, NAME = /^(?!_)[\w-]+$/;

/**
 * One word of a command line. Only double quotes mean the same in all these shells. What is more than itself between them, or ends them (for PowerShell curly ones do
 * too), is written as JSON writes it: "\u0024".
 */
export const word = (text: string): string => (/^[\w.:/=-]+$/.test(text) ? text : `"${shown(shown(text, /["“”„$`!\\\t\n]/g))}"`);
/** The same for an address, where other programs have to read it too. */
export const addressWord = (url: string): string => word(url.replace(/["“”„$`!\\\0- \x7f-\x9f]/g, (x) => (x === '!' ? '%21' : encodeURIComponent(x))));

/** An input field by field, for a shell: Windows PowerShell takes the double quotes out of JSON. */
export function words(input: unknown, at = ''): string[] {
  const fields = input && typeof input === 'object' ? Object.entries(input) : [];
  if (fields.length && fields.every(([name]) => NAME.test(name) && (Array.isArray(input) || !/^\d+$/.test(name)))) return fields.flatMap(([name, value]) => words(value, at ? `${at}.${name}` : name));
  return at ? [word(typeof input === 'string' ? `${at}=${input}` : `${at}:=${JSON.stringify(input)}`)] : [];
}

/** The input of a command: JSON, "-" for standard input, "@file", or fields. */
export function inputOf(given: string[]): unknown {
  const [first] = given, out = {};
  if (first === undefined) return out;
  if (!FIELD.test(first)) {
    const text = first === '-' ? fs.readFileSync(0, 'utf8') : first.startsWith('@') ? fs.readFileSync(first.slice(1), 'utf8') : first;
    try { return JSON.parse(text); } catch (e) {
      throw new Refused(`The input is no JSON: ${(e as Error).message}`, 'Windows PowerShell takes the double quotes out of an argument. Write the fields instead, like title="My page" status=draft, with := for all that is no text: code:=410. Or put the JSON into a file and name it in quotes: "@input.json"');
    }
  }
  for (const x of given) {
    const [, path, json, said] = FIELD.exec(x) ?? [];
    if (!path) throw new Refused(`"${x}" is no field with a value.`, 'Write name=value, and put quotes around a value with spaces: title="My page".');
    const keys = path.split('.'), text = said!.replace(/\\u([\da-f]{4})/gi, (_, sign: string) => String.fromCharCode(parseInt(sign, 16)));
    let value: unknown = text, into: any = out;
    if (json) try { value = JSON.parse(text); } catch { throw new Refused(`"${x}" is no number, true, false or other JSON.`, `For a text write ${path}=${said}`); }
    keys.forEach((key, i) => { into = i === keys.length - 1 ? (into[key] = value) : (into[key] ??= /^\d+$/.test(keys[i + 1]!) ? [] : {}); });
  }
  return out;
}

/** What Keelzen itself has written as a call. A title or an address of another website can look like one and must never stand here as a command. */
const { calls, words: spoken } = callsWritten();
/** Where the object ends that begins at `from`. Brackets in its texts do not count. */
function endOf(text: string, from: number): number {
  let open = 0;
  for (const { 0: x, index } of text.slice(from).matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) if (x === '{') open++; else if (x === '}' && !--open) return from + index + 1;
  return from;
}
/**
 * A text for agents as somebody needs it here: redirects.set {"from":"/a","code":410} → keelzen cmd redirects.set from=/a code:=410, on a line of its own, so that
 * nobody copies the full stop of the sentence with it; options instead of the fields of a whole import.wordpress; and without the names of the fields of an answer.
 * `more`: options that each command needs. `about`: what stands before the text and is no part of it.
 */
export function typed(text: string, more = '', about = ''): string {
  for (const [agent, shell] of spoken) text = text.replaceAll(agent, () => shell);
  const margin = ' '.repeat(/^ *(?:! )?/.exec(about + text)![0].length), lines: string[] = [];
  const say = (part: string) => { const x = (lines.length ? part.replace(/^[.;,]?\s*/, '') : part).trimEnd(); if (x) lines.push(lines.length ? margin + x[0]!.toUpperCase() + x.slice(1) : x); };
  let at = 0;
  for (const { 0: name, index } of text.matchAll(/(?<![\w.])[a-z]+(?:\.[a-zA-Z]+)+ (?=\{)/g)) {
    const from = index + name.length, end = index < at ? from : endOf(text, from);
    if (!calls.has(shown(text.slice(index, end)))) continue;
    const input = JSON.parse(text.slice(from, end));
    say(text.slice(at, index));
    lines.push(`${margin}    ${name === 'import.wordpress ' && input.source?.url && !input.step ? `keelzen import wordpress ${addressWord(input.source.url)}${more}` : [`keelzen cmd ${name.trim()}${more}`, ...words(input)].join(' ')}`);
    at = end;
  }
  say(text.slice(at));
  return about + lines.join('\n').replace(/"(skip|list)":("[^"]*"|\[[^\]]*\])(?: in the next call)?/g, (all, name: string, json: string) => { try { return `--${name} ${word([JSON.parse(json)].flat().join())}`; } catch { return all; } })
    .replace(/"source":\{"(?:url|file)":("[^"]*")\}/g, (all, json: string) => { try { return addressWord(JSON.parse(json)); } catch { return all; } })
    .replace(/this call again with "fresh":true/g, 'the check once more with --fresh').replace(/make the next call with "keepSettings":true/g, 'run this with --keep-settings').replace(/import\.wordpress once more from the step "\w+"/g, 'the import once more').replace(/(?<!cmd )\bimport\.wordpress\b/g, 'the import').replace(/ \((?:pagesThere|littleText)\)/g, '');
}
