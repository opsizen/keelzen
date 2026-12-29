// Pages of the platform itself, which no site styles: the first-run setup, the approval of an app that asks for access (oauth.ts),
// /admin on a server without the built admin, and what visitors see before the first publish. All but the last wear the icon and the
// colours of the admin (admin/src/styles/tokens.css, the light ones). They need no other file: the CSP allows them none.
import type { Context } from 'hono';
import { escAttr, escHtml } from '../core/util.js';
import { langTag, systemFonts, t, textLocale, uiLocale } from '../i18n/index.js';
import { isTraditional } from '../i18n/languages.js';

/** The icon of Keelzen, the same as admin/public/icon.svg. */
export const PLATFORM_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 64 64" role="img" aria-label="Keelzen"><path fill="#0B1E2D" d="M0 32V12A12 12 0 0 1 12 0H52A12 12 0 0 1 64 12V32Z"/><path fill="#D9482B" d="M0 32H64V52A12 12 0 0 1 52 64H12A12 12 0 0 1 0 52Z"/><path fill="#F7F4EE" d="M12 8H24V18A41.92 41.92 0 0 0 40 8H53A36.08 36.08 0 0 1 20 29.5H12ZM12 56H24V46A41.92 41.92 0 0 1 40 56H53A36.08 36.08 0 0 0 20 34.5H12Z"/></svg>';
const ICON_URL = `data:image/svg+xml,${encodeURIComponent(PLATFORM_ICON)}`;

const css = (lang: string) => `*{box-sizing:border-box}
body{margin:0;padding:2.5rem 1rem;background:#f6f3ec;color:#0b1e2d;font:16px/1.6 ${systemFonts(lang)}}
main{max-width:38rem;margin:0 auto;padding:1.75rem;background:#fff;border:1px solid #e7e1d5;border-radius:14px;overflow-wrap:anywhere}
.brand{display:flex;align-items:center;gap:.6rem;font-size:1.25rem;font-weight:700}
h1{margin:1.25rem 0 .5rem;font-size:1.5rem;line-height:1.25}
a{color:inherit}
label{display:grid;gap:.3rem;margin:1rem 0;font-weight:600}
small{color:#5d6b77;font-weight:400}
summary{margin:1rem 0;cursor:pointer;text-decoration:underline}
input,select{width:100%;font:inherit;font-weight:400;color:inherit;padding:.55rem .7rem;border:1px solid #cbc4b5;border-radius:6px;background:#fff}
.en{display:none}
select:has([data-en]:checked)+.en{display:block}
button{font:inherit;font-weight:600;padding:.6rem 1.2rem;border:0;border-radius:6px;background:#0b1e2d;color:#fff;cursor:pointer}
button:hover{background:#34475a}
.quiet{border:1px solid #cbc4b5;background:#fff;color:#0b1e2d}
.quiet:hover{background:#faf8f3}
.buttons{display:flex;flex-wrap:wrap;gap:.6rem}
dl{display:grid;grid-template-columns:auto 1fr;gap:.35rem 1rem;margin:1rem 0;padding:.8rem 1rem;background:#faf8f3;border-radius:6px}
dt{color:#5d6b77}
dd{margin:0}
fieldset{margin:1.25rem 0 0;padding:0;border:0}
legend{padding:0;font-weight:600}
.choice{display:flex;align-items:flex-start;gap:.7rem;margin:.6rem 0;padding:.7rem .8rem;border:1px solid #cbc4b5;border-radius:6px;font-weight:400;cursor:pointer}
.choice:has(:checked){border-color:#0b1e2d;background:#faf8f3}
.choice input{flex:none;width:1.1rem;height:1.1rem;margin:.25rem 0 0;accent-color:#0b1e2d}
.choice small{display:block}
@media (max-width:30rem){dl{grid-template-columns:1fr;gap:0}dd+dt{margin-top:.5rem}}
.langs{margin:1.5rem 0 0;font-size:.875rem}
.vh{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);border:0}
:focus-visible{outline:2px solid #0b1e2d;outline-offset:2px}
.err{padding:.6rem .8rem;border-radius:6px;background:#fdeae7;color:#b42318}
code,pre{background:#faf8f3;border-radius:6px}
code{padding:.1rem .35rem}
pre{margin:.5rem 0 1rem;padding:.8rem 1rem;white-space:pre-wrap}${BREAKS[lang] ?? ''}`;
/**
 * Where a language breaks its lines. German and Norwegian join words to long ones, which a phone has no room for; what somebody may compare
 * or copy, such as the address that an access goes to, gets no hyphen that is not part of it. Japanese headings break between phrases.
 */
