// Finds in a file what older browsers cannot read (tests/older-browsers.test.ts says why it matters).
import ts from 'typescript';

/** What stands in a regular expression that not every browser can read. */
function signs(pattern: string, flags = ''): string[] {
  // Not what is escaped or stands between [ and ]: there the letters mean themselves.
  const bare = pattern.replace(/\\[^]/g, '').replace(/\[[^\]]*\]/g, ''), names = [...bare.matchAll(/\(\?<([^>=!]+)>/g)].map((m) => m[1]);
  return [...(/\(\?<[=!]/.test(bare) ? ['what stands before'] : []), ...(/\(\?[ims-]+:/.test(bare) ? ['flags of a group'] : []), ...(new Set(names).size < names.length ? ['a name given twice'] : []), ...(flags.includes('v') ? ['the flag v'] : [])];
}
/** The same for a file, also in a text of which it may make a regular expression, each with its line. A flag that it gives to RegExp itself stops nothing but that call. */
export function unread(file: string, code: string): string[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true), out: string[] = [];
  const visit = (n: ts.Node): void => {
    const [, pattern = '', flags] = (ts.isRegularExpressionLiteral(n) && /^\/([^]*)\/(\w*)$/.exec(n.text)) || [];
    const text = ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) ? n.text : pattern;
    out.push(...signs(text, flags).map((x) => `${file}:${source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1}: ${x}`));
    ts.forEachChild(n, visit);
  };
  visit(source);
  return out;
}
