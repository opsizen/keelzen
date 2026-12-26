// An old blog on WordPress for the tests of an import: it answers like the REST API, the public pages, the sitemaps and the files of one, and gives its export file.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach } from 'vitest';
import { makeEnv, type Env } from './helpers.js';

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const WEBP = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64');

export interface OldPost {
  id: number; type?: 'post' | 'page'; path: string; title: string; html: string;
  /** What the public page shows where a page builder has made it of its shortcodes. */
  shown?: string;
  author?: number; categories?: string[]; tags?: string[]; cover?: number; date?: string; changed?: string; excerpt?: string; status?: string; locked?: boolean;
  /** What WordPress makes of the first words where nobody has written an excerpt, when that is not what `html` begins with. */
  begins?: string;
  seo?: { title?: string; description?: string; noindex?: boolean; canonical?: string }; oldSlugs?: string[];
  /** What a plugin or an old database puts into the fields of the REST API instead. */
  odd?: Record<string, unknown>;
  /** What plugins keep beside it, which only the file has. */
  meta?: Record<string, string>;
}
interface OldTerm { id: number; slug: string; name: string; parent?: string; about?: string; seo?: OldPost['seo'] }

const NAME = 'Slow Rides', ZONE = 'Europe/Oslo';
const CATEGORIES: OldTerm[] = [
  { id: 11, slug: 'guides', name: 'Guides', about: 'How to do it.' }, { id: 12, slug: 'repairs', name: 'Repairs &amp; care', parent: 'guides', seo: { title: 'Repair your bike yourself &#8211; Slow Rides', description: 'What breaks on a bike, and how to mend it.' } },
  { id: 13, slug: 'stories', name: 'Stories', seo: { title: 'Stories from the road | Slow Rides' } }, { id: 14, slug: 'empty', name: 'Empty' },
];
const TAGS: OldTerm[] = [{ id: 21, slug: 'winter', name: 'Winter' }, { id: 22, slug: 'mua-dong', name: 'Mùa đông', seo: { noindex: true } }];
/** Two authors, and a customer of the shop. */
const PEOPLE = [{ id: 1, slug: 'mia', name: 'Mia Holt', login: 'mia@example.com' }, { id: 2, slug: 'jon', name: 'Jon Berg', login: 'jon' }, { id: 3, slug: 'kim', name: 'Kim Customer', login: 'kim' }];

