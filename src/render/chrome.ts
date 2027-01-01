// Page chrome from site settings + menus: announcement bar, sticky header (submenus and the <details> menu of phones work without JS), footer,
// and the fixed bottom dock on phones (call + main action, ≥ 44 px targets).
import { escAttr, escHtml } from '../core/util.js';
import { icon, socialIcon } from '../core/icons.js';
import { mediaItem } from '../core/media.js';
import { logoElement } from '../core/scripts.js';
import { onPage as t, otherTexts, pick } from '../i18n/index.js';
import type { Localized, MenuItem, Settings } from '../core/schema.js';
import { menuLinks, type UrlTable } from '../core/urls.js';
import { addressLine, hoursHtml, imgHtml, languagesHtml, phoneHtml, telHref, type RenderCtx } from './expand.js';
import { headerSearchHtml } from './search.js';

/** A menu item as a link; in the header it is marked when it leads to the page that is shown. A heading is an <a> without href, with the attributes `heading`. */
function itemLink(ctx: RenderCtx, it: MenuItem, mark = false, heading = ''): string {
  const href = it.href && ctx.table.hrefOn(it.href, ctx.locale);
  return `<a${href ? ` href="${escAttr(href)}"${mark && ctx.route && href === ctx.table.href(ctx.route.path) ? ' aria-current="page"' : ''}` : heading}>${escHtml(it.label)}</a>`;
}

/** Menu items as <li>, each with its sub-items in a list of its own; `sub`: class of the items that have some. */
const itemList = (ctx: RenderCtx, items: MenuItem[], mark = false, sub = ''): string => items.map((it) => (it.children?.length
  ? `<li${sub && ` class="${sub}"`}>${itemLink(ctx, it, mark)}<ul>${itemList(ctx, it.children, mark)}</ul></li>`
  : `<li>${itemLink(ctx, it, mark)}</li>`)).join('');

/** The menu in the language of the page, else that of the main language, whose links lead to the translations then (UrlTable.hrefIn). */
export function menuFor(ctx: RenderCtx, name: string): MenuItem[] {
  const { data: { menus, settings }, table, locale } = ctx, own = menus.get(`${name}:${locale}`);
  if (own) return own;
  const main = menus.get(`${name}:${settings.defaultLocale}`) ?? [], several = table.inSeveral(menuLinks(main));
  const translated = (items: MenuItem[]): MenuItem[] => items.map((it) => ({
    ...it, ...(it.href ? { href: table.hrefIn(it.href, locale, { several }) } : {}), ...(it.children ? { children: translated(it.children) } : {}),
  }));
  return translated(main);
}

/** A link of the settings on this page: there is one for all languages, and a text for each. `shown`: the one that this page has. */
const settingsLink = (ctx: RenderCtx, href: string, text: Localized, shown: string): string =>
  escAttr(ctx.table.hrefIn(href, ctx.locale, { texts: otherTexts(text, shown, ctx.data.settings) }));

export function announcementHtml(ctx: RenderCtx): string {
  const a = ctx.data.settings.announcement;
  if (!a) return '';
  if (a.until && Date.parse(a.until) <= ctx.now.getTime()) return '';
  const text = pick(a.text, ctx.locale, ctx.data.settings);
  if (!text) return '';
  const until = a.until ? ` data-until="${escAttr(a.until)}"` : '';
  return `<div class="kz-announce"${until}>${a.href ? `<a href="${settingsLink(ctx, a.href, a.text, text)}">${escHtml(text)}</a>` : escHtml(text)}</div>`;
}

/** The home page in a language, else that of the main one: where the logo leads. */
export const homeHref = (s: Settings, table: UrlTable, locale: string): string => table.href(locale !== s.defaultLocale && table.route(`/${locale}`) ? `/${locale}` : '/');

function brand(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  const tagline = pick(s.tagline, ctx.locale, s);
  let inner: string, label = '';
  if (s.logo.src) {
    const saved = ctx.imgSeen;
    inner = imgHtml(ctx, [{ name: 'src', value: s.logo.src }, { name: 'alt', value: s.logo.alt ?? s.name }, { name: 'sizes', value: '160px' }, { name: 'data-kz-priority', value: 'high' }]);
    ctx.imgSeen = saved; // the logo does not take the "first image" slot of the page content
    const element = logoElement(ctx.data);
    if (element) {
      // The script may put something else in place of the picture: the shape stays on the element, and the name on the link.
      const item = mediaItem(ctx.data, s.logo.src);
      inner = `<${element} class="kzh-logo"${item?.width && item.height ? ` style="--kz-logo:${item.width}/${item.height}"` : ''}>${inner}</${element}>`;
      label = ` aria-label="${escAttr(s.logo.alt || s.name)}"`;
    }
  } else inner = `<span>${escHtml(s.logo.text ?? s.name)}${tagline ? `<small>${escHtml(tagline)}</small>` : ''}</span>`;
  return `<a class="kzh-brand" href="${escAttr(homeHref(s, ctx.table, ctx.locale))}"${label}>${inner}</a>`;
}

/** The first of these buttons that has a text for this page: as in the admin, there is none without a text. */
function button(ctx: RenderCtx, cls: string, ...from: Settings['header']['cta'][]): string {
  for (const x of from) {
    const label = pick(x?.label, ctx.locale, ctx.data.settings);
    if (label) return `<a class="kz-btn primary${cls}" href="${settingsLink(ctx, x!.href, x!.label, label)}">${x!.icon ? icon(x!.icon) : ''}${escHtml(label)}</a>`;
  }
  return '';
}

