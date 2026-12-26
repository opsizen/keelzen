// A browser that does not know a sign in one regular expression does not run the whole file: the admin stays empty, or a page has no script. Safari learned these only with 16.4 or
// later, and some phones never get that. So nothing that a browser gets has them: neither the admin, with all that it takes along from src, nor the scripts of the website. What the
// admin takes along from packages is only in the built files, which tests/package.test.ts reads.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { PLATFORM_JS } from '../src/render/assets.js';
import { unread } from './older-signs.js';

const root = path.join(import.meta.dirname, '..'), read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

/** The files here that one takes along when it runs, also later on, not those of which it needs only the types. */
function taken(file: string): string[] {
  const out: string[] = [], add = (x: ts.Node | undefined) => {
    if (!x || !ts.isStringLiteralLike(x) || !x.text.startsWith('.')) return;
    const at = path.posix.join(path.posix.dirname(file), x.text);
    out.push(...[at.replace(/\.js$/, '.ts'), `${at}.ts`, `${at}.tsx`, `${at}/index.ts`].filter((f) => /\.tsx?$/.test(f) && fs.existsSync(path.join(root, f))).slice(0, 1));
  };
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) {
      const what = n.importClause, some = what?.namedBindings && ts.isNamedImports(what.namedBindings) ? what.namedBindings.elements : undefined;
      if (!what?.isTypeOnly && (what?.name || !some?.length || some.some((x) => !x.isTypeOnly))) add(n.moduleSpecifier);
    } else if (ts.isExportDeclaration(n) && !n.isTypeOnly) add(n.moduleSpecifier);
    else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) add(n.arguments[0]);
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true));
  return out;
}

it('finds what an older browser cannot read, and nothing that only looks like it', () => {
  const found = (code: string) => unread('x.ts', code).map((x) => x.replace('x.ts:1: ', ''));
  for (const code of ['/(?<=a)b/', 'x.replace(/c|(?<!a)b/g, y)', "new RegExp('(?<=a)b')", 'new RegExp(`${a}(?<!b)${c}`)', 'RegExp(String.raw`\\d(?<=1)`)']) expect(found(code), code).toEqual(['what stands before']);
  expect(found('/a(?i:b)|(?s-m:c)/')).toEqual(['flags of a group']);
  expect(found('/(?<y>\\d)-x|x-(?<y>\\d)/')).toEqual(['a name given twice']);
  expect(found('/[a-z--b]/gv')).toEqual(['the flag v']);
  for (const code of ['/(?<y>a)(?<m>b)(?:c)(?=d)(?!e)/dgimsuy', '/\\(?<=/', '/[(?<=]/', '/\\[(?:a)]/', "'(?) <= v'", "new RegExp(x, 'v')"]) expect(found(code), code).toEqual([]);
});

it('nothing of it stands in the admin, in what that takes along, or in the scripts of the website', () => {
  const files = new Set(fs.readdirSync(path.join(root, 'admin/src'), { recursive: true, encoding: 'utf8' }).filter((x) => /\.tsx?$/.test(x)).map((x) => `admin/src/${x.replaceAll('\\', '/')}`));
  for (const file of files) for (const x of taken(file)) files.add(x);
  // It goes from file to file: some are taken along only by others from src.
  expect([...files]).toEqual(expect.arrayContaining(['admin/src/main.tsx', 'src/core/urls.ts', 'src/core/frames.ts', 'src/i18n/index.ts', 'src/core/errors.ts']));
  expect(Object.keys(PLATFORM_JS).length).toBeGreaterThan(3);
  expect([...[...files].map((file) => [file, read(file)] as const), ...Object.entries(PLATFORM_JS)].flatMap(([file, code]) => unread(file, code))).toEqual([]);
});
