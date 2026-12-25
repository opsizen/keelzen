// What the server refuses or remarks, in words for a person: every code of the source has some, in every language, and what stops a publish
// leads to the place where it is repaired.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { LANGS, loadDict, translate, type Vars } from '../src/i18n';
import { ApiError } from '../src/lib/api';
import { CHECKED, notesOf, type Issue } from '../src/lib/issues';
import { detailsOf, REFUSED, refused, remarksOf, told, wordsFor, type T } from '../src/lib/refused';

const root = path.join(import.meta.dirname, '../../src');
const source = (dir = root): string => fs.readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? (e.name === 'generated' ? '' : source(path.join(dir, e.name))) : e.name.endsWith('.ts') ? fs.readFileSync(path.join(dir, e.name), 'utf8') : '')).join('\n');
const inLang = (id: string) => ((key: string, vars?: Vars) => translate(id, key, vars)) as T;
const en = inLang('en');
beforeAll(async () => { for (const l of LANGS) await loadDict(l.id); });

/** A person can meet these, but there is nothing better to say than the general sentence; what the server said stands behind the toggle. */
const GENERAL = ['internal', 'other_origin', 'deploy_unavailable', 'bundle_too_large', 'esbuild_missing', 'worker_missing', 'forms_missing', 'implicit_element'];
/** No screen of the admin sends what these refuse: commands and inputs that only agents, programs and the command line use, and answers to visitors. */
const AGENTS = ['batch_nested', 'confirm_mismatch', 'duplicate_field', 'entry_exists', 'fetch_failed', 'fields_required', 'forbidden_attr', 'form_exists', 'form_id_fixed', 'incomplete', 'invalid_attr', 'invalid_base64', 'invalid_body',
  'invalid_client', 'invalid_client_metadata', 'invalid_json', 'invalid_limit', 'invalid_notify', 'invalid_path', 'invalid_pattern', 'invalid_position', 'invalid_redirect_uri', 'invalid_schema', 'invalid_timezone', 'invalid_url_pattern', 'lead_empty', 'lead_file_unsupported',
  'lead_invalid', 'lead_unknown_form', 'method_not_allowed', 'move_into_self', 'nothing_to_change', 'nothing_to_undo', 'options_required', 'out_not_empty', 'outside_root', 'page_exists', 'part_too_large', 'path_required', 'rate_limited', 'ref_type_unknown', 'reserved_field',
  'rollback_failed', 'section_exists', 'setup_done', 'site_required', 'spam', 'temporarily_unavailable', 'topic_not_found', 'unknown_op', 'unknown_setting', 'upload_required', 'url_forbidden', 'use_notifications_set', 'use_theme_css', 'void_element'];
/** Remarks on something that was done (remarksOf). */
const NOTES = { leads_elsewhere: { now: 'new@example.com', to: 'old@example.com' }, form_recipients: { form: 'contact', kind: 'contact' }, no_recipients: { forms: ['contact'] }, auto_reply: {}, original_gone: { file: 'a.jpg' }, address_gone: { domain: 'www.example.com' } };

/** One of everything that a sentence can name. */
const DATA = {
  max: 15 * 1024 * 1024, holder: { kind: 'page', id: 'p', title: 'Prices' }, title: 'Prices', total: 7, users: ['A', 'B', 'C', 'D', 'E'].map((title) => ({ title })), name: 'News', script: 'logo', element: 'my-logo', is: 'png', ends: 'jpg', minutes: 3, site: 'demo', type: 'money',
  at: { kind: 'page', id: 'p', title: 'Prices', section: 's', nr: 2 }, by: { kind: 'page', id: 'q', title: 'Rooms' }, path: '/x', from: '/x', to: '/y', label: 'Rooms', file: '/media/a.jpg', text: 'Your text', time: '25:00', n: 2, mb: 12.5,
} as const;

