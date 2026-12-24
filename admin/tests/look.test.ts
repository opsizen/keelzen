// The small copy of the design maths in the admin says the same as the server: custom properties, contrast and the files of the fonts.
import { describe, expect, it } from 'vitest';
import { facesOf, faultsOf, lookCss, meet, patchOfLook, repaired, spaceOf, type Font, type Tokens } from '../src/lib/look';
import { fontCatalog } from '../../src/core/fonts';
import { checkContrast, defaultTokens, PRESETS, tokensCss } from '../../src/core/tokens';

const FONTS = fontCatalog() as unknown as Font[];
const OWN: Font = { id: 'brand', family: 'Brand', category: 'serif', weights: [400, 700], site: true, files: [{ file: 'ab12', weight: [100, 900], style: 'normal', bytes: 1000, unicodeRange: 'U+0000-00FF' }] };
const tokens = (preset: string) => defaultTokens(preset) as unknown as Tokens;

describe('the look of a site in the browser', () => {
  it.each(PRESETS.map((p) => p.id))('preset %s: the same properties and the same faults', (id) => {
    const t = tokens(id);
    const props = (css: string) => Object.fromEntries([...css.matchAll(/(--kz-[\w-]+):([^;}]+)/g)].map((m) => [m[1], m[2]]));
    // The server also names a stand-in of the same size for the moment until the font has come.
    const server = props(tokensCss(t as never).replace(/"[^"]+ Fallback",/g, ''));
    const mine = props(lookCss(t, FONTS));
    expect(Object.keys(mine).length).toBeGreaterThan(40);
    for (const [k, v] of Object.entries(mine)) expect([k, v]).toEqual([k, server[k]]);
    const dull = { ...t, colors: { ...t.colors, muted: '#c8c8c8', 'primary-ink': t.colors.primary!, 'surface-dark': '#8a8a8a' } } as Tokens;
    for (const x of [t, dull]) expect(faultsOf(x.colors).map((f) => [f.role, f.ratio, f.to])).toEqual(checkContrast(x as never).map((f) => [f.suggestion.role, f.ratio, f.suggestion.color]));
    expect(faultsOf(dull.colors).length).toBeGreaterThan(3);
    expect(checkContrast({ ...dull, colors: repaired(dull.colors) } as never)).toEqual([]);
  });

  it('knows the spaces of a new site', () => { expect(spaceOf('normal')).toEqual(tokens('slate').space); });

  it('files of the site come by name, and are left to the page', () => {
    expect(facesOf(OWN)).toEqual([{ family: 'Brand', src: '/_kz/site/brand.ab12.woff2', weight: '100 900', style: 'normal', range: 'U+0000-00FF' }]);
    const t = tokens('luxe');
    t.fonts.heading = { family: 'brand' };
    expect(lookCss(t, [...FONTS, OWN])).toContain('--kz-ff-heading:"Brand",Georgia');
  });

  it('only what changed is sent, and two people clash only at the same place', () => {
    const was = { colors: { ink: '#000000', muted: '#777777' }, fonts: { body: { family: 'inter' }, accent: { family: 'x' } } };
    const now = { colors: { ink: '#111111', muted: '#777777' }, fonts: { body: { family: 'inter' } } };
    expect(patchOfLook(now, was)).toEqual({ colors: { ink: '#111111' }, fonts: { accent: null } });
    expect([meet({ colors: { ink: '#1' } }, { colors: { muted: '#2' } }), meet({ colors: { ink: '#1' } }, { colors: { ink: '#1' } }), meet({ colors: { ink: '#1' } }, { colors: { ink: '#2' } })]).toEqual([false, false, true]);
  });
});
