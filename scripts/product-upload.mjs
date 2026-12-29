// npm run product:upload -- <file> --to <address of the website> --product <id> --version <label> [--name <file name for the buyer>] [--site <slug>]
// Sends a file of a product to a running Keelzen (docs/sell.md), in parts of 4 MB with the command products.versions.upload. The key of the website stands in KEELZEN_TOKEN and needs
// the right to publish. Stopped in the middle, by whatever, the same command goes on where it was: the website says how far it got, and the SHA-256 of that part of the file has to
// be the same here. Never holds more than one part in memory. Changes nothing for buyers: that is done by products.versions.release.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const PART = 4 * 1024 * 1024, MAX = 500 * 1024 * 1024;
const USAGE = 'Usage: npm run product:upload -- <file> --to https://www.example.com --product <id> --version <label> [--name <file name for the buyer>] [--site <slug>]\n'
  + 'with the key of the website in the variable KEELZEN_TOKEN. In Windows PowerShell put the two hyphens in quotes: npm run product:upload "--" ...';

/** Something that the person who called can put right. */
class Refused extends Error {}

/** The address of the website, without a path. The key goes there, so it has to be https, but for one's own computer. */
export function siteAddress(to) {
  let u;
  try { u = new URL(to); } catch { throw new Refused(`"${to}" is no address. Send the one of your website, like https://www.example.com.`); }
  const own = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && own)) throw new Refused(`${u.origin} has no https, so others could read your key on its way. Use the https address of the website.`);
  return u.origin;
}

const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** `pause`: the wait before the first new try in ms, which doubles each time. The answer: { sha256, size, from }, `from`: the part that it began with. */
export async function uploadProduct({ file, to, product, version, name = path.basename(file), site, token, log = console.log, pause = 1000 }) {
  const origin = siteAddress(to);
  const call = async (input) => {
    for (let n = 0; ; n++) {
      let why;
      try {
        const r = await fetch(`${origin}/api/cmd/products.versions.upload`, {
          method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(120_000),
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(site ? { 'x-keelzen-site': site } : {}) }, body: JSON.stringify({ product, version, file: name, ...input }),
        });
        const text = await r.text();
        let json;
        try { json = JSON.parse(text); } catch { /* not from Keelzen */ }
        if (json?.ok) return json.data;
        if (r.status === 401) throw new Refused(`${origin} does not know the key in KEELZEN_TOKEN. Make one in its admin under Assistants & keys, with the right to publish.`);
        if (r.status === 404 && json?.error?.code === 'unknown_command') throw new Refused(`${origin} runs a Keelzen that cannot sell files yet. Upgrade it first: docs/upgrade.md.`);
        if (json?.error && r.status < 500) throw new Refused(`${json.error.message} ${json.error.fix ?? ''}`.trim());
        if (r.status >= 300 && r.status < 400) throw new Refused(`${origin} leads on to ${r.headers.get('location')}. Use that address with --to.`);
        if (r.status < 500 && r.status !== 429 && r.status !== 408) throw new Refused(`${origin} answered HTTP ${r.status}, and not like Keelzen. Is it the address of the website itself?`);
        why = `HTTP ${r.status}`;
      } catch (e) {
        if (e instanceof Refused) throw e;
        why = e.cause?.code ?? e.cause?.message ?? e.message;
      }
      // The same part again is no problem: the website knows it when it has it already.
      if (n >= 5) throw new Refused(`${origin} does not answer (${why}). What has arrived stays there for 24 hours: run the same command again, and it goes on.`);
      log(`${origin} did not answer (${why}), trying again...`);
      await new Promise((go) => setTimeout(go, pause * 2 ** n));
    }
  };

  const handle = await fs.promises.open(file).catch((e) => { throw new Refused(`${file} cannot be read (${e.code}).`); });
  try {
    const stat = await handle.stat(), { size } = stat;
    if (!stat.isFile()) throw new Refused(`${file} is no file. Pack a folder first, as a .zip.`);
    if (!size) throw new Refused(`${file} is empty.`);
    if (size > MAX) throw new Refused(`${file} has ${mb(size)}, and a file may have at most ${mb(MAX)}. Pack it smaller, or split it into several files of the version.`);
    const buffer = Buffer.allocUnsafe(PART);
    const read = async (at, length) => {
      let n = 0;
      while (n < length) {
        const { bytesRead } = await handle.read(buffer, n, length - n, at + n);
        if (!bytesRead) throw new Refused(`${file} got shorter while it was read. Run the command again when nothing writes to it any more.`);
        n += bytesRead;
      }
      return buffer.subarray(0, length);
    };
    const hashOf = async (end, hash = crypto.createHash('sha256')) => {
      for (let at = 0; at < end; at += PART) hash.update(await read(at, Math.min(PART, end - at)));
      return hash;
    };

    const was = await call({});
    if (was.done && was.size === size && (await hashOf(size)).digest('hex') === was.sha256) {
      log(`${name} is already there, complete and unchanged.`);
      return { sha256: was.sha256, size, from: null };
    }
    let index = 0, at = 0, hash = crypto.createHash('sha256');
    if (!was.done && was.received > 0 && was.received <= size) {
      const begun = await hashOf(was.received);
      if (begun.copy().digest('hex') === was.sha256) {
        [index, at, hash] = [was.next, was.received, begun];
        log(`Going on after ${mb(at)} of ${mb(size)}, which are there already.`);
      } else log('What is there is of another file, so it begins again.');
    }
    const from = index;
    for (; at < size; index++) {
      const part = await read(at, Math.min(PART, size - at));
      hash.update(part);
      await call({ index, data: part.toString('base64') });
      at += part.length;
      log(`${mb(at)} of ${mb(size)} sent`);
    }
    const sha256 = hash.digest('hex');
    await call({ done: true, sha256 });
    return { sha256, size, from };
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let q;
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(['to', 'product', 'version', 'name', 'site'].map((k) => [k, { type: 'string' }])) });
    q = { ...values, file: positionals[0] };
    if (positionals.length !== 1 || !q.to || !q.product || !q.version) throw new Error();
  } catch {
    console.error(USAGE);
    process.exit(2);
  }
  const token = process.env.KEELZEN_TOKEN;
  try {
    if (!token) throw new Refused('set KEELZEN_TOKEN to a key of the website with the right to publish, made in its admin under Assistants & keys.');
    const { sha256, size } = await uploadProduct({ ...q, token });
    console.log(`\nVersion ${q.version} of ${q.product} has the file (${mb(size)}).\nSHA-256: ${sha256}\nBuyers get it when the version is released: products.versions.release {"product":"${q.product}","version":"${q.version}","notify":false}\nWith "notify":true every buyer who has a right to it gets an email.`);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    console.error(`product-upload: ${e.message}`);
    process.exitCode = 1;
  }
}
