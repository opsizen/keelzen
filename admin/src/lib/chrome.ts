// What stands on every page of a site, written into a picture of the page (ui/LivePage.tsx) as it will be after saving: the line at the top,
// the menus, hours and contact. The same markup as render/chrome.ts of the server makes; tests/chrome.test.ts compares the two.
import type { DayHours } from '../../../src/core/hours';
import { formatTime, listSign, rangeSign, t as siteText } from '../../../src/i18n';
import type { MenuItem } from '../screens/shared';

/** Rules of the platform for parts that the page may not have had until now: its stylesheet holds only what it uses. */
export const PARTS_CSS = [
  '.kz-announce{background:var(--kz-surface-dark);color:var(--kz-on-dark);font-size:var(--kz-fs-s);text-align:center;padding:.5rem var(--kz-gutter);',
  '.kz-announce a{color:var(--kz-hl);font-weight:700}',
  '.kzh-nav{display:flex;gap:.25rem;list-style:none;padding:0;margin:0}',
  '.kzh-nav a{display:flex;align-items:center;min-height:2.75rem;padding:.25rem .75rem;text-decoration:none;font-weight:600;border-radius:var(--kz-r-s)}',
  '.kzh-sub ul{list-style:none;margin:0;padding:0 0 0 1rem}',
  '.kzh-menu .kzh-sub a:not([href]){color:var(--kz-muted)}',
  '.kzh-nav>.kzh-sub{position:relative}',
  '.kzh-nav>.kzh-sub>a::after{content:"";width:.4em;height:.4em;margin:-.2em 0 0 .5em;border:solid;border-width:0 2px 2px 0;rotate:45deg}',
  '.kzh-nav>.kzh-sub>ul{display:none;position:absolute;top:100%;left:0;width:max-content;min-width:100%;max-width:15rem;max-height:calc(100dvh - 11rem);overflow:auto;padding:.4rem;background:var(--kz-surface);border:1px solid var(--kz-border);border-radius:var(--kz-r-m);box-shadow:var(--kz-sh-m)}',
  '.kzh-nav>.kzh-end>ul{left:auto;right:0}',
  '.kzh-menu{display:none}',
  '.kzh-menu>summary{list-style:none;cursor:pointer;display:grid;place-items:center;width:2.75rem;height:2.75rem;border-radius:var(--kz-r-s)}',
  '.kzh-menu>summary::-webkit-details-marker{display:none}',
  '.kzh-menu[open]>nav{position:absolute;left:0;right:0;top:100%;background:var(--kz-surface);border-bottom:1px solid var(--kz-border);box-shadow:var(--kz-sh-m);padding:var(--kz-sp-s) var(--kz-gutter) var(--kz-sp-m);max-height:calc(100dvh - 11rem);overflow:auto}',
  '.kzh-menu ul{list-style:none;margin:0;padding:0;display:grid}',
  '.kzh-menu a{display:flex;align-items:center;min-height:3rem;text-decoration:none;font-weight:600;border-bottom:1px solid var(--kz-line)}',
  '.kzf-cols{grid-auto-flow:column;grid-template-columns:2fr;grid-auto-columns:1fr}',
  '.kzf-many{grid-auto-flow:row;grid-template-columns:repeat(3,1fr)}',
];
/** The sheet that stands before that of the page. The dark ground of the line comes with colours of its own. */
export const partsCss = () => PARTS_CSS.map((r) => (r.endsWith('}') ? r : `${r}--kz-hl:var(--kz-accent-on-dark)}`)).join('') + '@media (max-width:1279px){.kzf-5{grid-auto-flow:row;grid-template-columns:repeat(3,1fr)}}@media (max-width:1023px){.kzf-4{grid-auto-flow:row;grid-template-columns:repeat(2,1fr)}.kzh-nav{display:none}.kzh-menu{display:block}}@media (max-width:767px){.kzf-grid{grid-auto-flow:row;grid-template-columns:minmax(0,1fr)}}';

type Child = Node | string | undefined | false;
const make = (d: Document, tag: string, attrs: Record<string, string | undefined | false>, ...kids: Child[]) => {
  const el = d.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (typeof v === 'string') el.setAttribute(k, v);
  el.append(...kids.filter((x): x is Node | string => !!x || x === ''));
  return el;
};
const link = (d: Document, it: MenuItem) => make(d, 'a', { href: it.href }, it.label);
const list = (d: Document, items: MenuItem[], sub = ''): Node[] => items.map((it) => (it.children?.length ? make(d, 'li', { class: sub || undefined }, link(d, it), make(d, 'ul', {}, ...list(d, it.children))) : make(d, 'li', {}, link(d, it))));

export function writeLine(d: Document, text: string, href: string): void {
  d.querySelector('.kz-announce')?.remove();
  if (text) d.querySelector('.kzh')?.before(make(d, 'div', { class: 'kz-announce' }, href ? make(d, 'a', { href }, text) : text));
}

