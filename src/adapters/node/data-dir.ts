// Makes the data folder ready and says what to do when Keelzen may not write there, which happens when a Docker volume or a
// folder was made by another user.
import fs from 'node:fs';
import path from 'node:path';

/** The message is complete; a stack trace would only hide it. */
export class DataDirError extends Error {}

export function prepareDataDir(dataDir: string): void {
  const sites = path.join(dataDir, 'sites');
  try {
    fs.mkdirSync(sites, { recursive: true });
    for (const p of [dataDir, sites, path.join(dataDir, 'instance.db')]) if (fs.existsSync(p)) fs.accessSync(p, fs.constants.R_OK | fs.constants.W_OK);
  } catch (e) {
    const { code, path: failed = dataDir } = e as NodeJS.ErrnoException;
    if (code !== 'EACCES' && code !== 'EPERM' && code !== 'EROFS') throw e;
    throw new DataDirError(message(dataDir, failed, code));
  }
}

/** Whether the disk has a gigabyte to spare. A full one stops every save, so what can be made again another day leaves that much. */
export const hasRoom = (dataDir: string): Promise<boolean> => fs.promises.statfs(dataDir).then((d) => d.bavail * d.bsize > 1e9, () => true);

function message(dataDir: string, failed: string, code: string): string {
  const lines = [`Keelzen cannot write to its data folder ${dataDir} (${code}: ${failed}).`];
  if (code === 'EROFS') lines.push('The folder is mounted read-only; mount it so that it can be written to.');
  else if (!process.getuid) lines.push('Allow the user that runs Keelzen to read and write this folder and everything in it.');
  else {
    const user = `${process.getuid()}:${process.getgid!()}`;
    const { uid, gid } = fs.statSync(fs.existsSync(failed) ? failed : path.dirname(failed));
    lines.push(
      `It runs as user ${user}, and the owner is ${uid}:${gid}. Give the folder to the user that runs Keelzen:`,
      `  chown -R ${user} ${dataDir}`,
      'With Docker, run this once on the host, with the name of your volume or folder and of your image:',
      `  docker run --rm --user 0 --entrypoint chown -v <volume>:${dataDir} <image> -R ${user} ${dataDir}`,
    );
  }
  return lines.join('\n');
}