/** The articles: some for each thing that has to come over, and more to fill the pages. `at`: the address of the blog. */
function postsOf(at: string): OldPost[] {
  const up = `${at}/wp-content/uploads`, posts: OldPost[] = [
    { id: 101, path: '/guides/repairs/chain/', title: 'Clean a chain', author: 1, categories: ['repairs', 'guides'], tags: ['winter'], cover: 501, changed: '2024-06-01T08:30:00', excerpt: 'Ten minutes with a rag.', oldSlugs: ['chain-care'],
      seo: { title: 'Clean a chain | Slow Rides', description: 'Ten minutes with a rag and some oil keep a chain quiet.' },
      html: `<h1>Clean a chain</h1><p style="text-align:center"><span style="color:red">Do it</span> after each <strong>wet</strong> ride.</p>
        <div class="wp-caption" id="attachment_502"><a href="${up}/2024/02/oil-1024x683.png"><img class="wp-image-502 size-medium" src="${up}/2024/02/oil-300x200.png" alt=""></a><p class="wp-caption-text">Oil <em>and</em> a rag</p></div>
        <p>See <a href="${at}/guides/tires/#pressure">the tires</a>, <a href="${at}/?p=103">the lamp</a>, <a href="${at}/about/">who we are</a>, <a href="${at}/guides/tyres/">an old guide</a>, <a href="${at}/gone/">an old offer</a> and <a href="https://elsewhere.example/oil">elsewhere</a>.</p>
        <figure class="wp-block-table"><table><thead><tr><th>Ride</th><th>Oil</th></tr></thead><tbody><tr><td>Wet</td><td>Much</td></tr></tbody></table></figure>` },
    { id: 102, path: '/guides/tires/', title: 'Tires', author: 2, categories: ['guides'], cover: 503, changed: '2024-05-02T10:00:00', seo: { title: 'All about bike tires | Slow Rides', noindex: true }, begins: 'Play the film Air first. Look at the side of the tire before you pump it up. How much? Four bar.',
      html: `<p>[vc_row][vc_column][bike_film url="https://www.youtube.com/watch?v=bcdefghijkl"][vc_column_text]Air first. Look at the side of the tire before you pump it up.[/vc_column_text][vc_toggle title="How much?"]Four bar.[/vc_toggle][/vc_column][/vc_row]</p>`,
      shown: `<div class="vc_row wpb_row"><div class="wpb_wrapper"><div class="bike-video"><img src="${up}/2024/02/cover.jpg"><button data-film="https://www.youtube.com/embed/bcdefghijkl">Play the film</button></div><div class="wpb_text_column"><p>Air first. Look at the side of the tire before you pump it up.</p></div></div></div><div class="vc_row wpb_row"><div class="vc_toggle"><div class="vc_toggle_title"><h4>How much?</h4></div><div class="vc_toggle_content"><p>Four bar.</p></div></div><img src="${up}/2024/02/tire.webp" alt="A tire"></div>` },
    { id: 103, path: '/stories/lamp/', title: 'A lamp &#8211; and a dark road', author: 1, categories: ['stories'], changed: '2024-04-03T10:00:00', date: '2024-04-01T00:30:00',
      html: `<div class="elementor"><div class="elementor-widget-heading"><h1>It was dark</h1></div><div class="elementor-widget-text-editor"><p>Very.</p></div><h4>And wet</h4><p>[gallery ids="1"]</p></div>
        <iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe><p>Write to us.</p><div class="wpcf7"><form><input placeholder="Email"></form></div><iframe src="https://www.google.com/maps/embed?pb=1"></iframe>
        <p>Then home.<img src="${up}/2024/03/moved.webp" alt="Moved"><img src="${up}/2024/03/lost.jpg" alt="Lost"></p>` },
    { id: 104, path: '/guides/xe-%C4%91%E1%BA%A1p/', title: 'Xe đạp', author: 2, categories: ['guides'], tags: ['mua-dong'], html: '<p>Đi chậm.</p>' },
    { id: 105, path: '/stories/%E8%87%AA%E8%BB%A2%E8%BB%8A%E3%81%AE%E6%97%85/', title: '自転車の旅', author: 2, categories: ['stories'], html: `<p>ゆっくり。</p><img src="${up}/2024/03/%E8%87%AA%E8%BB%A2%E8%BB%8A.png" alt="自転車">` },
    { id: 106, path: '/stories/secret/', title: 'Only for friends', author: 1, categories: ['stories'], html: '', locked: true },
    { id: 108, path: '/guides/everything/', title: 'All our guides', author: 1, categories: ['guides'],
      html: '<p>[vc_row][vc_column][vc_column_text]All guides in one place.[/vc_column_text][vc_basic_grid post_type="post" taxonomies="11"][/vc_column][/vc_row]</p>' },
    { id: 107, path: '/stories/not-yet/', title: 'Not yet', author: 1, categories: ['stories'], html: '<p>Soon.</p>', status: 'draft' },
  ];
  for (let i = 1; i <= 19; i++) posts.push({ id: 200 + i, path: `/stories/ride-${i}/`, title: `Ride ${i}`, author: 1 + (i % 2), categories: ['stories'], html: `<p>We rode ${i * 10} kilometres.</p>${[1, 2, 3].map((n) => `<img src="${up}/2024/01/ride-${i}-${n}.png" alt="Photo ${n}">`).join('')}` });
  return posts;
}
const FILES = (up: string): Record<number, { url: string; alt: string }> => ({
  501: { url: `${up}/2024/02/chain.jpg`, alt: 'A chain' }, 502: { url: `${up}/2024/02/oil.png`, alt: 'Oil' }, 503: { url: `${up}/2024/02/tire.webp`, alt: '' },
});
/** The files on the server. "moved.webp" is there under another ending, "lost.jpg" is not there at all, a plugin has made one "sea.webp" of two pictures, and of the bridge, "pier.jpg" and "hut.png" only copies are left. */
const THERE: Record<string, Buffer> = {
  '2024/02/chain.jpg': JPG, '2024/02/oil.png': PNG, '2024/02/oil-300x200.png': PNG, '2024/02/tire.webp': WEBP, '2024/03/moved.png': PNG, '2024/03/road.webp': WEBP, '2024/03/bridge-300x200.png': PNG, '2024/03/自転車.png': PNG,
  '2024/05/sea.webp': WEBP, '2024/05/sea.png': PNG, '2024/05/sea.jpg': JPG, '2024/05/pier-300x200.jpg': JPG, '2024/05/hut.webp': WEBP,
};

