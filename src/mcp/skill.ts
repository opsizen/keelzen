// SKILL.md for agents: how to build and run a site ONLY through MCP. Served at /_kz/agent/SKILL.md and by site.guide.
// Every call written as `tool_name {json}` works on a new site when they run from top to bottom; tests/guide.test.ts does that.
import { z } from 'zod';
import { define, listCommands, o } from '../commands/registry.js';
import { SLOT_DOCS } from '../render/expand.js';
import { PRESETS } from '../core/tokens.js';
import { fontCatalog } from '../core/fonts.js';
import { VERSION } from '../core/platform.js';
import { uploadLimits } from '../core/media.js';
import { EXAMPLES, EXAMPLE_AUTHOR } from '../core/starter.js';

/** A tool call as the guide shows it. */
const call = (tool: string, input: unknown) => `${tool} ${JSON.stringify(input)}`;
/** A stand-in picture (one color, 1200×630), so that the calls with it run as they are. */
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAABLAAAAJ2AQMAAAB1jukfAAAAA1BMVEXMzN2g4mTVAAAAc0lEQVR42u3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAXg1zqQAB6RqMPAAAAABJRU5ErkJggg==';
const SHOP = EXAMPLES.repair.name;
const TOWN = EXAMPLES.bakery.word;

// The calls that build the example site, in the order of the guide. HTML has single quotes, which JSON need not escape.
const BUILD = {
  settings: call('site_update', { patch: {
    timezone: 'America/Chicago', description: `${SHOP} fixes cars and vans in ${TOWN}.`,
    business: { type: 'AutoRepair', phone: '+15555550123', email: 'service@example.com', address: { street: '12 Example Street', locality: TOWN }, hours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '08:00', closes: '17:30' }] },
    header: { cta: { label: 'Get a quote', href: '/contact' } }, dock: { enabled: true },
  } }),
  colors: call('tokens_update', { patch: { colors: { primary: '#1e4e79', accent: '#8a5a2b' }, fonts: { heading: { family: 'montserrat', weight: 700 }, body: { family: 'open-sans', weight: 400 } } } }),
  picture: call('media_upload', { path: 'home/workshop.png', data: PICTURE, alt: 'Two cars on lifts in the workshop' }),
  home: call('sections_update', { id: 'home-hero', html: `<section class='kz-section kz-hero'><div class='kz-container kz-split'><div class='kz-stack'><span class='kz-eyebrow'>Car repair in ${TOWN}</span><h1>Your car fixed right, at the price we quoted</h1><p class='kz-lead'>Brakes, tires, oil and inspections. You get a written price before we start.</p><div class='kz-cluster'><a class='kz-btn primary lg' href='/contact'>Get a quote</a><a class='kz-btn ghost lg' href='/services'>Services and prices</a></div></div><div class='kz-media ratio-4x3'><img src='/media/home/workshop.png' alt='Two cars on lifts in the workshop'></div></div></section>` }),
  aboutPage: call('pages_create', { slug: 'about', title: 'About us', seo: { description: `Who works at ${SHOP}, and how a repair goes from the first look to the bill.` } }),
  about: call('sections_create', { id: 'about-story', page: 'about', html: `<section class='kz-section'><div class='kz-container narrow kz-stack'><h1>Two mechanics who show you the worn part</h1><p class='kz-lead'>${SHOP} is a workshop with two lifts. The person who answers the phone also works on your car.</p><h2>How we work</h2><ul class='kz-list-check'><li>We look first and call you with a price</li><li>Nothing is replaced without your yes</li><li>You get the old parts back if you want them</li></ul></div></section>` }),
  type: call('types_set', { id: 'service', def: { name: 'Service', fields: [{ name: 'note', label: 'Note', type: 'text' }, { name: 'price', label: 'Price', type: 'money' }] } }),
  entry: call('entries_create', { type: 'service', title: 'Brake check', fields: { note: 'Both axles, with a written report', price: 45 } }),
  servicesPage: call('pages_create', { slug: 'services', title: 'Services', seo: { description: `What ${SHOP} does and what it costs: brakes, tires, oil and inspections.` } }),
  services: call('sections_create', { id: 'services-list', page: 'services', html: `<section class='kz-section'><div class='kz-container narrow kz-stack'><h1>Services and prices</h1><p class='kz-lead'>Parts are extra, and we name their price before we order them.</p><kz-slot name='list' of='service' desc='note'></kz-slot><a class='kz-btn primary' href='/contact'>Ask for a price</a></div></section>` }),
  form: call('forms_create', { preset: 'contact', notify: { to: ['owner@example.com'], replyToField: 'email' } }),
  contactPage: call('pages_create', { slug: 'contact', title: 'Contact', seo: { description: `Call or write to ${SHOP}: address, opening hours and a form.` } }),
  contact: call('sections_create', { id: 'contact-main', page: 'contact', html: `<section class='kz-section'><div class='kz-container kz-split top'><div class='kz-stack'><h1>Tell us what the car does</h1><p>We answer on the same working day.</p><kz-slot name='contact'></kz-slot><kz-slot name='hours'></kz-slot><kz-slot name='map' mode='link'></kz-slot></div><kz-form name='contact' title='Write to us'></kz-form></div></section>` }),
  notify: call('notifications_set', { provider: 'resend', from: `${SHOP} <service@example.com>`, to: ['owner@example.com'], secret: 're_your_key' }),
  menu: call('menus_set', { name: 'main', items: [{ label: 'Services', href: '/services' }, { label: 'About', href: '/about' }, { label: 'Contact', href: '/contact' }] }),
  footer: call('menus_set', { name: 'footer', items: [{ label: 'Workshop', children: [{ label: 'Services', href: '/services' }, { label: 'About', href: '/about' }] }] }),
  seo: call('seo_set', { page: 'home', patch: { title: `Car repair in ${TOWN} | ${SHOP}`, description: 'Brakes, tires, oil and inspections with a written price before we start.' } }),
  share: call('site_update', { patch: { seo: { image: '/media/home/workshop.png' } } }),
  patch: call('sections_patch', { id: 'home-hero', ops: [{ op: 'setText', path: '0.0.1', text: 'Your car back by tonight' }] }),
  languages: call('site_update', { patch: { locales: ['en', 'vi'] } }),
  translate: call('pages_translate', { id: 'about', locale: 'vi', slug: 'gioi-thieu', title: 'Giới thiệu' }),
  note: call('site_update', { patch: { footer: { note: `© {year} ${SHOP}` } } }),
  quote: call('forms_create', { id: 'quote', kind: 'custom', fields: [{ name: 'phone', type: 'tel', label: 'Phone', required: true }, { name: 'job', type: 'select', label: 'What is it about?', options: ['Brakes', 'Tires'] }] }),
  blog: call('blog_setup', { categories: ['News'], authors: [EXAMPLE_AUTHOR] }),
  article: call('entries_create', { type: 'article', title: 'When to change your tires', fields: { summary: 'One or two sentences.', cover: '/media/home/workshop.png', body: '<p>…</p><h2>…</h2>', categories: ['news'], author: 'robin-example' } }),
  dated: call('entries_create', { type: 'article', title: 'Why brakes squeal', date: '2026-05-04', fields: { body: '<p>…</p>' } }),
};

