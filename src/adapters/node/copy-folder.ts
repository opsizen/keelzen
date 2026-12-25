// The folder on this computer into which a static copy goes. Windows and macOS take two names for one when they differ only in capital letters.
import fs from 'node:fs';
import path from 'node:path';
import { fail } from '../../core/errors.js';

/** Two files whose names, or those of the folders above them, differ only in capital letters. */
export function twinsIn(files: string[]): [string, string] | undefined {
  const known = new Map<string, { name: string; file: string }>();
  for (const file of files) for (let end = 0; end < file.length;) {
    end = file.indexOf('/', end + 1);
    if (end < 0) end = file.length;
    const name = file.slice(0, end), had = known.get(name.toLowerCase());
    if (had && had.name !== name) return [had.file, file];
    if (!had) known.set(name.toLowerCase(), { name, file });
  }
  return undefined;
}

/** The disk itself knows best: a folder of Windows can be part of a Linux too. */
function takesForOne(dir: string): boolean {
  const probe = fs.mkdtempSync(path.join(dir, 'Capitals-'));
  try { return fs.existsSync(path.join(dir, path.basename(probe).toLowerCase())); } finally { fs.rmdirSync(probe); }
}
const addressOf = (file: string) => `/${file.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '')}`;

/** Empties the folder for these files; when it cannot hold all of them it stays as it is. */
export function emptyFor(dir: string, files: string[], oneForBoth = takesForOne): void {
  fs.mkdirSync(dir, { recursive: true });
  const [one, other] = twinsIn(files)?.map(addressOf) ?? [];
  if (one && oneForBoth(dir)) {
    fail('capitals_only', `${one} and ${other} cannot both be in a static copy that this computer makes: it takes names for one that differ only in capital letters.`,
      'Give one of them another address: entries.update {"id":"…","path":"/…"}, for a page pages.update {"id":"…","slug":"…"}, and publish. Or make the copy on Linux, like in the Docker image.', undefined, { path: one, to: other });
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}
