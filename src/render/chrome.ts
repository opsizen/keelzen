// Page chrome from site settings + menus: announcement bar, sticky header (no-JS <details> menu on phones), footer,
// and the fixed bottom dock on phones (call + main action, ≥ 44 px targets).
import { escAttr, escHtml } from '../core/util.js';
import { icon, socialIcon } from '../core/icons.js';
import { pick, t } from '../i18n/index.js';
import type { MenuItem } from '../core/schema.js';
import { addressLine, hoursHtml, imgHtml, languagesHtml, telHref, type RenderCtx } from './expand.js';

const cur = (ctx: RenderCtx, href: string) => (ctx.route && href === ctx.route.path ? ' aria-current="page"' : '');

export function menuFor(ctx: RenderCtx, name: string): MenuItem[] {
  return ctx.data.menus.get(`${name}:${ctx.locale}`) ?? ctx.data.menus.get(`${name}:${ctx.data.settings.defaultLocale}`) ?? [];
}

export function announcementHtml(ctx: RenderCtx): string {
  const a = ctx.data.settings.announcement;
  if (!a) return '';
  if (a.until && Date.parse(a.until) <= ctx.now.getTime()) return '';
  const text = pick(a.text, ctx.locale, ctx.data.settings.defaultLocale);
  if (!text) return '';
  const until = a.until ? ` data-until="${escAttr(a.until)}"` : '';
  return `<div class="kz-announce"${until}>${a.href ? `<a href="${escAttr(a.href)}">${escHtml(text)}</a>` : escHtml(text)}</div>`;
}

function brand(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  const href = ctx.locale !== s.defaultLocale && ctx.table.route(`/${ctx.locale}`) ? `/${ctx.locale}` : '/';
  const tagline = pick(s.tagline, ctx.locale, s.defaultLocale);
  let inner: string;
  if (s.logo.src) {
    const saved = ctx.imgSeen;
    inner = imgHtml(ctx, [{ name: 'src', value: s.logo.src }, { name: 'alt', value: s.logo.alt ?? s.name }, { name: 'sizes', value: '160px' }, { name: 'data-kz-priority', value: 'high' }]);
    ctx.imgSeen = saved; // the logo does not take the "first image" slot of the page content
  } else inner = `<span>${escHtml(s.logo.text ?? s.name)}${tagline ? `<small>${escHtml(tagline)}</small>` : ''}</span>`;
  return `<a class="kzh-brand" href="${escAttr(href)}">${inner}</a>`;
}

export function headerHtml(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  const L = ctx.locale;
  const items = menuFor(ctx, s.header.menu);
  const nav = items.length ? `<nav aria-label="${escAttr(t(L, 'main_menu'))}"><ul class="kzh-nav">${items.map((it) => `<li><a href="${escAttr(it.href)}"${cur(ctx, it.href)}>${escHtml(it.label)}</a></li>`).join('')}</ul></nav>` : '';
  const cta = s.header.cta ? `<a class="kz-btn primary${s.header.ctaOnMobile === false ? ' hide-m' : ''}" href="${escAttr(s.header.cta.href)}">${s.header.cta.icon ? icon(s.header.cta.icon) : ''}${escHtml(pick(s.header.cta.label, L, s.defaultLocale))}</a>` : '';
  const phone = s.business.phone ? `<a class="kz-btn ghost hide-t" href="${telHref(s.business.phone)}">${icon('phone')}${escHtml(s.business.phoneDisplay ?? s.business.phone)}</a>` : '';
  const langs = languagesHtml(ctx, 'kzh-nav');
  const flatten = (list: MenuItem[]): MenuItem[] => list.flatMap((x) => [x, ...flatten(x.children ?? [])]);
  const mobile = items.length
    ? `<details class="kzh-menu"><summary aria-label="${escAttr(t(L, 'menu'))}">${icon('menu')}</summary><nav aria-label="${escAttr(t(L, 'menu'))}"><ul>${flatten(items).map((it) => `<li><a href="${escAttr(it.href)}"${cur(ctx, it.href)}>${escHtml(it.label)}</a></li>`).join('')}</ul></nav></details>`
    : '';
  return `<header class="kzh${s.header.sticky ? ' sticky' : ''}"><div class="kz-container kzh-in">${brand(ctx)}${nav}<div class="kzh-cta">${langs}${phone}${cta}${mobile}</div></div></header>`;
}

export function footerHtml(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  const L = ctx.locale;
  const b = s.business;
  const items = menuFor(ctx, s.footer.menu);
  const about = pick(s.footer.text, L, s.defaultLocale) || pick(s.description, L, s.defaultLocale);
  const social = (b.sameAs ?? []).map((u) => {
    const si = socialIcon(u);
    return `<a href="${escAttr(u)}" rel="noopener" aria-label="${escAttr(si.label)}">${icon(si.icon)}</a>`;
  }).join('');
  const contact: string[] = [];
  const addr = addressLine(ctx);
  if (addr) contact.push(`<li>${escHtml(addr)}</li>`);
  if (b.phone) contact.push(`<li><a href="${telHref(b.phone)}">${escHtml(b.phoneDisplay ?? b.phone)}</a></li>`);
  if (b.email) contact.push(`<li><a href="mailto:${escAttr(b.email)}">${escHtml(b.email)}</a></li>`);
  const hours = hoursHtml(ctx);
  const cols = [
    `<div><h2>${escHtml(s.name)}</h2>${about ? `<p>${escHtml(about)}</p>` : ''}${social ? `<div class="kzf-social" aria-label="${escAttr(t(L, 'follow_us'))}">${social}</div>` : ''}</div>`,
    contact.length || items.length ? `<div><h2>${escHtml(t(L, 'contact'))}</h2><ul>${contact.join('')}${items.map((it) => `<li><a href="${escAttr(it.href)}">${escHtml(it.label)}</a></li>`).join('')}</ul></div>` : '',
    hours ? `<div><h2>${escHtml(t(L, 'hours'))}</h2>${hours}</div>` : '',
  ].filter(Boolean);
  return `<footer class="kzf"><div class="kz-container"><div class="kzf-grid">${cols.join('')}</div><div class="kzf-bottom"><span>${escHtml(t(L, 'rights', { year: ctx.now.getUTCFullYear(), name: s.name }))}</span>${languagesHtml(ctx, 'kz-chips')}</div></div></footer>`;
}

export function dockHtml(ctx: RenderCtx): string {
  const s = ctx.data.settings;
  if (!s.dock.enabled) return '';
  const L = ctx.locale;
  const btns: string[] = [];
  if (s.dock.call && s.business.phone) btns.push(`<a class="kz-btn ghost" href="${telHref(s.business.phone)}">${icon('phone')}${escHtml(t(L, 'call'))}</a>`);
  const cta = s.dock.cta ?? s.header.cta;
  if (cta) btns.push(`<a class="kz-btn primary" href="${escAttr(cta.href)}">${cta.icon ? icon(cta.icon) : ''}${escHtml(pick(cta.label, L, s.defaultLocale))}</a>`);
  return btns.length ? `<div class="kz-dock">${btns.join('')}</div>` : '';
}