/** `maxApiBody`: the body cap of this installation (platform.maxApiBody). */
export function skillMd(origin: string, maxApiBody: number, site?: { slug: string; name: string; locales: string[] }): string {
  const slug = site?.slug ?? 'my-site';
  const { bodyMB, fileMB } = uploadLimits(maxApiBody);
  return `---
name: keelzen-${slug}
description: Build and run ${site ? `the website "${site.name}"` : 'websites'} on Keelzen through MCP — pages, HTML sections, design tokens, menus, contact and booking forms, leads, email notifications, item types, a blog, media, SEO, publish and rollback. Use when asked to create or change the site.
---

# Keelzen agent guide (v${VERSION})

Keelzen is a web platform that agents operate at runtime: no code, no rebuild, no deploy step. Every change goes into a
**draft**; visitors see it only after \`publish\`. Every write is journaled with your token name.

- Site: ${origin}/
- MCP (Streamable HTTP): \`${origin}/mcp\` with header \`Authorization: Bearer <TOKEN>\`
- Plain HTTP fallback: \`POST ${origin}/api/cmd/<command>\` with the same header and a JSON body; list: \`GET ${origin}/api/commands\`.
- Tool names use underscores (\`pages_create\`); HTTP and CLI use dots (\`pages.create\`).

## 1. Connect

Claude Code:
\`\`\`
claude mcp add --transport http ${slug} ${origin}/mcp --header "Authorization: Bearer <TOKEN>"
\`\`\`
Cursor (\`.cursor/mcp.json\`): \`{"mcpServers":{"${slug}":{"url":"${origin}/mcp","headers":{"Authorization":"Bearer <TOKEN>"}}}}\`

Never print or store the token in site content.

## 2. Rules

1. **Drafts first; the owner decides what goes live.** Call \`publish\` when the owner asked for it. A task that asks for a published
   or live site is that word: publish at the end without asking again. A publish takes the whole draft live, also what somebody
   else changed: \`publish_pending\` lists it. Tell the owner when it holds more than your own work, and send the \`review\` of the list
   they saw with \`publish\`: when somebody saved something meanwhile, it is refused and you get the fresh list.
2. **Run \`validate\` before saying you are done.** Fix every error using its \`fix\`; re-run until \`ok: true\`. A warning \`sample_text\`
   means that starter text, a name from this guide or an empty page is still on the site: always fix it.
3. **Never invent facts** (prices, reviews, awards, hours, people). Leave out what you do not know and tell the owner what is missing.
4. **Style with tokens and classes.** No \`style=\`, no \`<style>\`/\`<script>\`, no on* handlers in sections — they are rejected.
   Anything the classes cannot do: add a small class to the site stylesheet (\`theme_setCss\`, use \`var(--kz-*)\`), then use the class.
   Give it a name of its own, like \`.price-ring\`. A rule on a name of §6 alone, like \`.top{…}\`, also changes every \`kz-split top\`;
   \`theme_setCss\` warns: write \`.kz-split.top\` or take another name.
5. Errors come back as \`{code, message, fix, field}\` — do what \`fix\` says.
6. Deleting pages, entries, media or leads needs the owner's clear go-ahead.

## 3. From an empty site to a finished one

**Ask the owner first, in one message**; what the task or \`site_get\` already says you do not ask again:
what the business does, for whom and where · what it sells, with prices if they may be shown · phone, email, address, opening hours ·
what a visitor should do (call, write, book, come by) and who gets the messages · logo, colors, own photos, sites they like · who is
behind it and since when · languages · domain. No answer to some of it: build with what you have and list what is missing.

**Fit the pages to the business.** Most need Home, Services, About and Contact. A shop or café puts products, opening hours and the
map first; a trade its services, area and a way to ask for a price; a practice or adviser its people, their training and
appointments (booking form, §7). One page per thing people search for is better than one long page.

The example is ${SHOP}, an invented repair shop. The calls run as they are, in this order; use the owner's facts and words instead.

1. **Settings.** \`site_get\`, then:
   \`${BUILD.settings}\`
2. **Colors and fonts.** \`tokens_applyPreset {"preset":"heritage"}\` (list in §6), then the brand's own; fix the contrast issues it returns:
   \`${BUILD.colors}\`
3. **Pictures.** Use the owner's photos. \`media_upload\` takes \`data\` (base64) or \`url\` (public https), and an \`alt\` that says what is seen:
   \`${BUILD.picture}\`
   Logo and icon: \`site_update\` with \`logo\` \`{src, alt}\` and \`icon\` (§4).
4. **Home.** The new site has one section, \`home-hero\`: replace it. Say in the \`<h1>\` what the visitor gets, not "Welcome". Then add two to
   four sections: main services as cards, why this business, a question list (\`kz-faq\`), a last call to action.
\`\`\`
${BUILD.home}
\`\`\`
5. **About.** People, history, how you work; a real photo helps more than adjectives.
\`\`\`
${BUILD.aboutPage}
${BUILD.about}
\`\`\`
6. **Services.** Keep services as entries: the price is then right everywhere it is shown.
\`\`\`
${BUILD.type}
${BUILD.entry}
${BUILD.servicesPage}
${BUILD.services}
\`\`\`
7. **Contact** with a form. Leads are always stored. To get them by email, an admin token sets the mail service with the key of the
   owner (the last call here; other ways in §7) and tries it with \`notifications_test\`.
\`\`\`
${BUILD.form}
${BUILD.contactPage}
${BUILD.contact}
${BUILD.notify}
\`\`\`
8. **Menu**, at most six items; further pages go into the \`children\` of one (§4). \`footer\` is a menu of its own:
\`\`\`
${BUILD.menu}
${BUILD.footer}
\`\`\`
9. **SEO.** Each page has its own title (under 60 characters: what and where) and description (under 160):
   \`${BUILD.seo}\`
   Then the picture that apps show with a shared link: PNG, JPEG, WebP or GIF, best 1200×630, no SVG. One for the site, and \`image\` in
   \`seo_set\` for a page that deserves its own:
   \`${BUILD.share}\`
10. **Check.** \`validate\`, then look at every page. With a browser, open
    \`${origin}/_kz/preview-entry?token=<TOKEN>&site=${slug}&path=/\` once (it signs in for two hours and drops the token from the address),
    then \`${origin}/_kz/preview/services?site=${slug}\` and so on, at 390 px (phone) and 1440 px (computer) width: nothing scrolls sideways or is cut
    off, the menu opens, pictures are sharp and show the right part, buttons lead somewhere. Without a browser, read
    \`preview_render {"path":"/"}\` and ask the owner to look: a page in the admin has a preview with both widths.
11. **Publish** when rule 1 allows: \`publish {"message":"First version of the site"}\`. Then open the live address and send the owner
    the link, what is still missing and how to ask for changes.

**Later changes.** Read first (\`pages_list\`, \`sections_get\`), change only what was asked, check, publish:
\`${BUILD.patch}\`

**Taking something back**, smallest tool first. The first two and the last change the draft only: publish afterwards.
- \`undo {"steps":1}\`: your own last commands, newest first. Other people's changes stay.
- \`revisions_revert\` with an \`id\` from \`revisions_list\`: one record of any change, also old or somebody else's, or an undo you regret. It
  refuses when the record was changed again later; \`"force":true\` loses those later changes, so ask first.
- \`rollback {"snapshot":2}\` (numbers: \`history_list\`): the live site shows something wrong and must be right at once. It leaves the draft
  alone, so take the mistake out of the draft too before the next publish, or it comes back.
- \`history_restore {"snapshot":2}\`: the whole draft back to a snapshot. It drops everybody's edits since; pages and entries with
  status draft stay with their text, also those that were published in the snapshot, and so do the categories, authors and other
  entries they name in ref fields. The answer lists what it kept and removed.
  The languages of those drafts stay on (\`locales\` in the answer), and a draft page that cannot stay under its parent becomes a
  top-level page (\`parent\`). A draft whose address a restored page or article needs gets a new slug (\`slug\`).
  The notification settings and who gets the leads of each form stay as they are.

**Another language.** Add it, translate each page, rewrite the copied texts with \`sections_patch\`, and set the menu with \`locale\`. For a site
without English set \`locales\` and \`defaultLocale\` first, create its home page (slug \`""\`, an \`id\` of its own) and delete the page \`home\`.
\`\`\`
${BUILD.languages}
${BUILD.translate}
media_update {"path":"home/workshop.png","alt":{"vi":"Hai chiếc xe trên cầu nâng trong xưởng"}}
\`\`\`

## 4. How a site is organized

- **Settings** (\`site_get\` / \`site_update\`): name, tagline, description, \`locales\` (default \`["en"]\`), \`defaultLocale\`, \`currency\`
  (formats prices with Intl), \`timezone\`, \`business\` (schema.org type, phone, email, address, geo, hours, hoursUnlisted, mapEmbed,
  directionsUrl, sameAs), \`header\` (menu, sticky, cta, ctaOnMobile), \`footer\` (menu, text, note), \`dock\` (fixed call/action bar on phones),
  \`announcement\` (text, href, until ISO), \`seo\`, \`logo\`, \`icon\`, \`primaryDomain\`, \`redirectToPrimary\`.
- **Site icon**: a square PNG (512×512) or SVG in the media, set as \`icon\` (\`"/media/brand/icon.png"\`). Keelzen makes the favicon,
  touch icon, manifest and head links from it.
- **Primary domain**: \`site_update {"patch":{"primaryDomain":"example.com"}}\` makes canonical, og:url, JSON-LD, sitemap, robots,
  llms.txt and the static export use \`https://example.com\` whatever host served the page. \`redirectToPrimary: true\` also 301s
  page requests on other mapped domains (www, old domains) to it on the Node server (never localhost or IPs).
- **Opening hours**: \`business.hours\` rows \`{days:["Mo","Tu"], opens:"10:00", closes:"19:00"}\` (several rows per day = split shifts)
  or \`{days:["Su"], closed:true}\`. Days no row names show "Closed" — unless \`business.hoursUnlisted: "unknown"\`, which leaves them
  out everywhere (never invent a closing day). A booking form then needs \`booking.closedMessage\` for the days without hours.
- **Header CTA** shows on phones too (compact); \`header.ctaOnMobile: false\` hides it below 768 px (the dock can carry it).
- **Footer**: \`footer.note\` replaces the closing line "© … All rights reserved.", for all locales or each its own; \`{year}\` is the current
  year, \`""\` prints no line: \`${BUILD.note}\`. \`business.sameAs\` lists the profile
  addresses (GitHub, LinkedIn, Facebook…), shown with icon and name of the network.
- **Pages**: one per locale, ordered list of **section** ids. slug \`""\` = home. Default locale has no URL prefix
  (\`/services\`); others do (\`/vi/dich-vu\`). Translations share a group → automatic \`hreflang\` and sitemap alternates.
- **Sections**: real HTML with ONE root \`<section class="kz-section">\` (its \`data-kz-section\` is added for you). Edit with
  \`sections_get\` (outline with element paths) → \`sections_patch\` (setText, setAttr, setClass, insertHTML, remove, move, duplicate,
  replaceHTML). Untouched bytes are preserved. \`setText\` with \`"node":0\` replaces only the first piece of text in an element and
  keeps the links and bold words next to it. When others edit too, send the \`version\` you read as \`ifVersion\` (pages and entries:
  \`updatedAt\` as \`ifUpdatedAt\`): the change is refused when somebody saved since; read again and fit yours in.
- **Components**: reusable fragments: \`<kz-component name="…"></kz-component>\`; also entry cards and entry page templates.
- **Item types + entries**: structured content (services, team, gallery). Fields: text, richtext, number, money, bool, date, select,
  image, url, ref (\`"to":"<type id>"\`, \`"many":true\` for a list: links to other entries). Optional \`url\` pattern gives each entry a page.
- **Menus** per locale (\`main\` for the header, \`footer\` for the footer). \`children\` of an item are a submenu in the header and a
  column of links headed by its label in the footer; such an item needs no \`href\`. Footer items without children stand with the
  phone, email and address. **Forms** store leads (\`leads_list\`, see §7).
- **Media**: \`media_upload\` (public URL or base64; one request may carry ${bodyMB} MB of JSON, enough for a ${fileMB} MB file) →
  \`<img src="/media/<path>" alt="…">\`. Width/height, AVIF/WebP srcset, lazy loading and high priority for the first image are
  added for you. A new file is public from the next \`publish\` on; before that its address answers 404, except in the draft preview
  or with your \`Authorization\` header (on the address of another site of this server, add \`?site=<site>\`). Bigger files, or a client that cannot send big requests: \`media_uploadChunk\` (parts of ≤ 4 MB: index 0 → returns \`upload\`;
  next parts with \`upload\`; last part \`done:true\` + \`path\`). Max 15 MB per file. \`"overwrite":true\` replaces a file; the old one stays for \`undo\` and \`rollback\`. Alt text per locale:
  \`media_update\` with \`alt\` \`{"en":"…","vi":"…"}\` — an \`<img>\` without alt gets the text of the page locale, else the
  default-locale text.
- **Publish** stores an immutable snapshot. Changed paths get automatic 301 redirects; for addresses of a former website:
  \`redirects_set {"from":"/prices.html","to":"/services"}\`.

## 5. Render-time tags (always write the closing tag)

- \`<kz-icon name="phone"></kz-icon>\` — Lucide icon (\`icons_list {"q":"phone"}\`).
- \`<kz-form name="contact" title="Write to us"></kz-form>\` — a form from \`forms_create\` (honeypot, rate limit, validation, accessible labels included). The visible title is the \`title\` attribute (forms have no title key).
- \`<kz-component name="…"></kz-component>\` — a component.
- \`<kz-field name="price"></kz-field>\` — a field of the current entry (in cards/templates; also \`title\`, \`date\`). A ref field prints the
  titles of its targets as links; a richtext field may hold \`<img src="/media/…">\` and the tags of this list.
- \`<kz-link class="kz-card">…</kz-link>\` — link to the current entry page (cards); \`field="link"\` links to a url field instead.
- **Field placeholders in attributes** (cards and entry templates): \`{field}\` in \`id\`, \`href\`, \`for\`, \`name\`, \`title\`, \`alt\`,
  \`aria-*\` and \`data-*\` is filled from the entry, escaped. In \`id\`/\`for\`/\`name\` and inside a longer \`href\` the value becomes a slug,
  so \`<a href="/services#{category}">\` on Home matches \`<article id="{category}">\` on Services; \`href="{link}"\` alone uses the
  field as the URL (http(s), tel:, mailto:, /path or #anchor only, otherwise the href is left out).
- \`<kz-tabs label="Prices" all="All">\` with children \`<div data-tab="Tires" id="tires">…</div>\` — tabs that work without
  JavaScript: chips link to \`#id\`, the targeted panel shows (first panel, or all with \`default="all"\`, when none is targeted), so
  \`/prices#tires\` opens that tab from another page. All panels stay in the HTML (SEO, print, old browsers show all).
  Up to 24 panels. \`kz-tabs\` the class (not the tag) is the older details accordion.
  Page sections as tabs: \`<kz-tabs of="page" label="Prices" all="All"></kz-tabs>\` makes a chip for every section of the page
  whose root has \`id\` and \`data-tab="Label"\`; choosing one hides the other tab sections, "All" (default) shows them all.
- \`<kz-money value="35"></kz-money>\` — a price in the site currency and page locale.
${SLOT_DOCS.map((s) => `- \`<kz-slot name="${s.name}"></kz-slot>\` — ${s.desc}${Object.keys(s.attrs).length ? ' Attributes: ' + Object.entries(s.attrs).map(([k, v]) => `\`${k}\` (${v})`).join(', ') + '.' : ''}`).join('\n')}

## 6. Classes (\`classes_list\` for all)

Layout: \`kz-section\` (+ \`alt\`, \`dark\`, \`primary\`, \`tight\`), \`kz-container\` (+ \`narrow\`), \`kz-stack\`, \`kz-cluster\`, \`kz-grid cols-2|3|4\`,
\`kz-split\` (+ \`reverse\`, \`top\`), \`kz-hero\` (+ \`cover\` with \`kz-cover-bg\`), \`kz-section-head\` (+ \`center\`).
Parts: \`kz-card\`, \`kz-btn primary|accent|ghost|light lg block\`, \`kz-badge\`, \`kz-eyebrow\`, \`kz-lead\`, \`kz-media ratio-1x1|4x3|16x9 round ring\`,
\`kz-icon-circle\`, \`kz-list-check\`, \`kz-steps\`, \`kz-stats\`, \`kz-faq\` (details/summary → FAQPage schema), \`kz-price-list\` / \`kz-price-row\`
(dotted leader, \`kz-amount\`), \`kz-gallery\`, \`kz-tabs\`, \`kz-prose\`, \`kz-table\`, \`kz-map-link\`, \`nums\` (lining tabular digits).
Long pages: \`kz-section defer\` skips painting off-screen sections until scrolled near (\`content-visibility:auto\`) — full-page
screenshots then show those sections blank unless you scroll first, so use it only on very long pages.
Digits: prices, stats and hours use lining digits; \`tokens_update {"patch":{"fonts":{"numerals":"lining"}}}\` sets them site-wide.
Utilities: \`c-<role>\`, \`bg-surface|surface-alt|surface-dark|primary\`, \`fs-xs…4xl\`, \`fw-400…800\`, \`ff-heading|body|accent\`,
\`p-|px-|py-|mt-|mb-|gap-<3xs…3xl>\`, \`r-none|s|m|l|pill\`, \`sh-s|m|l\`, \`text-center\`, \`hide-m\` (hide on phones), \`only-m\`, \`hide-t\`.

Color presets: ${PRESETS.map((p) => `\`${p.id}\``).join(', ')}. Fonts: ${fontCatalog().map((f) => `\`${f.id}\``).join(', ')}.

