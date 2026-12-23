// Fallback faces match the web fonts' widths per weight, so text does not reflow (layout shift) when the fonts swap in.
import { describe, expect, it } from 'vitest';
import { fontCatalog, fontInfo, fontPlan } from '../src/core/fonts.js';
import { defaultTokens } from '../src/core/tokens.js';

const faces = (css: string, family: string) => css.match(new RegExp(`@font-face\\{font-family:"${family}";[^}]*\\}`, 'g')) ?? [];

describe('font fallbacks', () => {
  it('every non-handwriting catalog font has line metrics and a width for each weight', () => {
    for (const f of fontCatalog()) {
      if (f.category === 'handwriting') continue;
      const m = fontInfo(f.id)!.metrics!;
      expect(m.unitsPerEm, f.id).toBeGreaterThan(0);
      for (const w of f.weights) expect(m.widths?.[w], `${f.id} ${w}`).toBeGreaterThan(0.3);
    }
  });

  it('emits one size-adjusted fallback face per loaded weight, with the bold local face from 600 up', () => {
    const t = defaultTokens();
    t.fonts = { heading: { family: 'playfair-display', weight: 500 }, body: { family: 'inter', weight: 400 }, accent: { family: 'great-vibes', weight: 400 } };
    const { css } = fontPlan(t);
    const inter = faces(css, 'Inter Fallback');
    expect(inter).toHaveLength(2);
    expect(inter[0]).toContain('font-weight:400;src:local("Arial")');
    expect(inter[1]).toContain('font-weight:700;src:local("Arial Bold")');
    // Inter is wider than Arial: the fallback is scaled up and its line metrics scaled down by the same factor.
    const scale = Number(/size-adjust:([\d.]+)%/.exec(inter[0]!)![1]) / 100;
    expect(scale).toBeGreaterThan(1.03);
    expect(scale).toBeLessThan(1.12);
    const ascent = Number(/ascent-override:([\d.]+)%/.exec(inter[0]!)![1]) / 100;
    const m = fontInfo('inter')!.metrics!;
    expect(ascent * scale).toBeCloseTo(m.ascent / m.unitsPerEm, 3);
    const playfair = faces(css, 'Playfair Display Fallback');
    expect(playfair).toHaveLength(1);
    expect(playfair[0]).toContain('font-weight:500;src:local("Times New Roman")');
    expect(playfair[0]).toContain('size-adjust:');
    expect(faces(css, 'Great Vibes Fallback')).toHaveLength(0);
  });
});
