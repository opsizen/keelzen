// Examples name nobody real: web and mail addresses are on the names reserved for examples (RFC 2606), phone numbers are
// 555-0100 to 555-0199, which NANPA keeps for fiction.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describe as describeCommand, listCommands } from '../src/commands/index.js';
import '../src/adapters/node/deploy-cloudflare.js';
import { TOPICS, connectPrompt } from '../src/mcp/skill.js';
import { inputJsonSchema, toolList } from '../src/mcp/server.js';
import { ADMIN, makeEnv, run, type Env } from './helpers.js';

const root = path.resolve(import.meta.dirname, '..');
let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const RESERVED = /(^|\.)(example\.(com|net|org)|test|example|invalid|localhost)$/i;
/** Not somebody's address but the name of a vocabulary that the texts have to say. */
const VOCABULARY = new Set(['schema.org']);
const TLDS = 'com|net|org|info|biz|io|co|ai|app|dev|shop|store|site|online|vn|us|uk|de|fr|es|it|nl|eu|ca|au|jp|cn|in';

/** Addresses and phone numbers in `text` that an example must not hold. */
function notReserved(text: string): string[] {
  const hosts = [
    ...[...text.matchAll(/https?:\/\/([a-z0-9.-]+[a-z0-9])/gi)].map((m) => m[1]!),
    ...[...text.matchAll(/[\w.+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((m) => m[1]!),
    ...[...text.matchAll(new RegExp(`(?<![\\w@./-])((?:[a-z0-9-]+\\.)+(?:${TLDS}))(?![\\w-]|\\.\\w)`, 'gi'))].map((m) => m[1]!),
  ].filter((h) => !RESERVED.test(h) && !VOCABULARY.has(h.toLowerCase()));
  const phones = [...text.matchAll(/(?<![\w.-])(?:\+\d[\d ().-]{6,}\d|\(?\d{3,4}\)?[ .-]\d{3}[ .-]\d{3,4}|\d{3}[ .-]\d{4}|0\d{9}|\d{10})(?![\w-])/g)].map((m) => m[0])
    .filter((p) => !/55501\d\d$/.test(p.replace(/\D/g, '')));
  return [...hosts, ...phones];
}

describe('examples', () => {
  it('the search finds addresses and numbers that are not reserved, and leaves the others', () => {
    for (const bad of ['https://shop.zz/menu', 'Shop <owner@shop.zz>', 'or resend.com, then', '+15555550200', '(555) 555-0200', '555 0200', '0555 020 000'])
      expect(notReserved(bad), bad).toHaveLength(1);
    for (const good of ['https://images.example.com/a.jpg', 'a@example.net', 'www.example.org', 'https://demo.test/', '+15555550123', '(555) 555-0100', '555-0199', '2027-01-31T08:00:00-06:00', 'bytes 0..4194303', 'site.update, icon.png, schema.org'])
      expect(notReserved(good), good).toEqual([]);
  });

  it('every command example, description and field description holds reserved addresses and numbers only', async () => {
    env = await makeEnv();
    const commands = listCommands();
    expect(commands.map((c) => c.name)).toEqual(expect.arrayContaining(['site.create', 'notifications.set', 'deploy.cloudflare.set']));
    for (const c of commands) {
      const text = [c.title, describeCommand(c, env.platform), JSON.stringify(c.example), JSON.stringify(inputJsonSchema(c.name), (k, v) => (k === 'pattern' ? undefined : v))].join('\n');
      expect(notReserved(text), c.name).toEqual([]);
    }
  });

  it('so do the texts an agent gets when it connects', async () => {
    env = await makeEnv();
    const guide = (await env.ok('site.guide', { origin: 'https://example.com' })).skill;
    expect(notReserved(guide)).toEqual([]);
    for (const { id } of TOPICS) expect(notReserved((await env.ok('site.guide', { origin: 'https://example.com', topic: id })).skill), id).toEqual([]);
    expect(notReserved(connectPrompt('https://example.com', 'Demo'))).toEqual([]);
    expect(notReserved(toolList({ platform: env.platform, actor: ADMIN }).map((t) => t.description).join('\n'))).toEqual([]);
  });

  // A copy without git, like an unpacked zip, does not say which files belong to the repository.
  it.skipIf(!fs.existsSync(path.join(root, '.git')))('every email address in a file of the repository belongs to nobody', async () => {
    const found = await run('git', ['grep', '-nIoE', '[A-Za-z0-9_.+-]+@[A-Za-z0-9-]+([.][A-Za-z0-9-]+)*[.][A-Za-z]{2,}'], root);
    expect(found.status, found.out).toBe(0);
    const lines = found.stdout.trim().split('\n');
    expect(lines.length).toBeGreaterThan(100);
    // The sender when none is set (.local is for no public address), and the sample that the search above has to find.
    const known = ['noreply@keelzen.local', 'owner@shop.zz'];
    expect(lines.filter((line) => { const address = line.replace(/^.*?:\d+:/, ''); return !known.includes(address) && !RESERVED.test(address.split('@')[1]!); })).toEqual([]);
  });
});