export function writeHours(d: Document, days: DayHours[], locale: string): void {
  const known = days.filter((x) => x.state !== 'unknown'), to = rangeSign(locale);
  const rows = () => known.map((x) => make(d, 'tr', {}, make(d, 'th', { scope: 'row' }, siteText(locale, 'days.' + x.day)), make(d, 'td', {}, ...(x.state === 'open' ? x.ranges.flatMap((r, i) => [...(i ? [listSign(locale), make(d, 'wbr', {})] : []), formatTime(r.opens, locale) + to + formatTime(r.closes, locale)]) : [siteText(locale, 'closed')]))));
  const body = d.querySelector('.kzf .kz-hours tbody');
  if (body && known.length) body.replaceChildren(...rows());
  else if (body) body.closest('.kzf-grid>div')?.remove();
  else if (known.length) d.querySelector('.kzf-grid')?.append(make(d, 'div', {}, make(d, 'h2', {}, siteText(locale, 'hours')), make(d, 'table', { class: 'kz-hours' }, make(d, 'tbody', {}, ...rows()))));
}
export interface Contact { phone: string; shown: string; email: string; address: string }
/** Puts new contact details where the head and the foot have the old ones, and into the foot when it had none. */
export function writeContact(d: Document, was: Contact, now: Contact): void {
  const places = d.querySelectorAll('.kzh,.kzf');
  const put = (el: Element, from: string, to: string) => { for (const n of [...el.childNodes]) if (n.nodeType === 3 && n.nodeValue?.includes(from)) n.nodeValue = n.nodeValue.replace(from, to); else if (n.nodeType === 1) put(n as Element, from, to); };
  for (const k of ['shown', 'email', 'address'] as const) {
    if (was[k] === now[k]) continue;
    if (was[k]) places.forEach((x) => put(x, was[k], now[k]));
    else d.querySelector('.kzf-grid')?.append(make(d, 'div', {}, make(d, 'ul', {}, make(d, 'li', {}, k === 'address' ? now[k] : make(d, 'a', {}, now[k])))));
  }
}

/** `open`: the place of the item whose sub-items show, as when somebody points at it. */
export function writeHeader(d: Document, items: MenuItem[], open?: number): void {
  const head = d.querySelector('.kzh-in');
  if (!head) return;
  head.querySelector(':scope>nav')?.remove();
  const find = head.querySelector('.kzh-find'), cta = head.querySelector('.kzh-cta');
  // The menu stands at the end of the header, so the sub-items of its last ones open towards the start (chrome.ts, kzh-end).
  const after = (find ? 2 : 0) + (cta?.querySelector(':scope>.kzh-nav,:scope>nav') ? 1 : 0) + (cta?.querySelector('.kz-btn.ghost') ? 2 : 0) + (cta?.querySelector('.kz-btn.primary') ? 1 : 0);
  const nav = items.map((it, i) => (it.children?.length ? make(d, 'li', { class: 'kzh-sub' + (items.length - 1 - i + after < 3 ? ' kzh-end' : '') + (i === open ? ' is-open' : '') }, link(d, it), make(d, 'ul', {}, ...list(d, it.children))) : make(d, 'li', {}, link(d, it))));
  if (items.length) head.querySelector('.kzh-brand')?.after(make(d, 'nav', {}, make(d, 'ul', { class: 'kzh-nav' }, ...nav)));
  let phone = d.querySelector('.kzh-menu');
  if (!items.length) return phone?.remove();
  if (!phone) {
    phone = make(d, 'details', { class: 'kzh-menu' }, make(d, 'summary', {}), make(d, 'nav', {}, make(d, 'ul', {})));
    phone.firstElementChild!.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    (find ? head : cta)?.append(phone); // beside a search the icon stands for itself
  }
  phone.querySelector('nav>ul')!.replaceChildren(...list(d, items, 'kzh-sub'));
}

/** `was`: the menu that the foot was made from. Its columns are the name, one for each group, contact with the single items, and the hours. */
export function writeFooter(d: Document, items: MenuItem[], was: MenuItem[]): void {
  const grid = d.querySelector('.kzf-grid');
  if (!grid) return;
  const groups = items.filter((x) => x.children?.length), single = items.filter((x) => !x.children?.length);
  const old = was.filter((x) => x.children?.length).length;
  [...grid.children].slice(1, 1 + old).forEach((x) => x.remove());
  const hours = [...grid.children].find((x) => x.querySelector('.kz-hours'));
  const contact = [...grid.children].slice(1).find((x) => x !== hours);
  [...(contact?.querySelector('ul')?.children ?? [])].slice(contact ? contact.querySelector('ul')!.children.length - (was.length - old) : 0).forEach((x) => x.remove());
  if (contact) contact.querySelector('ul')!.append(...list(d, single));
  else if (single.length) { const col = make(d, 'div', {}, make(d, 'ul', {}, ...list(d, single))); if (hours) hours.before(col); else grid.append(col); }
  if (contact && !contact.querySelector('li')) contact.remove();
  grid.children[0]?.after(...groups.map((it) => make(d, 'div', {}, make(d, 'h2', {}, it.href ? link(d, it) : it.label), make(d, 'ul', {}, ...list(d, it.children!)))));
  const n = grid.children.length;
  grid.className = 'kzf-grid' + (!groups.length ? '' : ' kzf-cols' + (n > 5 ? ' kzf-many' : n > 3 ? ` kzf-${n}` : ''));
}