export function headerHtml(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  const L = ctx.locale;
  const items = menuFor(ctx, s.header.menu);
  const cta = button(ctx, s.header.ctaOnMobile === false ? ' hide-m' : '', s.header.cta);
  const phone = s.business.phone ? `<a class="kz-btn ghost hide-t" href="${telHref(s.business.phone)}">${icon('phone')}${phoneHtml(ctx)}</a>` : '';
  const langs = languagesHtml(ctx, 'kzh-nav');
  const search = s.header.search ? headerSearchHtml(ctx, s.header.search) : '';
  // A submenu opens while its item is hovered or has the focus, so a heading must be able to get the focus. The menu stands at the right
  // of the header: where fewer than three things follow an item, its submenu could be wider than the space there and grows to the left
  // (kzh-end). A phone number and a search field are as wide as two.
  const after = (search ? 2 : 0) + (langs ? 1 : 0) + (phone ? 2 : 0) + (cta ? 1 : 0);
  const navItems = items.map((it, i) => (it.children?.length
    ? `<li class="kzh-sub${items.length - 1 - i + after < 3 ? ' kzh-end' : ''}">${itemLink(ctx, it, true, ' role="button" tabindex="0"')}<ul>${itemList(ctx, it.children, true)}</ul></li>`
    : `<li>${itemLink(ctx, it, true)}</li>`)).join('');
  const nav = items.length ? `<nav aria-label="${escAttr(t(L, 'main_menu'))}"><ul class="kzh-nav">${navItems}</ul></nav>` : '';
  const mobile = items.length
    ? `<details class="kzh-menu"><summary aria-label="${escAttr(t(L, 'menu'))}">${icon('menu')}</summary><nav aria-label="${escAttr(t(L, 'menu'))}"><ul>${itemList(ctx, items, true, 'kzh-sub')}</ul></nav></details>`
    : '';
  // Beside a search the menu icon stands for itself: on a phone the button before them gives way when there is no room (css.ts). What shows nothing at a width is
  // not there, or the search would stand a gap away from the end.
  const beside = langs + phone + cta, hidden = !cta ? ' hide-t' : s.header.ctaOnMobile === false ? ' hide-m' : '';
  const end = search ? `${search}${beside && `<div class="kzh-cta${hidden}">${beside}</div>`}${mobile}` : `<div class="kzh-cta">${beside}${mobile}</div>`;
  return `<header class="kzh${s.header.sticky ? ' sticky' : ''}"><div class="kz-container kzh-in">${brand(ctx)}${nav}${end}</div></header>`;
}

export function footerHtml(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  const L = ctx.locale;
  const b = s.business;
  const menu = menuFor(ctx, s.footer.menu);
  const groups = menu.filter((it) => it.children?.length);
  const items = menu.filter((it) => !it.children?.length);
  const about = pick(s.footer.text, L, s) || pick(s.description, L, s);
  const social = (b.sameAs ?? []).map((u) => {
    const si = socialIcon(u);
    return `<a href="${escAttr(u)}" rel="noopener" aria-label="${escAttr(si.label)}" title="${escAttr(si.label)}">${icon(si.icon)}</a>`;
  }).join('');
  const contact: string[] = [];
  const addr = addressLine(ctx);
  if (addr) contact.push(`<li>${escHtml(addr)}</li>`);
  if (b.phone) contact.push(`<li><a href="${telHref(b.phone)}">${phoneHtml(ctx)}</a></li>`);
  if (b.email) contact.push(`<li><a href="mailto:${escAttr(b.email)}">${escHtml(b.email)}</a></li>`);
  const hours = hoursHtml(ctx);
  const cols = [
    `<div><h2>${escHtml(s.name)}</h2>${about ? `<p>${escHtml(about)}</p>` : ''}${social ? `<div class="kzf-social" aria-label="${escAttr(t(L, 'follow_us'))}">${social}</div>` : ''}</div>`,
    ...groups.map((it) => `<div><h2>${it.href ? itemLink(ctx, it) : escHtml(it.label)}</h2><ul>${itemList(ctx, it.children!)}</ul></div>`),
    contact.length || items.length ? `<div>${contact.length ? `<h2>${escHtml(t(L, 'contact'))}</h2>` : ''}<ul>${contact.join('')}${itemList(ctx, items)}</ul></div>` : '',
    hours ? `<div><h2>${escHtml(t(L, 'hours'))}</h2>${hours}</div>` : '',
  ].filter(Boolean);
  const year = ctx.now.getUTCFullYear();
  const note = s.footer.note === undefined ? t(L, 'rights', { year, name: s.name }) : pick(s.footer.note, L, s).replaceAll('{year}', String(year)).trim();
  const bottom = (note && `<span>${escHtml(note)}</span>`) + languagesHtml(ctx, 'kz-chips');
  // Side by side as long as there is room. Four and five columns break into rows where the last one would not stand alone (css.ts).
  const shape = !groups.length ? '' : ' kzf-cols' + (cols.length > 5 ? ' kzf-many' : cols.length > 3 ? ` kzf-${cols.length}` : '');
  return `<footer class="kzf"><div class="kz-container"><div class="kzf-grid${shape}">${cols.join('')}</div>${bottom && `<div class="kzf-bottom">${bottom}</div>`}</div></footer>`;
}

export function dockHtml(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  if (!s.dock.enabled) return '';
  const L = ctx.locale;
  const btns: string[] = [];
  if (s.dock.call && s.business.phone) btns.push(`<a class="kz-btn ghost" href="${telHref(s.business.phone)}">${icon('phone')}${escHtml(t(L, 'call'))}</a>`);
  const main = button(ctx, '', s.dock.cta, s.header.cta);
  if (main) btns.push(main);
  return btns.length ? `<div class="kz-dock">${btns.join('')}</div>` : '';
}