export interface OldBlogSim {
  posts: OldPost[];
  pages: OldPost[];
  categories: OldTerm[];
  tags: OldTerm[];
  /** Addresses that were asked for, with the user that signed in. */
  asked: { url: string; user?: string }[];
  answer(url: string, authorization?: string | null): { status: number; headers: Record<string, string>; body: string | Buffer };
  /** The export file, as Tools > Export writes it. */
  xml(): string;
}
/** `at`: its address. `closed`: the REST API answers only to "mia" with the key "let me in". */
export function oldBlog(at: string, o: { closed?: boolean } = {}): OldBlogSim {
  const posts = postsOf(at), categories = structuredClone(CATEGORIES), tags = structuredClone(TAGS), asked: OldBlogSim['asked'] = [], up = `${at}/wp-content/uploads`, files = FILES(up);
  const day = (p: OldPost) => p.date ?? `2024-01-${String(1 + (p.id % 28)).padStart(2, '0')}T12:00:00`;
  const utc = (local: string) => new Date(Date.parse(`${local}Z`) - (local > '2024-03-31' ? 2 : 1) * 3600_000).toISOString().slice(0, 19);
  const live = () => posts.filter((p) => (p.status ?? 'publish') === 'publish'), later = (a: OldPost, b: OldPost) => day(b).localeCompare(day(a)) || b.id - a.id, newest = () => [...live()].sort(later);
  const full = (p: OldPost) => p.seo?.title ?? `${p.title} | ${NAME}`;
  const term = (t: OldTerm, kind: string): string => `${at}/${kind}/${t.parent ? `${t.parent}/` : ''}${t.slug}/`;
  /** The title of a category or a tag where nobody has written one. */
  const usual = (t: OldTerm) => t.seo?.title ?? `${t.name} Archives | ${NAME}`;
  const pages: OldPost[] = [{ id: 1, path: '/', title: 'Home', html: '<p>Hi</p>' }, { id: 2, path: '/about/', title: 'About', html: '<p>We ride.</p>' }, { id: 3, path: '/journal/', title: 'Journal', html: '' }];

  /** Made by WordPress of the first words. */
  const begin = (html: string) => { const all = html.replace(/<[^>]*>/g, '').trim().split(/\s+/); return all.slice(0, 55).join(' ') + (all.length > 55 ? ' [&hellip;]' : ''); };

  const rest = (path: string, q: URLSearchParams, user?: string): { status: number; json: unknown; total?: number } => {
    const page = Number(q.get('page') ?? 1), per = Number(q.get('per_page') ?? 10), fields = q.get('_fields')?.split(',');
    const numbers = (name: string) => q.get(name)?.split(',').map(Number), ids = numbers('include'), included = (x: { id: number }) => !ids || ids.includes(x.id);
    const some = <T extends object>(list: T[]) => {
      if (page > 1 && (page - 1) * per >= list.length) return { status: 400, json: { code: 'rest_post_invalid_page_number' } };
      return { status: 200, total: list.length, json: list.slice((page - 1) * per, page * per).map((x) => (fields ? Object.fromEntries(Object.entries(x).filter(([k]) => fields.includes(k))) : x)) };
    };
    const show = (p: OldPost) => ({
      id: p.id, guid: { rendered: `${at}/?p=${p.id}` }, link: at + p.path, slug: p.path.split('/').at(-2), date: day(p), date_gmt: utc(day(p)), modified_gmt: p.changed ?? utc(day(p)), title: { rendered: p.title }, content: { rendered: p.html, protected: !!p.locked }, excerpt: { rendered: p.excerpt || p.html ? `<p>${p.excerpt ?? p.begins ?? begin(p.html)}</p>` : '' },
      author: p.author, featured_media: p.cover ?? 0, categories: (p.categories ?? []).map((s) => categories.find((c) => c.slug === s)!.id), tags: (p.tags ?? []).map((s) => tags.find((c) => c.slug === s)!.id),
      yoast_head_json: { title: full(p), description: p.seo?.description, robots: { index: p.seo?.noindex ? 'noindex' : 'index' }, canonical: p.seo?.canonical ?? at + p.path },
      ...p.odd,
    });
    const count = (slug: string, key: 'categories' | 'tags') => live().filter((p) => p[key]?.includes(slug)).length;
    const head = (t: OldTerm, link: string) => ({ yoast_head_json: { title: usual(t), description: t.seo?.description, robots: { index: t.seo?.noindex ? 'noindex' : 'index' }, canonical: link } });
    switch (path) {
      case '/': return { status: 200, json: { name: NAME, description: 'Bikes &amp; quiet roads', home: at, url: at, timezone_string: ZONE, gmt_offset: 1 } };
      case '/wp/v2/posts': {
        const status = q.get('status') ?? 'publish', but = numbers('author_exclude'), list = posts.filter((p) => (p.status ?? 'publish') === status && included(p) && !but?.includes(p.author!));
        if (status !== 'publish' && !user) return { status: 400, json: { code: 'rest_invalid_param' } };
        return some((q.get('orderby') === 'id' ? list.sort((a, b) => a.id - b.id) : list.sort(later)).map(show));
      }
      case '/wp/v2/pages': return some(pages.map(show));
      case '/wp/v2/categories': return some(categories.filter(included).map((t) => ({ ...t, description: t.about ?? '', parent: categories.find((x) => x.slug === t.parent)?.id ?? 0, link: term(t, 'topics'), count: count(t.slug, 'categories'), ...head(t, term(t, 'topics')) })));
      case '/wp/v2/tags': return some((q.get('hide_empty') ? tags.filter((t) => count(t.slug, 'tags')) : tags).filter(included).map((t) => ({ ...t, description: '', link: term(t, 'label'), count: count(t.slug, 'tags'), ...head(t, term(t, 'label')) })));
      case '/wp/v2/media': return some(Object.entries(files).map(([id, f]) => ({ id: Number(id), source_url: f.url, alt_text: f.alt })).filter(included));
      case '/wp/v2/comments': return some(Array.from({ length: 7 }, (_, id) => ({ id })));
      // Like the real one: _fields chooses among the outer names, and nothing is left as a list.
      case '/wp/v2/types': return { status: 200, json: fields ? [] : { post: { slug: 'post', rest_base: 'posts' }, page: { slug: 'page', rest_base: 'pages' }, wp_block: { slug: 'wp_block', rest_base: 'blocks' }, product: { slug: 'product', rest_base: 'product' } } };
      case '/wp/v2/product': return some([{ id: 901 }, { id: 902 }]);
      case '/wp/v2/users': return user ? some(PEOPLE.filter(included).map((p) => ({ id: p.id, name: p.name, link: `${at}/author/${p.slug}/`, description: '' }))) : { status: 401, json: { code: 'rest_user_cannot_view' } };
      default: return { status: user ? 404 : 401, json: { code: 'rest_no_route' } };
    }
  };
  const html = (title: string, body: string, head = '') => `<!DOCTYPE html><html lang="en-GB"><head><title>${title}</title><link rel="https://api.w.org/" href="${at}/wp-json/"><link rel="alternate" type="application/rss+xml" href="${at}/feed/"><meta property="og:title" content="${title}">${head}</head><body><nav><a href="${at}/">Home</a><a href="${at}/journal/">Journal</a></nav>${body}<footer>Bye</footer></body></html>`;
  const list = (from: number) => newest().slice(from, from + 6).map((p) => `<article><h2><a href="${at}${p.path}">${p.title}</a></h2></article>`).join('') + `<a class="next" href="${at}/journal/page/2/">Older</a>`;
  const map = (urls: string[]) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;
  const shown = (path: string): string | undefined => {
    const post = live().find((p) => decodeURI(p.path) === path), person = PEOPLE.find((p) => p.id === post?.author);
    if (post) return html(full(post), `<main><article><h1>${post.title}</h1><p>By <a rel="author" href="${at}/author/${person!.slug}/">${person!.name}</a></p><div class="entry-content">${post.shown ?? post.html}</div></article></main>`, `<link rel="canonical" href="${post.seo?.canonical ?? at + post.path}">${post.seo?.description ? `<meta name="description" content="${post.seo.description}">` : ''}`);
    if (path === '/') return html(NAME, '<h1>Hi</h1>', '<meta name="google-site-verification" content="abcDEF123">');
    if (path === '/journal/') return html(`Journal | ${NAME}`, list(0));
    if (path === '/journal/page/2/') return html('Journal', list(6));
    const page = pages.find((p) => p.path === path);
    if (page) return html(page.title, `<h1>${page.title}</h1>`);
    const topic = categories.find((t) => term(t, 'topics') === at + path);
    if (topic) return html(usual(topic), `<h1>${topic.name}</h1>${topic.about ? `<p>${topic.about}</p>` : ''}`, topic.seo?.description ? `<meta name="description" content="${topic.seo.description}">` : '');
    const maps: Record<string, string[]> = {
      post: live().map((p) => at + p.path), page: pages.map((p) => at + p.path), category: categories.slice(0, 3).map((t) => term(t, 'topics')), post_tag: tags.map((t) => term(t, 'label')), author: PEOPLE.slice(0, 2).map((p) => `${at}/author/${p.slug}/`), product: [`${at}/shop/bell/`, `${at}/shop/lock/`],
    };
    if (path === '/sitemap_index.xml') return `<?xml version="1.0"?><sitemapindex>${Object.keys(maps).map((k) => `<sitemap><loc>${at}/${k}-sitemap.xml</loc></sitemap>`).join('')}</sitemapindex>`;
    const kind = /^\/([a-z_]+)-sitemap\.xml$/.exec(path)?.[1];
    return kind && maps[kind] ? map(maps[kind]) : undefined;
  };

  return {
    posts, pages, categories, tags, asked,
    answer(url, authorization): ReturnType<OldBlogSim['answer']> {
      const u = new URL(url), user = authorization ? atob(authorization.replace('Basic ', '')) : undefined, path = decodeURI(u.pathname);
      asked.push({ url: u.pathname + u.search, ...(user ? { user } : {}) });
      const api = u.searchParams.get('rest_route') ?? /^\/wp-json(\/.*)$/.exec(path)?.[1], inside = user === 'mia:let me in';
      if (api) {
        if ((o.closed && !inside) || (user && !inside)) return { status: user ? 401 : 403, headers: { 'content-type': 'application/json' }, body: '{"code":"rest_forbidden"}' };
        const r = rest(api, u.searchParams, inside ? 'mia' : undefined);
        return { status: r.status, headers: { 'content-type': 'application/json', ...(r.total === undefined ? {} : { 'x-wp-total': String(r.total) }) }, body: JSON.stringify(r.json) };
      }
      const file = /^\/wp-content\/uploads\/(.+)$/.exec(path)?.[1];
      if (file) { const body = THERE[file] ?? (/^2024\/01\/ride-\d+-\d\.png$/.test(file) ? PNG : undefined); return body ? { status: 200, headers: { 'content-type': 'image/png' }, body } : { status: 404, headers: {}, body: '' }; }
      const moved = path === '/guides/tyres/' ? '/guides/tires/' : undefined, page = shown(path);
      if (moved) return { status: 301, headers: { location: at + moved }, body: '' };
      return { status: page ? 200 : 404, headers: { 'content-type': path.endsWith('.xml') ? 'text/xml' : 'text/html' }, body: page ?? html('Not found', '<h1>Not found</h1>') };
    },
    xml() {
      const c = (s: string) => `<![CDATA[${s}]]>`, meta = (k: string, v: string | undefined, of = 'post') => (v ? `<wp:${of}meta><wp:meta_key>${c(k)}</wp:meta_key><wp:meta_value>${c(v)}</wp:meta_value></wp:${of}meta>` : '');
      const item = (p: OldPost, type: string) => `<item><title>${c(p.title)}</title><link>${at}${p.path}</link><guid isPermaLink="false">${at}/?p=${p.id}</guid><dc:creator>${c(PEOPLE.find((x) => x.id === p.author)?.login ?? '')}</dc:creator><content:encoded>${c(p.html)}</content:encoded><excerpt:encoded>${c(p.excerpt ?? '')}</excerpt:encoded>
        <wp:post_id>${p.id}</wp:post_id><wp:post_date>${c(day(p).replace('T', ' '))}</wp:post_date><wp:post_date_gmt>${c(utc(day(p)).replace('T', ' '))}</wp:post_date_gmt><wp:post_modified_gmt>${c((p.changed ?? utc(day(p))).replace('T', ' '))}</wp:post_modified_gmt><wp:post_name>${c(p.path.split('/').at(-2) ?? '')}</wp:post_name><wp:status>${c(p.status ?? 'publish')}</wp:status><wp:post_type>${c(type)}</wp:post_type><wp:post_password>${c(p.locked ? 'x' : '')}</wp:post_password>
        ${(p.categories ?? []).map((s) => `<category domain="category" nicename="${s}">${c(categories.find((x) => x.slug === s)!.name)}</category>`).join('')}${(p.tags ?? []).map((s) => `<category domain="post_tag" nicename="${s}">${c(tags.find((x) => x.slug === s)!.name)}</category>`).join('')}
        ${meta('_thumbnail_id', p.cover ? String(p.cover) : undefined)}${meta('_yoast_wpseo_title', p.seo?.title?.replace(`| ${NAME}`, '%%sep%% %%sitename%%'))}${meta('_yoast_wpseo_metadesc', p.seo?.description)}${meta('_yoast_wpseo_meta-robots-noindex', p.seo?.noindex ? '1' : undefined)}${(p.oldSlugs ?? []).map((s) => meta('_wp_old_slug', s)).join('')}${Object.entries(p.meta ?? {}).map(([k, v]) => meta(k, v)).join('')}</item>`;
      return `<?xml version="1.0" encoding="UTF-8" ?><rss version="2.0"><channel><title>${NAME}</title><link>${at}</link><description>Bikes &amp; quiet roads</description><language>en-GB</language><wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>${at}</wp:base_site_url><wp:base_blog_url>${at}</wp:base_blog_url>
        ${PEOPLE.map((p) => `<wp:author><wp:author_id>${p.id}</wp:author_id><wp:author_login>${c(p.login)}</wp:author_login><wp:author_email>${c(`${p.slug}@example.com`)}</wp:author_email><wp:author_display_name>${c(p.name)}</wp:author_display_name></wp:author>`).join('')}
        ${categories.map((t) => `<wp:category><wp:term_id>${t.id}</wp:term_id><wp:category_nicename>${c(t.slug)}</wp:category_nicename><wp:category_parent>${c(t.parent ?? '')}</wp:category_parent><wp:cat_name>${c(t.name)}</wp:cat_name>${t.about ? `<wp:category_description>${c(t.about)}</wp:category_description>` : ''}${
          // Not every plugin keeps these words with the category: those of the others stand only on its page.
          t.slug === 'stories' ? meta('order', '3', 'term') + meta('rank_math_title', '%term% from the road %sep% %sitename%', 'term') : ''}</wp:category>`).join('')}${TAGS.map((t) => `<wp:tag><wp:term_id>${t.id}</wp:term_id><wp:tag_slug>${c(t.slug)}</wp:tag_slug><wp:tag_name>${c(t.name)}</wp:tag_name></wp:tag>`).join('')}
        ${pages.map((p) => item(p, 'page')).join('')}${posts.map((p) => item(p, 'post')).join('')}${Object.entries(files).map(([id, f]) => `<item><title>x</title><wp:post_id>${id}</wp:post_id><wp:post_type>${c('attachment')}</wp:post_type><wp:attachment_url>${c(f.url)}</wp:attachment_url>${meta('_wp_attachment_image_alt', f.alt)}</item>`).join('')}</channel></rss>`;
    },
  };
}