describe('the words for a refusal', () => {
  it('there are some for every code of the server, or it is known who alone can meet it', () => {
    const code = source();
    const found = new Set([/\b(?:fail|KzError|warn|refuse)\(\s*'([a-z][a-z0-9_]+)'/g, /\bjsonError\([^,()]+, [^,]+, '([a-z_]+)'/g, /\bcode: '([a-z][a-z0-9_]+)'/g, /\bcode: [^,\n]*\? '([a-z_]+)' : '([a-z_]+)'/g].flatMap((r) => [...code.matchAll(r)].flatMap((m) => m.slice(1))));
    expect(found.size).toBeGreaterThan(200);
    const own = [...Object.keys(REFUSED), ...Object.keys(CHECKED), ...Object.keys(NOTES), 'invalid_input'], none = [...GENERAL, ...AGENTS];
    expect([...found].filter((c) => !own.includes(c) && !none.includes(c)).sort()).toEqual([]);
    // Nor is a code kept that the server does not have any more, or one in two places. Three are of the admin itself (api.ts).
    expect(none.filter((c) => !found.has(c) || own.includes(c))).toEqual([]);
    expect([...Object.keys(REFUSED), ...Object.keys(CHECKED)].filter((c) => !found.has(c) && !['network', 'error', 'not_found'].includes(c))).toEqual([]);
  });

  it.each(LANGS.map((l) => l.id))('%s: they name what the data name, and never repeat the server', (id) => {
    const t = inLang(id), bad: string[] = [];
    const look = (code: string, text: string | undefined) => { if (!text || /[{}]|undefined|SERVER|^[a-z]+\.[\w.]+$/.test(text)) bad.push(`${code}: ${text}`); };
    for (const code of Object.keys(REFUSED)) if (code !== 'error') look(code, wordsFor(new ApiError({ code, message: 'SERVER', fix: 'SERVER', field: 'slug', data: DATA }), t));
    for (const code of GENERAL) look(code, told(new ApiError({ code, message: 'SERVER' }), t));
    for (const code of Object.keys(CHECKED)) look(code, notesOf([{ code, message: 'SERVER', fix: 'SERVER', where: 'page:p', data: DATA as unknown as Issue['data'] }], { slug: 'demo', menus: { top: 'main', foot: 'footer' } }, t)[0]!.text);
    for (const [code, more] of Object.entries(NOTES)) look(code, remarksOf({ warnings: ['SERVER'], notes: [{ code, ...more }] }, t).map((x) => x.text).join());
    expect(bad).toEqual([]);
  });

  it('a list that Keelzen makes itself has the name that it has on the screen', () => {
    const says = (code: string, name: string) => wordsFor(new ApiError({ code, message: '', data: { name } }), inLang('nb'));
    for (const code of ['type_in_use', 'type_exists']) expect(['Article', 'Category', 'Author', 'Nyheter'].map((name) => /«(.+?)»/.exec(says(code, name)!)![1])).toEqual(['Artikler', 'Kategorier', 'Forfattere', 'Nyheter']);
  });

  it('what the server said is kept for support where ours say less, and only there', () => {
    const e = new ApiError({ code: 'some_new_code', message: 'Call x.y {"id":1}.', fix: 'Then z.' });
    expect(told(e, en)).toBe(translate('en', 'refused.general'));
    expect(detailsOf(e, en)).toBe('Call x.y {"id":1}. Then z. (some_new_code)');
    expect(refused(e, en, ['title'])).toEqual({ form: translate('en', 'refused.general'), details: 'Call x.y {"id":1}. Then z. (some_new_code)' });
    expect(detailsOf(new ApiError({ code: 'page_not_found', message: 'No page' }), en)).toBeUndefined();
    expect(remarksOf({ warnings: ['Something new.'] }, en)).toEqual([{ text: translate('en', 'note.general'), details: 'Something new.' }]);
  });

  it('an input is told by the rule that it broke', () => {
    const input = (issue: object) => refused(new ApiError({ code: 'invalid_input', message: 'x', data: [{ field: 'title', message: 'Too big: expected string to have <=200 characters', ...issue }] }), en, ['title']).title;
    expect([input({ code: 'too_big', max: 200 }), input({ code: 'too_small', min: 1 }), input({ code: 'invalid_type' })]).toEqual(['This is too long: 200 characters at most.', 'Fill in this field.', 'This does not fit here. Please check it.']);
  });
});

describe('what the check found', () => {
  const around = { slug: 'demo', types: [{ id: 'article', kind: 'article' }, { id: 'price' }] as never, menus: { top: 'main', foot: 'footer' } };
  const issue = (code: string, where: string, data?: Issue['data']): Issue => ({ code, message: 'm', fix: 'f', where, data });
  it('says the same thing once, with every place', () => {
    const sample = (nr: number) => issue('sample_text', `section:s${nr}`, { at: { kind: 'page', id: 'home', title: 'Home', section: `s${nr}`, nr }, text: `Text ${nr}` });
    expect(notesOf([sample(1), sample(1), sample(2), sample(4)], around, en)).toEqual([{ code: 'sample_text', text: translate('en', 'check.sample'), places: [1, 2, 4].map((n) => ({ name: `Home, section ${n}`, to: `#/s/demo/pages/home/sections/s${n}` })) }]);
  });
  it('leads to the menu, the page, the article, the entry and the settings', () => {
    const to = (x: Issue) => notesOf([x], around, en)[0]!.places[0];
    expect([
      to(issue('broken_link', 'menu:main:de', { at: { kind: 'menu', id: 'main', locale: 'de' }, to: '/x', label: 'X' })),
      to(issue('duplicate_path', 'page:a', { at: { kind: 'page', id: 'a', title: 'About' }, path: '/a' })),
      to(issue('image_missing', 'entry:n', { at: { kind: 'entry', id: 'n', title: 'News', type: 'article' }, file: '/media/a.jpg' })),
      to(issue('image_missing', 'entry:c', { at: { kind: 'entry', id: 'c', title: 'Cut & dry', type: 'price' }, file: '/media/a.jpg' })),
      to(issue('icon_missing', 'settings.icon')), to(issue('no_home', 'pages')),
    ]).toEqual([
      { name: 'Menu: At the top', to: '#/s/demo/menus/main/de' }, { name: 'About', to: '#/s/demo/pages/a' }, { name: 'News', to: '#/s/demo/blog/edit/n' }, { name: 'Cut & dry', to: '#/s/demo/items/price?find=Cut%20%26%20dry' },
      { name: 'Settings', to: '#/s/demo/settings/name' }, { name: 'Pages', to: '#/s/demo/pages' },
    ]);
  });
});
