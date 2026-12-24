// Whether a browser could read a script (Ports.jsFault). Node compiles it and runs nothing of it.
import { Script } from 'node:vm';

export function jsFault(code: string): string | undefined {
  try { new Script(code, { filename: 'script.js' }); return undefined; } catch (e) {
    if (!(e instanceof SyntaxError)) return undefined;
    const line = /^script\.js:(\d+)/.exec(e.stack ?? '')?.[1];
    return e.message + (line ? ` (line ${line})` : '');
  }
}
