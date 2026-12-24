// types.list: the order in which the admin shows the item types, and the pages that show each of them.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, type Env } from './helpers.js';

let env: Env;
beforeEach(async () => { env = await makeEnv({ locales: ['en', 'vi'] }); });
afterEach(() => env.close());
const type = (id: string, def: object = {}) => env.ok('types.set', { id, def: { name: id, fields: [{ name: 'price', label: 'Price', type: 'money' }], ...def } });
const types = async () => (await env.ok('types.list')).types as any[];
const order = async () => (await types()).map((t) => [t.id, t.order]);

describe('the order of the item types', () => {
  it('is that of their ids until somebody sets one, and stays when a definition without it comes', async () => {
    for (const id of ['team', 'price', 'offer']) await type(id);
    expect(await order()).toEqual([['offer', 0], ['price', 0], ['team', 0]]);
    await type('team', { order: -1 });
    await type('offer', { order: 2 });
    expect(await order()).toEqual([['team', -1], ['price', 0], ['offer', 2]]);
    expect(await type('team', { name: 'Our team' })).toMatchObject({ name: 'Our team', order: -1 });
    expect(await order()).toEqual([['team', -1], ['price', 0], ['offer', 2]]);
    await env.ok('undo', { steps: 2 });
    expect(await order()).toEqual([['team', -1], ['offer', 0], ['price', 0]]);
    expect((await env.run('types.set', { id: 'team', def: { name: 'Team', fields: [], order: 1.5 } })).error).toMatchObject({ code: 'invalid_input', field: 'def.order' });
  });

  it('is in every version, but is nothing that waits for a publish: visitors do not see it', async () => {
    await type('team', { order: 3 });
    const { snapshot } = await env.ok('publish');
    await type('team', { order: 1 });
    expect(await env.ok('publish.pending')).toMatchObject({ added: [], changed: [], removed: [] });
    await type('team', { name: 'People' });
    expect((await env.ok('publish.pending')).changed).toMatchObject([{ kind: 'type', id: 'team' }]);
    await env.ok('history.restore', { snapshot });
    expect(await order()).toEqual([['team', 3]]);
  });

  it('does not keep blog.setup from finding its types', async () => {
    await env.ok('blog.setup');
    const { id, entries: _e, usedOn: _u, ...def } = (await types()).find((t) => t.id === 'article');
    await env.ok('types.set', { id, def: { ...def, order: 5 } });
    expect((await env.ok('blog.setup')).kept).toContain('type article');
    expect((await order()).at(-1)).toEqual(['article', 5]);
  });
});

describe('usedOn', () => {
  const section = (page: string, id: string, inner: string) => env.ok('sections.create', { page, id, html: `<section class="kz-section">${inner}</section>` });
  const usedOn = async (id: string) => (await types()).find((t) => t.id === id).usedOn;

  it('names the pages whose sections show the type, with their address and these sections', async () => {
    await type('price');
    await type('team');
    await env.ok('pages.create', { id: 'services', slug: 'services', title: 'Services' });
    await env.ok('pages.create', { id: 'dich-vu', slug: 'dich-vu', title: 'Dịch vụ', locale: 'vi', status: 'draft' });
    await section('services', 'top', '<h1>Prices</h1><kz-slot where="price!=0" of="price" name="list"></kz-slot>');
    await section('services', 'more', "<kz-slot name='list' of='price' limit=3></kz-slot><kz-slot name=\"list\" of=price></kz-slot>");
    await section('dich-vu', 'gia', '<kz-slot name="list" of="price"></kz-slot>');
    await section('home', 'plain', '<kz-slot name="hours" of="price"></kz-slot><!-- <kz-slot name="list" of="price"></kz-slot> --><p>price</p>');
    expect(await usedOn('price')).toEqual([
      { kind: 'page', id: 'services', title: 'Services', locale: 'en', status: 'published', path: '/services', sections: ['top', 'more'] },
      { kind: 'page', id: 'dich-vu', title: 'Dịch vụ', locale: 'vi', status: 'draft', path: '/vi/dich-vu', sections: ['gia'] },
    ]);
    expect(await usedOn('team')).toEqual([]);
  });

  it('looks through components, cards and the choices of a form, also when components name each other', async () => {
    for (const id of ['price', 'team', 'offer', 'service']) await type(id, id === 'offer' ? { card: 'offer-card' } : {});
    await env.ok('components.set', { name: 'offer-card', html: '<div><kz-field name="title"></kz-field><kz-component name="people"></kz-component></div>' });
    await env.ok('components.set', { name: 'people', html: '<div><kz-slot name="list" of="team"></kz-slot><kz-component name="offers"></kz-component></div>' });
    await env.ok('components.set', { name: 'offers', html: '<div><kz-slot name="list" of="offer"></kz-slot><kz-component name="people"></kz-component></div>' });
    await env.ok('components.set', { name: 'nowhere', html: '<div><kz-slot name="list" of="price"></kz-slot></div>' });
    await env.ok('forms.set', { id: 'book', fields: [{ name: 'what', label: 'What', type: 'select', optionsFrom: { type: 'service' } }] });
    await section('home', 'offers', '<kz-component name="people"></kz-component><kz-form name="book"></kz-form>');
    for (const id of ['team', 'offer', 'service']) expect([id, (await usedOn(id)).map((x: any) => [x.id, x.sections])]).toEqual([id, [['home', ['offers']]]]);
    expect(await usedOn('price')).toEqual([]);
  });

  it('names the pages that list the entries before those where only a form offers them', async () => {
    await type('service');
    await env.ok('forms.set', { id: 'book', fields: [{ name: 'what', label: 'What', type: 'select', optionsFrom: { type: 'service' } }] });
    for (const id of ['book', 'services', 'visit']) await env.ok('pages.create', { id, slug: id, title: id });
    await section('book', 'form', '<kz-form name="book"></kz-form>');
    await section('services', 'all', '<kz-slot name="list" of="service"></kz-slot>');
    await section('visit', 'both', '<kz-slot name="list" of="service"></kz-slot><kz-form name="book"></kz-form>');
    expect((await usedOn('service')).map((x: any) => [x.id, x.form])).toEqual([['services', undefined], ['visit', undefined], ['book', true]]);
  });

  it('counts the page of an entry when a section of its own shows the type', async () => {
    await type('price');
    await type('team', { url: '/team/{slug}' });
    const { id } = await env.ok('entries.create', { type: 'team', title: 'Robin Example' });
    await env.ok('sections.create', { id: 'robin-prices', html: '<section class="kz-section"><kz-slot name="list" of="price"></kz-slot></section>' });
    await env.ok('entries.update', { id, sections: ['robin-prices'] });
    expect(await usedOn('price')).toEqual([{ kind: 'entry', id, title: 'Robin Example', locale: 'en', status: 'published', path: '/team/robin-example', sections: ['robin-prices'] }]);
  });
});
