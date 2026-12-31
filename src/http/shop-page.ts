// The pages of a purchase (shop.ts) in the look of the website: colours, fonts, sizes and corners from its design tokens, and its logo and icon. Not its stylesheet and no script: a rule
// that was written for other pages could hide a price or a button here, where somebody pays. Only what is published counts.
import { cssForStyleTag } from '../core/html/safe.js';
import { mediaItem, mediaSrc } from '../core/media.js';
import type { Tokens } from '../core/schema.js';
import { contactOf, LEGAL, legalPage, withSiteName } from '../core/shop-seller.js';
import { iconTags } from '../core/site-icon.js';
import type { SiteData } from '../core/site.js';
import { contrast, mix, readable } from '../core/tokens.js';
import { escAttr, escHtml } from '../core/util.js';
import { t } from '../i18n/access.js';
import { textLocale, uiLocale } from '../i18n/index.js';
import { homeHref } from '../render/chrome.js';
import { siteHeadCss, urlTableOf } from '../render/page.js';
import { BREAKS } from './platform-page.js';

type Pair = [text: string, ground: string];
/**
 * Every colour of a text on these pages with the ground that it stands on. The colours of the design stay as they are where they can be read; whoever pays has to be able to read
 * all of it, so the others move until they reach 4.5:1.
 */
export function shopPairs({ colors: c }: Pick<Tokens, 'colors'>): Record<'page' | 'muted' | 'box' | 'boxMuted' | 'err' | 'note' | 'button' | 'hover', Pair> {
  const on = (color: string, ground: string): Pair => [readable(color, ground, c.ink), ground];
  const button = on(c['primary-ink'], c.primary);
  // Away from the text, so that it stays as readable under the pointer.
  const hover = mix(c.primary, contrast(button[0], '#000000') > contrast(button[0], '#ffffff') ? '#000000' : '#ffffff', 0.2);
  return {
    page: on(c.ink, c.surface), muted: on(c.muted, c.surface), box: on(c.ink, c['surface-alt']), boxMuted: on(c.muted, c['surface-alt']),
    err: on(c.danger, mix(c.surface, c.danger, 0.1)), note: on(c.ink, mix(c.surface, c.warning, 0.16)), button, hover: [button[0], hover],
  };
}
/** The border of a field, which has to be seen: 3:1. */
export const fieldBorder = ({ colors: c }: Pick<Tokens, 'colors'>): string => readable(c.border, c.surface, c.ink, 3);
export const isDark = ({ colors: c }: Pick<Tokens, 'colors'>): boolean => contrast('#ffffff', c.surface) > contrast('#000000', c.surface);

const look = ([text, ground]: Pair) => `background:${ground};color:${text}`;
function css(tokens: Tokens, lang: string): string {
  const p = shopPairs(tokens);
  return `*{box-sizing:border-box}
:root{color-scheme:${isDark(tokens) ? 'dark' : 'light'}}
html{-webkit-text-size-adjust:100%}
body{margin:0;padding:clamp(1rem,5vw,2.5rem) 1rem;${look(p.page)};font:var(--kz-fw-body) var(--kz-fs-m)/1.6 var(--kz-ff-body);font-variant-numeric:var(--kz-nums,normal);-webkit-font-smoothing:antialiased}
main{max-width:40rem;margin:0 auto;padding:clamp(1.1rem,5vw,2rem);border:1px solid var(--kz-border);border-radius:min(var(--kz-r-card),1.5rem);overflow-wrap:anywhere}
.brand{font:var(--kz-fw-heading) var(--kz-fs-xl)/1.2 var(--kz-ff-heading)}
.brand a{display:block;width:fit-content;max-width:100%;text-decoration:none}
.brand img{display:block;max-width:100%;height:auto}
h1,h2,h3{font-family:var(--kz-ff-heading);font-weight:var(--kz-fw-heading);line-height:1.25}
h1{margin:1.25rem 0 .5rem;font-size:var(--kz-fs-2xl)}
h2{margin:2rem 0 .5rem;font-size:var(--kz-fs-xl)}
h3{margin:1.5rem 0 0;font-size:var(--kz-fs-l)}
h3+p{margin:0 0 .5rem}
a{color:inherit}
.price{margin:.25rem 0;font-size:var(--kz-fs-2xl);font-weight:700}
label{display:grid;gap:.3rem;margin:1rem 0;font-weight:700}
small{color:${p.muted[0]};font-size:var(--kz-fs-s);font-weight:var(--kz-fw-body)}
input{width:100%;padding:.6rem .8rem;border:1px solid ${fieldBorder(tokens)};border-radius:var(--kz-r-input);${look(p.page)};font:inherit;font-weight:var(--kz-fw-body)}
button,.button{display:inline-flex;align-items:center;justify-content:center;max-width:100%;min-height:3rem;padding:.4rem 1.375rem;border:2px solid transparent;border-radius:var(--kz-r-btn);${look(p.button)};font:700 .97rem/1.15 var(--kz-ff-body);text-align:center;text-decoration:none;cursor:pointer}
button:hover,.button:hover{${look(p.hover)}}
.code{display:flex;flex-wrap:wrap;align-items:end;gap:.5rem;margin:1rem 0}
.code label{flex:1 1 12rem;margin:0}
.second{border-color:${fieldBorder(tokens)};${look(p.box)}}
.second:hover{border-color:currentColor;${look(p.box)}}
:focus-visible{outline:3px solid var(--kz-primary-text);outline-offset:2px}
.err,.note,dl{border-radius:min(var(--kz-r-input),.875rem)}
.err,.note{margin:1rem 0 0;padding:.6rem .8rem}
.err{${look(p.err)}}
.note{${look(p.note)}}
dl{display:grid;grid-template-columns:auto 1fr;gap:.35rem 1rem;margin:1rem 0;padding:.8rem 1rem;${look(p.box)}}
dt{color:${p.boxMuted[0]}}
dd{margin:0}
code{padding:.1rem .35rem;border-radius:var(--kz-r-s);${look(p.box)}}
.legal{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem}
@media (max-width:30rem){dl{grid-template-columns:1fr;gap:0}dd+dt{margin-top:.5rem}}${BREAKS[lang] ?? ''}`;
}

