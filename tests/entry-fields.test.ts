// The fields of an entry against its type, which can lose a field while entries still hold a value for it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, type Env } from './helpers.js';

let env: Env;
const field = (name: string, more: object = {}) => ({ name, label: name, type: 'text', ...more });
const type = (...fields: object[]) => env.ok('types.set', { id: 'job', def: { name: 'Job', fields } });
const fields = async () => (await env.ok('entries.get', { id: 'gardener' })).fields;
beforeEach(async () => {
  env = await makeEnv();
  await type(field('place'), field('hours'), field('contact'));
  await env.ok('entries.create', { id: 'gardener', type: 'job', title: 'Gardener', fields: { place: 'Springfield', hours: '20', contact: 'Ann' } });
});
afterEach(() => env.close());

describe('entries.update after a type lost a field', () => {
  it('saves the fields that are sent and keeps the stored value of the one that is gone, until it is sent as null', async () => {
    await type(field('place'), field('contact'));
    await env.ok('entries.update', { id: 'gardener', fields: { place: 'Shelbyville' } });
    expect(await fields()).toEqual({ place: 'Shelbyville', hours: '20', contact: 'Ann' });
    await env.ok('entries.update', { id: 'gardener', title: 'Head gardener', fields: { contact: null } });
    expect(await fields()).toEqual({ place: 'Shelbyville', hours: '20' });
    // The value is there again when the field comes back.
    await type(field('place'), field('hours'), field('contact'));
    await env.ok('entries.update', { id: 'gardener', fields: { hours: '30' } });
    expect(await fields()).toMatchObject({ hours: '30' });
    await type(field('place'));
    await env.ok('entries.update', { id: 'gardener', fields: { hours: null } });
    expect(await fields()).toEqual({ place: 'Shelbyville' });
  });

  it('still refuses a field that the type does not have, also the one that is gone, and a wrong value', async () => {
    await type(field('place'), field('contact'), { name: 'pay', label: 'pay', type: 'money' });
    for (const [bad, code] of [[{ hours: '30' }, 'field_unknown'], [{ place: 'Shelbyville', salary: '1' }, 'field_unknown']] as const)
      expect((await env.run('entries.update', { id: 'gardener', fields: bad })).error.code).toBe(code);
    expect((await env.run('entries.update', { id: 'gardener', fields: { pay: 'a lot' } })).ok).toBe(false);
    expect((await env.run('entries.create', { type: 'job', title: 'Cook', fields: { hours: '30' } })).error.code).toBe('field_unknown');
    expect(await fields()).toEqual({ place: 'Springfield', hours: '20', contact: 'Ann' });
  });

  it('a field that became required is asked for when it is sent empty and for a new entry, not for a change of another field', async () => {
    await type(field('place'), field('hours'), field('contact'), field('start', { required: true }));
    await env.ok('entries.update', { id: 'gardener', fields: { place: 'Shelbyville' } });
    for (const start of ['', null]) expect((await env.run('entries.update', { id: 'gardener', fields: { start } })).error).toMatchObject({ code: 'field_required', field: 'fields.start' });
    expect((await env.run('entries.create', { type: 'job', title: 'Cook', fields: {} })).error.code).toBe('field_required');
  });
});
