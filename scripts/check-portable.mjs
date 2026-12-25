// Guard: portable code must run on any runtime (Node, Cloudflare Workers). Fails when a file under a portable directory
// imports node:* / Node built-ins, sharp, @hono/node-server, or touches process / fs / Buffer / require directly.
// Runtime-specific code belongs in src/adapters/<runtime>/ and src/entry/.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const PORTABLE = ['src/core', 'src/render', 'src/mcp', 'src/i18n', 'src/commands', 'src/import', 'src/http', 'src/export', 'src/deploy', 'src/generated', 'src/adapters/workers'];
const BUILTINS = ['assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'crypto', 'dgram', 'dns', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'readline', 'sqlite', 'stream', 'tls', 'tty', 'url', 'util', 'v8', 'vm', 'worker_threads', 'zlib'];
const BAD_IMPORT = new RegExp(String.raw`(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"](node:[^'"]+|${BUILTINS.map((b) => b.replace('/', '\\/')).join('|')}|sharp|@hono/node-server[^'"]*)['"]`);
const BAD_GLOBAL = /(?<![\w.$])(process\s*\.|Buffer\s*\.|__dirname|__filename|require\s*\()/;

/** The one exception: the flag nodejs_compat of wrangler.jsonc gives the Worker this module. */
const ALLOWED = new Map([['src/adapters/workers/brotli.ts', 'node:zlib']]);

const problems = [];
const walk = (dir) => {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f);
    else if (/\.(ts|mts|js|mjs)$/.test(e.name)) {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '').replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, (m) => (BAD_IMPORT.test(line) ? m : '""'));
        const module = BAD_IMPORT.exec(line)?.[1];
        if (module && module === ALLOWED.get(path.relative(root, f).replaceAll('\\', '/'))) return;
        if (BAD_IMPORT.test(line)) problems.push(`${path.relative(root, f)}:${i + 1}: imports a runtime-specific module: ${line.trim()}`);
        else if (BAD_GLOBAL.test(code)) problems.push(`${path.relative(root, f)}:${i + 1}: uses a Node global: ${line.trim()}`);
      });
    }
  }
};
for (const d of PORTABLE) walk(path.join(root, d));
if (problems.length) {
  console.error(`check-portable: ${problems.length} problem(s) — portable code must only use ports (src/core/ports.ts):\n` + problems.join('\n'));
  process.exit(1);
}
console.log(`check-portable: ok (${PORTABLE.join(', ')})`);
