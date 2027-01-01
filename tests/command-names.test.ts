// Every command that a text of Keelzen names exists: the way out of an error, a description, the guide for agents, the documents.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { getCommand, listCommands } from '../src/commands/index.js';
import '../src/adapters/node/deploy-cloudflare.js';

const root = path.join(import.meta.dirname, '..');
/** The same form for something else. */
const NO_COMMAND = new Set([
  'auth.apps.connect', 'people.signIn', 'people.password', // what the journal calls it when somebody signs in or lets an app in
  'deploy.cloudflare', 'site.business', 'seo.image', 'seo.canonical', 'seo.verification', 'types.card', 'types.template', 'fonts.heading.family', 'fonts.body.family', 'paypal.order', 'paypal.capture', // fields
  'blog.title', 'blog.description', // keys of texts
  'site.db', 'forms.json', 'people.md', 'blog.md', // files
  'shop.paypal', 'shop.number', 'shop.test', 'shop.link', 'shop.refunds', 'shop.mail.held', // what a site stores about its shop
  'shop.localhost', // an address
  ...['locales', 'access'].flatMap((dir) => Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'src/i18n', dir, 'en.json'), 'utf8')))), // keys of the texts for visitors and buyers
]);

const files = (dir: string, ending: string): string[] => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
  .flatMap((x) => (x.isDirectory() ? (x.name === 'generated' ? [] : files(path.join(dir, x.name), ending)) : x.name.endsWith(ending) ? [path.join(dir, x.name)] : []));
/** What stands in quotes in a source file, without its code and its comments. */
function texts(file: string): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest));
  return out;
}

const areas = [...new Set(listCommands().filter((c) => c.name.includes('.')).map((c) => c.name.split('.')[0]!))].join('|');
/** Names like media.upload, or media_upload as a tool of an assistant. An error code looks like a tool, so tools are looked for in the guide only. */
const named = (text: string, sign: '\\.' | '_') => [...text.matchAll(new RegExp(`(?<![\\w./-])(?:${areas})(?:${sign}[a-z][A-Za-z]*)+(?![\\w/(-])`, 'g'))].map((m) => m[0]);
const unknown = (text: string, guide = false) => [...named(text, '\\.'), ...(guide ? named(text, '_') : [])].filter((name) => !getCommand(name) && !NO_COMMAND.has(name));

it('the search finds a name that is no command', () => {
  expect(unknown('Upload it with media.upload or media.beginUpload, then media_beginUpload.')).toEqual(['media.beginUpload']);
  expect(unknown('media_uploadChunk, media_beginUpload (pages.create)', true)).toEqual(['media_beginUpload']);
});

it('every command that a text names exists', () => {
  const found: string[] = [];
  let count = 0;
  for (const file of files('src', '.ts')) for (const text of texts(file)) {
    count += named(text, '\\.').length;
    found.push(...unknown(text, file.startsWith(path.join('src', 'mcp'))).map((name) => `${file}: ${name}`));
  }
  for (const file of ['README.md', ...files('docs', '.md')]) found.push(...unknown(fs.readFileSync(path.join(root, file), 'utf8')).map((name) => `${file}: ${name}`));
  expect(found).toEqual([]);
  expect(count).toBeGreaterThan(300);
});
