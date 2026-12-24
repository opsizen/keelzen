// The temporary folders of the tests: everything lies in one folder per run, which goes at the end of the run. Windows removes no file that a
// program still has open, and a run that is ended from outside removes nothing: what stays behind goes at the start of the next run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const remove = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the next run tries again */ } };
const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** A new folder `<name>-<process id>-…` in the temp folder; `remove` takes it away, with all in it. */
export function tempFolder(name) {
  for (const x of fs.readdirSync(os.tmpdir())) {
    const pid = x.startsWith(`${name}-`) && /^(\d+)-[^-]+$/.exec(x.slice(name.length + 1))?.[1];
    if (pid && !running(Number(pid))) remove(path.join(os.tmpdir(), x));
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-${process.pid}-`));
  return { dir, remove: () => remove(dir) };
}

/** For Vitest (`globalSetup`): the test processes and the programs they start take the folder of the run for the temp folder. */
export default function setup() {
  const { dir, remove } = tempFolder('keelzen-tests');
  const names = ['TMPDIR', 'TEMP', 'TMP'];
  const before = names.map((k) => process.env[k]);
  for (const k of names) process.env[k] = dir;
  return () => {
    names.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; });
    remove();
  };
}