/** Height of the logo in rem, that of the header of the website. */
const LOGO = 2.75;
/**
 * The logo without the script that may move it, else its text. A picture that is not in the library stays away: the address of the page can be the private link of an order, and no other host
 * may hear of it. The width comes from the shape of the picture and the height from the width, so a wide logo gets smaller on a phone and keeps its shape.
 */
function logoHtml(d: SiteData): string {
  const { name, logo } = d.settings, item = logo.src ? mediaItem(d, logo.src) : undefined;
  if (!item?.mime.startsWith('image/')) return escHtml(logo.text || name);
  const size = item.width && item.height ? ` width="${item.width}" height="${item.height}" style="width:${Math.round((LOGO * 1000 * item.width) / item.height) / 1000}rem"` : ` style="max-height:${LOGO}rem"`;
  return `<img src="${escAttr(mediaSrc(d, logo.src!))}" alt="${escAttr(logo.alt || name)}"${size}>`;
}

/** The links to the pages with privacy and terms, each by its title in the language of the buyer. In a new tab, so that nobody loses what is typed; nothing where none is published. */
export function legalLinks(d: SiteData, lang: string): string {
  const table = urlTableOf(d), pages = LEGAL.flatMap((which) => legalPage(d, table, which, lang) ?? []);
  return pages.length ? `<p class="legal">${pages.map((p) => `<a href="${escAttr(table.href(p.path))}" target="_blank" rel="noopener">${escHtml(p.title)}</a>`).join('')}</p>\n` : '';
}
function questionHtml(d: SiteData, lang: string): string {
  const c = contactOf(d.settings);
  return c ? `<p>${escHtml(t(lang, 'shop.question'))} <a href="${escAttr(c.href)}">${escHtml(c.text)}</a></p>\n` : '';
}

/** `d`: the published website. `body` is HTML; the caller escapes what comes from outside. `hasLegal`: legalLinks stand in it already, beside the button that pays. */
export function shopPage(title: string, body: string, lang: string, d: SiteData, { hasLegal = false } = {}): string {
  const home = escAttr(homeHref(d.settings, urlTableOf(d), lang));
  return `<!doctype html><html lang="${escAttr(textLocale(lang))}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escHtml(withSiteName(title, d.settings.name))}</title>
${[`<meta name="theme-color" content="${escAttr(d.tokens.colors.surface)}">`, ...iconTags(d)].join('\n')}
<style>${cssForStyleTag(siteHeadCss(d).head + css(d.tokens, uiLocale(lang) ?? 'en'))}</style></head>
<body><main><div class="brand"><a href="${home}">${logoHtml(d)}</a></div>
${body}
${questionHtml(d, lang)}${hasLegal ? '' : legalLinks(d, lang)}<p><a href="${home}">${escHtml(t(lang, 'shop.back'))}</a></p></main></body></html>`;
}
