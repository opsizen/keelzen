// Design commands: tokens (colors, fonts, sizes, radius), presets, site stylesheet, components, catalogs (icons, classes).
import { z } from 'zod';
import { define, o } from './registry.js';
import { TokensSchema, idStr } from '../core/schema.js';
import { PRESETS, checkContrast } from '../core/tokens.js';
import { fontCatalog, fontInfo } from '../core/fonts.js';
import { iconNames } from '../core/icons.js';
import { classesIn, cssProblem, cssWarnings, knownClasses } from '../core/css.js';
import { fragmentProblems } from '../core/html/safe.js';
import { fail } from '../core/errors.js';
import { mergePatch } from '../core/util.js';

define({
  name: 'tokens.get', title: 'Read design tokens', scope: 'read',
  description: 'Colors (14 roles), fonts (heading/body/accent), fluid font sizes, spacing, radius, shapes, shadows, layout. Plus contrast issues.',
  input: o({}),
  run: (ctx) => {
    const t = ctx.site.tokens();
    return { tokens: t, contrast: checkContrast(t) };
  },
});

define({
  name: 'tokens.update', title: 'Change design tokens', scope: 'design', write: true,
  description: 'JSON merge patch on tokens. Changing a token restyles the whole site. Font families must come from fonts.list; fonts.upload adds one to the site. Returns contrast issues (fix them unless the owner accepted).',
  input: o({ patch: z.record(z.string(), z.unknown()) }),
  example: { patch: { colors: { primary: '#8a6624', accent: '#c4953a', 'surface-alt': '#f8f2e9' }, fonts: { heading: { family: 'playfair-display', weight: 600 } } } },
  run(ctx, input) {
    const next = TokensSchema.parse(mergePatch(ctx.site.tokens(), input.patch));
    const own = ctx.site.fonts();
    for (const role of ['heading', 'body', 'accent'] as const) {
      const f = next.fonts[role];
      if (f && !fontInfo(f.family) && !own.has(f.family)) fail('font_unknown', `Font "${f.family}" is not available.`, `Pick one of: ${[...fontCatalog().map((x) => x.id), ...own.keys()].join(', ')}. Or add its files to the site with fonts.upload.`, `patch.fonts.${role}.family`);
    }
    ctx.site.setTokens(ctx.actor.name, next);
    return { tokens: next, contrast: checkContrast(next) };
  },
});

define({
  name: 'tokens.presets', title: 'List color presets', scope: 'read',
  input: o({}),
  run: () => ({ presets: PRESETS.map((p) => ({ id: p.id, name: p.name, note: p.note, colors: p.colors, fonts: p.fonts })) }),
});

define({
  name: 'tokens.applyPreset', title: 'Apply a color preset', scope: 'design', write: true,
  description: 'Replaces all colors (and fonts when the preset defines them). Other tokens stay.',
  input: o({ preset: z.enum(PRESETS.map((p) => p.id) as [string, ...string[]]) }),
  example: { preset: 'forest' },
  run(ctx, input) {
    const p = PRESETS.find((x) => x.id === input.preset)!;
    const cur = ctx.site.tokens();
    const next = TokensSchema.parse({ ...cur, preset: p.id, colors: { ...p.colors }, ...(p.fonts ? { fonts: structuredClone(p.fonts) } : {}) });
    ctx.site.setTokens(ctx.actor.name, next);
    return { tokens: next, contrast: checkContrast(next) };
  },
});

define({
  name: 'icons.list', title: 'Find icon names', scope: 'read',
  description: 'Lucide icon names for <kz-icon name="…">. Search by part of the name ("phone", "calendar", "sparkle").',
  input: o({ q: z.string().max(40).optional(), limit: z.number().int().min(1).max(500).default(100) }),
  example: { q: 'calendar' },
  run: (_ctx, input) => ({ icons: iconNames(input.q, input.limit) }),
});

