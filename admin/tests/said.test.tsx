// Sentences that change with who did something, how many there are, and the language of the admin.
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { I18nCtx, makeFmt, translate } from '../src/i18n';
import { makeSession, SessionCtx } from '../src/lib/session';
import { rowOf, typedList, upper } from '../src/lib/langs';
import { useSaid } from '../src/ui/parts';

afterEach(cleanup);
function said(who: { id?: string; name: string } | undefined, lang = 'en') {
  const Line = () => <p>{useSaid()('panel.last', who, { when: 'yesterday' })}</p>;
  const session = makeSession({ id: 'per_me', name: 'Sam', scopes: ['publish'], site: 'demo' }, [], () => {});
  const { container } = render(<I18nCtx.Provider value={{ lang, setLang: () => {}, t: (k, v) => translate(lang, k, v), fmt: makeFmt(lang) }}><SessionCtx.Provider value={session}><Line /></SessionCtx.Provider></I18nCtx.Provider>);
  return container.textContent;
}
it('says "you" to yourself, the name of somebody else, and no name where none is known', () => {
  expect(said({ id: 'per_me', name: 'Sam' })).toBe('You last published yesterday');
  expect(said({ id: 'per_dana', name: 'Dana' })).toBe('Last published yesterday by Dana');
  expect(said(undefined)).toBe('Last published yesterday');
});
it('writes a list, a size and a day as the language does', () => {
  expect(translate('ja', 'forms.on', { pages: ['A', 'B'] })).toContain('A、B');
  expect([rowOf(['9–12', '14–18'], 'zh'), rowOf(['9–12', '14–18'], 'es')]).toEqual(['9–12、14–18', '9–12, 14–18']);
  expect(makeFmt('fr').bytes(31 * 1024)).toMatch(/^31\s?ko$/);
  expect(makeFmt('en').weekday('2026-12-26', '10:30').replace(/\s/g, ' ')).toBe('Sat, Dec 26, 10:30 AM');
  expect(upper('español', 'es')).toBe('Español');
});
it('takes commas from every keyboard', () => {
  expect(typedList('a@example.com，b@example.com、c@example.com;\nd@example.com')).toHaveLength(4);
});