## 7. Forms, bookings and leads

1. **Contact form** (preset \`contact\`: name, phone, email, message) fits most businesses, see §3. **Booking form**, for appointments:
   \`forms_create {"preset":"booking"}\` builds name, phone, email (optional), service, preferred date, preferred
   time and notes. The service select is filled from published entries of item type \`services\` or \`service\` (\`optionsFrom\`; option value =
   default-locale title, grouped by a \`category\` or \`group\` field, else the first select field). Fields may use any name,
   including \`group\` and \`order\` (entry meta never overrides them). A title that repeats in another group becomes
   "Group · Title" as the value (label unchanged), so nothing is dropped; \`forms_get\` and \`validate\` warn about real duplicates.
   Slugs of list-only types get "-2" automatically when taken. Dates and times are checked in the site time zone
   against \`settings.business.hours\` (copied into \`booking.openHours\`, day 0 = Sunday), with a 30-minute grid, 60 minutes lead time
   and 60 days ahead. Override any key in the same call or later with \`forms_update {"id":"booking","patch":{"booking":{"leadTimeMinutes":120}}}\`
   (arrays replace whole). Labels are written in every site locale.
2. **Own fields**: \`${BUILD.quote}\`. Field types: text, email, tel, textarea,
   select, radio, checkbox (with options = multi choice; without = one yes box), date, time, datetime, number, hidden (value =
   placeholder). Field keys: name, type, label, required, placeholder, options [{value,label}], optionsFrom, min, max, step,
   maxLength, pattern, width ("half" = two per row on wide screens). Localize labels with \`{"en":"…","vi":"…"}\`.
3. Place \`<kz-form name="<id>"></kz-form>\` in a section, \`validate\`, then publish (forms go live with the snapshot).
4. **Notifications** (admin token; without one, ask the owner to do it): \`notifications_set\` with provider \`resend\` as in §3
   (\`from\` on a domain verified there, \`secret\` = API key), or provider \`webhook\` (secret = https URL receiving
   the message as JSON) or \`log\` (server log only; needs no secret and no recipients — use it to test the lead path without
   putting any email in content). Then \`notifications_test\`. Without \`to\` the leads go to \`business.email\` as it was at that call:
   when the business email changes later, ask the owner to set the recipient too (\`notifications_get\` shows it as \`fallback\`). Per form:
   \`notify: {to, subject, replyToField, autoReply:{field, subject, body}}\` (placeholders \`{site}\`, \`{form}\`, \`{<field>}\`).
   While notifications are on, \`to\` counts only from an admin token: otherwise the leads stay where they went, and the answer has the
   call for the owner.
   Secrets are never returned or published; \`notifications_get\` shows \`secretSet\` and delivery counts.
5. **Leads**: \`leads_list {"status":"new"}\` (filters form, status, q, since, until; paging offset/limit), \`leads_get\` (labelled
   rows), \`leads_update\` with \`id\`, \`status\`, \`notes\` (new → contacted → booked → done, or spam),
   \`leads_export\` (CSV), \`leads_delete\` (owner request only). Each lead shows \`notify.status\` (sent, pending, failed, off).
   After fixing the notification settings, \`leads_renotify {"since":"2027-01-01"}\` (admin) re-sends every failed delivery
   (\`id\` instead for one; \`force:true\` re-sends one already sent). Never invent leads or change a visitor's answers.

## 8. Blog

1. \`${BUILD.blog}\` makes the item types \`article\`, \`category\`, \`author\`, their
   components (\`blog-article\`, \`blog-article-card\`, …: restyle them with \`components_set\`) and the page \`/blog\` in every site
   language. It can be run again and changes nothing that is there; a \`/blog\` page without a list of articles gets one at its end. Never invent an author: ask who signs the articles.
2. Pictures first (\`media_upload\`), then the article:
   \`${BUILD.article}\`.
   \`body\` is HTML without \`<h1>\` (the title is the \`<h1>\`); give each \`<img>\` an \`alt\`. \`categories\` and \`author\` take slugs or ids.
   \`date\` (\`YYYY-MM-DD\` or a full time with offset) stands next to \`title\`, not in \`fields\`; without it the article gets today's date:
   \`${BUILD.dated}\`.
   A date in the future does not delay anything: keep the article \`"status":"draft"\` until it may go out.
3. Addresses: \`/blog/<slug>\`, \`/blog/category/<slug>\`, \`/blog/author/<slug>\`, further pages \`/blog/page/2\`, feed \`/blog/feed.xml\`; other
   languages with their prefix (\`/vi/blog/…\`). Feed, BlogPosting data, share picture (the cover, unless it is an SVG), breadcrumbs and sitemap are automatic.
4. Another language: \`entries_create\` with \`locale\` and \`translationOf\`, for categories and authors too; an article shows only those
   that exist in its language.
5. Lists anywhere, for example on Home: \`<kz-slot name="list" of="article" limit="3"></kz-slot>\`.
6. Add \`/blog\` to the menu, \`validate\`, and \`publish\` when asked. An entry that others refer to cannot be deleted; the error names them.

All ${listCommands().length} tools with their schemas and an example are in MCP \`tools/list\`; \`batch\` runs several in one call.
`;
}

export function connectPrompt(origin: string, siteName: string, token = 'kz_…'): string {
  return `Read ${origin}/_kz/agent/SKILL.md, then connect MCP to ${origin}/mcp with bearer token ${token}. Then ask me what to change on ${siteName}.`;
}

define({
  name: 'site.guide', title: 'Agent guide (SKILL.md)', scope: 'read',
  description: 'The full guide for agents: connection, rules, structure, tags, classes, workflow. Read first after connecting.',
  input: o({ origin: z.string().url().optional() }),
  run(ctx, input) {
    const s = ctx.site.settings();
    const origin = input.origin ?? ctx.origin ?? 'http://localhost:8080';
    return { skill: skillMd(origin, ctx.platform.maxApiBody, { slug: ctx.site.slug, name: s.name, locales: s.locales }), prompt: connectPrompt(origin, s.name) };
  },
});