/** What a test has opened, closed after it. */
export const open: { close(): void }[] = [];
afterEach(() => { for (const x of open.splice(0)) x.close(); });
/** The old blog on a port of this computer, and a new website. */
export async function start(o: { closed?: boolean } = {}): Promise<{ e: Env; old: OldBlogSim; at: string }> {
  let old: OldBlogSim;
  const server = http.createServer((req, res) => { const r = old.answer(`${at}${req.url}`, req.headers.authorization); res.writeHead(r.status, r.headers).end(r.body); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, e = await makeEnv({ privateFetch: true });
  old = oldBlog(at, o);
  open.push(e, { close: () => { server.closeAllConnections(); server.close(); } });
  return { e, old, at };
}
/** An answer with all pages of its lists. `ask` makes a call. */
export async function whole(ask: (cmd: string, input: object) => Promise<any>, first: any): Promise<any> {
  const all = { ...first };
  for (let page = first; page.nextPage;) {
    page = await ask(page.nextPage.cmd, page.nextPage.input);
    for (const [k, x] of Object.entries<any>(page)) if (Array.isArray(x)) all[k] = [...(all[k] ?? []), ...x]; else if (Array.isArray(x?.list)) all[k] = { ...x, list: [...(all[k]?.list ?? []), ...x.list] };
  }
  return all;
}
/** Makes the calls that the answers name, up to the check of the addresses, and gives the last answer of each step. `first`: more for the first call, `more`: for each that brings articles, `each`: sees every answer. */
export async function moveIn(e: Pick<Env, 'ok'>, source: object, first: object = {}, more: object = {}, each?: (r: Record<string, any>) => void): Promise<Record<string, any>> {
  const out: Record<string, any> = {};
  for (let input: any = { source, ...first }, n = 0; input && n < 200; n++) {
    const r = await whole(e.ok, await e.ok('import.wordpress', input.step === 'articles' ? { ...input, ...more } : input));
    each?.(r);
    out[r.step] = r;
    input = r.next.cmd === 'import.wordpress' ? r.next.input : undefined;
  }
  return out;
}
export const articles = (e: Env) => new Map(e.platform.site('demo')!.entries('article').map((x) => [x.path ?? x.slug, x]));
