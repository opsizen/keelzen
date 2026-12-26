// A name that is none: a command and the settings say so and store nothing, and name the one that was probably meant.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nearNames } from '../src/core/names.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env;
beforeEach(async () => { env = await makeEnv(); });
afterEach(() => env.close());
const settings = async () => (await env.ok('site.get')).settings;

it('finds the name that somebody meant: the same letters, a slip, one within the other', () => {
  const names = ['id', 'title', 'fields', 'primaryDomain', 'phone', 'phoneDisplay', 'business.hours'];
  for (const [wrong, meant] of [['Title', ['title']], ['titel', ['title']], ['titl', ['title']], ['field', ['fields']], ['primary_domain', ['primaryDomain']], ['domain', ['primaryDomain']], ['telephone', ['phone']], ['hours', ['business.hours']], ['entry', []], ['is', []], ['x', []]] as [string, string[]][]) expect(nearNames(wrong, names), wrong).toEqual(meant);
  expect(nearNames('text', ['a.text', 'b.text', 'c.text', 'd.text'])).toHaveLength(3);
});

it('a command says which names it takes, before it asks for the one that is missing', async () => {
  const error = async (cmd: string, input: object) => { const { code, message, fix, field } = (await env.run(cmd, input)).error; return [code, message, fix, field]; };
  expect(await error('entries.get', { entry: 'spring' })).toEqual(['invalid_input', 'Invalid input for entries.get: there is no "entry".', 'entries.get takes id.', 'entry']);
  expect((await error('entries.get', {}))[2]).toBe('entries.get takes id.');
  expect((await error('site.get', { full: true }))[2]).toBe('site.get takes nothing.');
  expect((await error('pages.create', { titel: 'Team' }))[2]).toMatch(/^Did you mean "title"\? Example: \{/);
  expect(await error('redirects.set', { source: '/a', target: '/b' })).toEqual(['invalid_input', 'Invalid input for redirects.set: there is no "source", no "target".', expect.stringMatching(/^redirects\.set takes from, to, code, redirects\. Example: /), 'source']);
});

describe('a setting that there is none of', () => {
  it.each([
    [{ trailing_slash: true }, 'trailing_slash', 'Did you mean "trailingSlash"?'],
    [{ hours: [] }, 'hours', 'Did you mean "business.hours"? The settings are name, tagline, '],
    [{ business: { phone: '1234', telephone: '1234' } }, 'business.telephone', 'Did you mean "business.phone"?'],
    [{ business: { hours: [{ days: ['Mo'], closed: true }, { days: ['Tu'], opens: '09:00', closes: '17:00', note: 'x' }] } }, 'business.hours.1.note', '"business.hours.1" takes days, opens, closes, closed.'],
    [{ header: { cta: { text: 'Call', href: '/contact' } } }, 'header.cta.text', '"header.cta" takes label, href, icon.'],
  ])('is refused, and nothing of the patch is stored: %j', async (patch, name, fix) => {
    const before = await settings();
    const { error } = await env.run('site.update', { patch: { tagline: 'New', ...patch } });
    expect(error).toMatchObject({ code: 'unknown_setting', message: `There is no setting "${name}".`, fix: expect.stringContaining(fix), field: `patch.${name}` });
    expect(await settings()).toEqual(before);
  });

  it('may stay where a former release stored it, and can be taken away', async () => {
    const site = env.platform.site('demo');
    site.setSettings('test', { ...site.settings(), theme: { mode: 'dark' }, business: { ...site.settings().business, fax: '1234' } } as any);
    // Somebody reads all settings, changes one and sends them back.
    const { css: _css, notifications: _own, ...all } = await settings();
    expect(all).toMatchObject({ theme: { mode: 'dark' }, business: { fax: '1234' } });
    await env.ok('site.update', { patch: { ...all, tagline: 'New' } });
    expect(await settings()).toMatchObject({ tagline: 'New', theme: { mode: 'dark' }, business: { fax: '1234' } });
    expect((await env.run('site.update', { patch: { theme: { mode: 'light' } } })).error.code).toBe('unknown_setting');
    await env.ok('site.update', { patch: { theme: null, business: { fax: null } } });
    expect(Object.keys(await settings())).not.toContain('theme');
    expect((await settings()).business).not.toHaveProperty('fax');
  });
});
