// Page chrome from site settings + menus: announcement bar, sticky header (submenus and the <details> menu of phones work without JS), footer,
// and the fixed bottom dock on phones (call + main action, ≥ 44 px targets).
import { escAttr, escHtml } from '../core/util.js';
import { icon, socialIcon } from '../core/icons.js';
import { mediaItem } from '../core/media.js';
import { logoElement } from '../core/scripts.js';
import { pick, t } from '../i18n/index.js';
import type { MenuItem, Settings } from '../core/schema.js';
import { addressLine, hoursHtml, imgHtml, languagesHtml, telHref, type RenderCtx } from './expand.js';

/** A menu item as a link, marked when it leads to the page `here`. A heading is an <a> without href, with the attributes `heading`. */
const itemLink = (it: MenuItem, here?: string, heading = '') => `<a${it.href ? ` href="${escAttr(it.href)}"${it.href === here ? ' aria-current="page"' : ''}` : heading}>${escHtml(it.label)}</a>`;

/** Menu items as <li>, each with its sub-items in a list of its own; `sub`: class of the items that have some. */
const itemList = (items: MenuItem[], here?: string, sub = ''): string => items.map((it) => (it.children?.length
  ? `<li${sub && ` class="${sub}"`}>${itemLink(it, here)}<ul>${itemList(it.children, here)}</ul></li>`
  : `<li>${itemLink(it, here)}</li>`)).join('');

export function menuFor(ctx: RenderCtx, name: string): MenuItem[] {
  return ctx.data.menus.get(`${name}:${ctx.locale}`) ?? ctx.data.menus.get(`${name}:${ctx.data.settings.defaultLocale}`) ?? [];
}

export function announcementHtml(ctx: RenderCtx): string {
  const a = ctx.data.settings.announcement;
  if (!a) return '';
  if (a.until && Date.parse(a.until) <= ctx.now.getTime()) return '';
  const text = pick(a.text, ctx.locale, ctx.data.settings);
  if (!text) return '';
  const until = a.until ? ` data-until="${escAttr(a.until)}"` : '';
  return `<div class="kz-announce"${until}>${a.href ? `<a href="${escAttr(a.href)}">${escHtml(text)}</a>` : escHtml(text)}</div>`;
}

function brand(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  const href = ctx.locale !== s.defaultLocale && ctx.table.route(`/${ctx.locale}`) ? `/${ctx.locale}` : '/';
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
  return `<a class="kzh-brand" href="${escAttr(href)}"${label}>${inner}</a>`;
}

/** The first of these buttons that has a text for this page: as in the admin, there is none without a text. */
function button(ctx: RenderCtx, cls: string, ...from: Settings['header']['cta'][]): string {
  for (const x of from) {
    const label = pick(x?.label, ctx.locale, ctx.data.settings);
    if (label) return `<a class="kz-btn primary${cls}" href="${escAttr(x!.href)}">${x!.icon ? icon(x!.icon) : ''}${escHtml(label)}</a>`;
  }
  return '';
}

export function headerHtml(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  const L = ctx.locale;
  const here = ctx.route?.path;
  const items = menuFor(ctx, s.header.menu);
  const cta = button(ctx, s.header.ctaOnMobile === false ? ' hide-m' : '', s.header.cta);
  const phone = s.business.phone ? `<a class="kz-btn ghost hide-t" href="${telHref(s.business.phone)}">${icon('phone')}${escHtml(s.business.phoneDisplay ?? s.business.phone)}</a>` : '';
  const langs = languagesHtml(ctx, 'kzh-nav');
  // A submenu opens while its item is hovered or has the focus, so a heading must be able to get the focus. The menu stands at the right
  // of the header: where fewer than three things follow an item, its submenu could be wider than the space there and grows to the left
  // (kzh-end). A phone number is as wide as two.
  const after = (langs ? 1 : 0) + (phone ? 2 : 0) + (cta ? 1 : 0);
  const navItems = items.map((it, i) => (it.children?.length
    ? `<li class="kzh-sub${items.length - 1 - i + after < 3 ? ' kzh-end' : ''}">${itemLink(it, here, ' role="button" tabindex="0"')}<ul>${itemList(it.children, here)}</ul></li>`
    : `<li>${itemLink(it, here)}</li>`)).join('');
  const nav = items.length ? `<nav aria-label="${escAttr(t(L, 'main_menu'))}"><ul class="kzh-nav">${navItems}</ul></nav>` : '';
  const mobile = items.length
    ? `<details class="kzh-menu"><summary aria-label="${escAttr(t(L, 'menu'))}">${icon('menu')}</summary><nav aria-label="${escAttr(t(L, 'menu'))}"><ul>${itemList(items, here, 'kzh-sub')}</ul></nav></details>`
    : '';
  return `<header class="kzh${s.header.sticky ? ' sticky' : ''}"><div class="kz-container kzh-in">${brand(ctx)}${nav}<div class="kzh-cta">${langs}${phone}${cta}${mobile}</div></div></header>`;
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
  if (b.phone) contact.push(`<li><a href="${telHref(b.phone)}">${escHtml(b.phoneDisplay ?? b.phone)}</a></li>`);
  if (b.email) contact.push(`<li><a href="mailto:${escAttr(b.email)}">${escHtml(b.email)}</a></li>`);
  const hours = hoursHtml(ctx);
  const cols = [
    `<div><h2>${escHtml(s.name)}</h2>${about ? `<p>${escHtml(about)}</p>` : ''}${social ? `<div class="kzf-social" aria-label="${escAttr(t(L, 'follow_us'))}">${social}</div>` : ''}</div>`,
    ...groups.map((it) => `<div><h2>${it.href ? itemLink(it) : escHtml(it.label)}</h2><ul>${itemList(it.children!)}</ul></div>`),
    contact.length || items.length ? `<div>${contact.length ? `<h2>${escHtml(t(L, 'contact'))}</h2>` : ''}<ul>${contact.join('')}${itemList(items)}</ul></div>` : '',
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
