// <kz-slot name="search">: visitors search the website. The browser searches, in an index of the site (search-index.ts) and with a script of its own
// (search-js.ts), so that it works the same from a server and from a folder of files; both come only with a page that shows results.
import { getAttr } from '../core/html/ops.js';
import { icon } from '../core/icons.js';
import { sha256Hex } from '../core/sha256.js';
import type { SiteData } from '../core/site.js';
import { normPath } from '../core/urls.js';
import { escAttr, escHtml } from '../core/util.js';
import { onPage as t } from '../i18n/index.js';
import { SEARCH_JS_PATH } from './assets.js';
import type { RenderCtx } from './expand.js';

/** Address of the index of a language: another one after each publish, so that a browser can keep the file. */
export const searchPath = (d: SiteData, locale: string) => `/_kz/search/${locale}.${d.snapshotId === null ? 'draft' : sha256Hex([SEARCH_JS_PATH, d.snapshotId, d.at].join()).slice(0, 12)}.json`;

/** Where a search field leads that shows no results itself: to the page at `to`, also when it has moved, in the language of the reader if there is one. */
function resultsAt({ table, locale }: RenderCtx, to: string): string {
  const path = normPath(to), route = table.targetOf(path)?.route;
  return table.href((route && table.alternates(route).find((r) => r.locale === locale))?.path ?? route?.path ?? path);
}

function formHtml(ctx: RenderCtx, action: string, label = t(ctx.locale, 'search.label'), hint = label, more = ''): string {
  const n = (ctx.searchSeen = (ctx.searchSeen ?? 0) + 1), id = n === 1 ? 'kz-search' : `kz-search-${n}`;
  return `<form class="kz-search-form" role="search" action="${escAttr(action)}" method="get"${more}><label class="sr-only" for="${id}">${escHtml(label)}</label><input type="search" id="${id}" name="q" placeholder="${escAttr(hint)}" autocomplete="off" spellcheck="false" enterkeyhint="search" maxlength="100"><button type="submit" aria-label="${escAttr(t(ctx.locale, 'search.button'))}">${icon('search')}</button></form>`;
}

/**
 * The search of the header (settings.header.search). Without room it is an icon until it has the focus (css.ts). With a tabindex the focus stays inside when
 * somebody clicks the button in a browser that gives buttons none, like Safari; else the field would close before the click counts.
 */
export const headerSearchHtml = (ctx: RenderCtx, to: string): string => `<div class="kzh-find">${formHtml(ctx, resultsAt(ctx, to), undefined, t(ctx.locale, 'search.button'), ` tabindex="-1" aria-label="${escAttr(t(ctx.locale, 'search.label'))}"`)}</div>`;

/** The field with the results under it; with results="/path" the field alone, which leads to the page that has them. */
export function searchHtml(ctx: RenderCtx, el: any): string {
  const L = ctx.locale, to = getAttr(el, 'results'), label = getAttr(el, 'label') || undefined;
  if (to !== undefined) return formHtml(ctx, resultsAt(ctx, to), label);
  (ctx.js ??= new Set()).add(SEARCH_JS_PATH);
  const said = ['loading', 'found', 'partly', 'many', 'none', 'near', 'meant', 'failed'].map((x) => ` data-${x}="${escAttr(t(L, `search.${x}`))}"`).join('');
  return `<div class="kz-search" data-kz-search="${escAttr(searchPath(ctx.data, L))}">${formHtml(ctx, ctx.table.href(ctx.route?.path ?? normPath(ctx.pagePath)), label)}<noscript><p>${escHtml(t(L, 'search.no_script'))}</p></noscript><p class="kz-search-said" role="status"${said}></p><ol class="kz-search-list" hidden></ol>`
    + `<button class="kz-btn ghost kz-search-more" type="button" hidden>${escHtml(t(L, 'search.more'))}</button>`
    + '<template><li><a class="kz-search-title"></a><p class="kz-search-where"></p><p class="kz-search-text"></p></li></template></div>';
}