define({
  name: 'classes.list', title: 'List CSS classes', scope: 'read',
  description: 'Classes defined by the platform (kz-* primitives and token utilities) and by the site stylesheet.',
  input: o({ q: z.string().max(40).optional() }),
  run(ctx, input) {
    const site = classesIn(ctx.site.settings().css ?? '');
    const all = [...new Set([...knownClasses(), ...site])].sort();
    const q = input.q?.toLowerCase();
    return { platform: [...knownClasses()].filter((c) => !q || c.includes(q)).sort(), site: [...site].filter((c) => !q || c.includes(q)).sort(), total: all.length };
  },
});

define({
  name: 'theme.getCss', title: 'Read the site stylesheet', scope: 'read',
  input: o({}),
  run: (ctx) => ({ css: ctx.site.settings().css ?? '' }),
});

define({
  name: 'theme.setCss', title: 'Replace the site stylesheet', scope: 'design', write: true,
  description: 'Site-specific CSS appended after the platform CSS (inlined, so keep it small). Use var(--kz-*) tokens, not raw colors. No @import. Pictures come from the media of the site, with or without quotes: url("/media/a.jpg"), image-set("/media/a.webp" 1x); other addresses are refused. Sections then use these classes. Give them names of your own: a rule on a platform modifier alone, like .top{…}, also changes every .kz-split.top, and warnings names it.',
  input: o({ css: z.string().max(200_000) }),
  example: { css: '.photo-ring{border:3px solid var(--kz-accent);border-radius:50%}' },
  run(ctx, input) {
    const why = cssProblem(input.css);
    if (why) fail('unsafe_css', `The stylesheet ${why}.`, 'Remove that part. Colors come from token variables, pictures from the media of the site: media.upload, then url("/media/a.jpg").', 'css');
    const s = ctx.site.settings();
    ctx.site.setSettings(ctx.actor.name, { ...s, css: input.css });
    return { bytes: input.css.length, classes: [...classesIn(input.css)].sort(), warnings: cssWarnings(input.css) };
  },
});

define({
  name: 'components.list', title: 'List components', scope: 'read',
  description: 'Reusable HTML fragments placed with <kz-component name="…">, used as entry cards (types.card) and entry page templates (types.template).',
  input: o({}),
  run: (ctx) => ({ components: [...ctx.site.components()].map(([name, c]) => ({ name, description: c.description, bytes: c.html.length })) }),
});

define({
  name: 'components.get', title: 'Read a component', scope: 'read',
  input: o({ name: idStr }),
  run(ctx, input) {
    const c = ctx.site.components().get(input.name);
    if (!c) fail('component_not_found', `No component "${input.name}".`, 'List components with components.list.', 'name');
    return { name: input.name, ...c };
  },
});

define({
  name: 'components.set', title: 'Create or replace a component', scope: 'design', write: true,
  description: 'HTML fragment (no single-root rule). Same safety rules as sections: no scripts, no style=, no on* handlers. All languages share it: a link to a page in the main language leads to its translation in the language that is shown, unless the link has hreflang or the component links to that page in another language too.',
  input: o({ name: idStr, html: z.string().min(1).max(200_000), description: z.string().max(300).optional() }),
  example: { name: 'service-card', html: '<kz-link class="kz-card"><kz-field name="photo"></kz-field><h3><kz-field name="title"></kz-field></h3><p class="c-accent fw-700"><kz-field name="price"></kz-field></p></kz-link>', description: 'Card for service entries' },
  run(ctx, input) {
    const problems = fragmentProblems(input.html);
    if (problems.length) fail('unsafe_html', `Component HTML is not allowed: ${problems[0]!.message}`, problems[0]!.fix, 'html', problems);
    ctx.site.putComponent(ctx.actor.name, input.name, { html: input.html, ...(input.description ? { description: input.description } : {}) });
    return { name: input.name, bytes: input.html.length };
  },
});

define({
  name: 'components.delete', title: 'Delete a component', scope: 'design', write: true,
  input: o({ name: idStr }),
  run(ctx, input) {
    ctx.site.deleteComponent(ctx.actor.name, input.name);
    return { deleted: input.name };
  },
});