const COMPOUNDS = '\nmain{hyphens:auto;hyphenate-limit-chars:12 4 4}code,pre,dd,a,strong,button,.err{hyphens:manual}';
const BREAKS: Record<string, string> = { de: COMPOUNDS, nb: COMPOUNDS, ja: '\nmain{line-break:strict}h1,legend,button{word-break:auto-phrase}' };

/** The languages that the browser names, the best first. */
export const acceptedLanguages = (c: Context): string[] => (c.req.header('accept-language') ?? '').split(',').map((x) => { const [tag, q] = x.trim().split(/\s*;\s*q=/); return { tag: tag!, q: q === undefined ? 1 : Number(q) || 0 }; }).filter((x) => x.q > 0).sort((a, b) => b.q - a.q).map((x) => x.tag);
/**
 * The language of such a page: the one that the link asks for (`wish`), else the first of the browser's that Keelzen speaks. A browser
 * names a language again without its place, "zh-TW,zh": that is no wish for the simplified characters which "zh" alone stands for.
 */
export function pageLocale(c: Context, wish?: string): string {
  const accepted = acceptedLanguages(c);
  const traditional = accepted.some(isTraditional);
  for (const tag of [...(wish ?? '').split(' '), ...accepted.filter((x) => !(traditional && x.toLowerCase() === 'zh'))]) {
    const id = uiLocale(tag);
    if (id) return id;
  }
  return 'en';
}

/** `body` is HTML; the caller escapes what comes from outside. */
export function platformPage(title: string, body: string, lang = 'en'): string {
  return `<!doctype html><html lang="${langTag(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(title)}</title>
<link rel="icon" href="${ICON_URL}" type="image/svg+xml">
<style>${css(lang)}</style></head>
<body><main><div class="brand"><img src="${ICON_URL}" alt="" width="36" height="36">Keelzen</div>
${body}</main></body></html>`;
}

/** For the buyers of a website (http/shop.ts): the same plain page with the name of the website, which is all that they know. `body` is HTML; the caller escapes what comes from outside. */
export function shopPage(title: string, body: string, lang: string, site: string): string {
  return `<!doctype html><html lang="${escAttr(textLocale(lang))}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escHtml(`${title} | ${site}`)}</title>
<style>${css(uiLocale(lang) ?? 'en')}
.price{margin:.25rem 0;font-size:1.75rem;font-weight:700}
h2{margin:2rem 0 .5rem;font-size:1.2rem}
h3{margin:1.5rem 0 0;font-size:1rem}
h3+p{margin:0 0 .5rem}
.button{display:inline-block;padding:.6rem 1.2rem;border-radius:6px;background:#0b1e2d;color:#fff;font-weight:600;text-decoration:none}
.note{margin:1rem 0 0;padding:.6rem .8rem;border-radius:6px;background:#fff4d6}</style></head>
<body><main><div class="brand">${escHtml(site)}</div>
${body}</main></body></html>`;
}

/** For visitors of a site that was never published. It says nothing about the site, whose name and texts are still a draft. */
export function unpublishedPage(locale: string): string {
  const text = escHtml(t(locale, 'unpublished'));
  return `<!doctype html><html lang="${escAttr(textLocale(locale))}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${text}</title>
<style>body{display:grid;place-content:center;min-height:100vh;margin:0;padding:1rem;text-align:center;font:1.25rem/1.5 ${systemFonts(locale)};color:#1f2937;background:#fff}h1{margin:0;font-size:inherit;font-weight:500}</style></head>
<body><main><h1>${text}</h1></main></body></html>`;
}
