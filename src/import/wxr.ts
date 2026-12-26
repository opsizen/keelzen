// The export file of WordPress (Tools > Export, or `wp export`): one long XML list of everything. It is read piece by piece, because it can be
// bigger than the memory of a small host. What comes out has the form of the REST API, so that everything after it is the same for both.
// E-mail addresses and what visitors wrote stay in the file.
import type { WpLists, WpPost } from './wordpress.js';
import type { Head } from './page.js';
import { sha256Hex } from '../core/sha256.js';
import { decodeHtml } from './entities.js';

const CDATA = '<![CDATA[';
const PARTS = /<(item|wp:author|wp:category|wp:tag|wp:term)>/g;

/** Where the element ends whose content begins at `from`; -1: not in this text. What stands in CDATA is no tag. */
function endOf(xml: string, name: string, from: number): number {
  const close = `</${name}>`;
  let end = xml.indexOf(close, from);
  for (let at = from; end >= 0;) {
    // Not farther than the end that was found: a long text with a thousand elements would be looked through a thousand times.
    const quote = xml.slice(at, end).indexOf(CDATA);
    if (quote < 0) return end;
    at = xml.indexOf(']]>', at + quote) + 3;
    if (at < 3) return -1;
    if (at > end) end = xml.indexOf(close, at);
  }
  return -1;
}
/** The elements in an element, in their order. */
function* inside(xml: string): Generator<{ name: string; attrs: string; xml: string }> {
  const tag = /<([\w:.-]+)((?:\s[^<>]*?)?)(\/?)>/g;
  for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
    const end = m[3] ? tag.lastIndex : endOf(xml, m[1]!, tag.lastIndex);
    if (end < 0) return;
    yield { name: m[1]!, attrs: m[2]!, xml: xml.slice(tag.lastIndex, end) };
    tag.lastIndex = m[3] ? end : end + m[1]!.length + 3;
  }
}
/** The text of an element, exactly as it is: with the spaces and the HTML in it. */
const valueOf = (xml: string): string => xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(?:#(\d+)|#x([\da-f]+)|(lt|gt|amp|quot|apos));/gi, (_, quoted?: string, n?: string, hex?: string, name?: string) =>
  quoted ?? (name ? { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[name.toLowerCase()]! : String.fromCodePoint(Math.min(0x10ffff, parseInt(n ?? hex!, n ? 10 : 16)))));
/** The first value of each element, by its name without the "wp:" before it. */
function values(xml: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const x of inside(xml)) out[x.name.replace(/^wp:/, '')] ??= x.name === 'item' ? '' : valueOf(x.xml);
  return out;
}

/** Adds one of the fields that plugins keep beside a thing. */
function addTo(meta: Map<string, string[]>, xml: string): void {
  const { meta_key = '', meta_value = '' } = values(xml);
  const had = meta.get(meta_key);
  if (had) had.push(meta_value); else meta.set(meta_key, [meta_value]);
}
/** What Yoast, Rank Math, All in One SEO and SEOPress keep beside an article. The second and the last one keep it beside a category in the same way. */
function headIn(meta: Map<string, string[]>): (Head & { primary?: string }) | undefined {
  const first = (...names: string[]) => names.map((n) => meta.get(n)?.[0]?.trim()).find((x) => x);
  const title = first('_yoast_wpseo_title', 'rank_math_title', '_seopress_titles_title', '_aioseo_title');
  const out = {
    title, description: first('_yoast_wpseo_metadesc', 'rank_math_description', '_seopress_titles_desc', '_aioseo_description'),
    canonical: first('_yoast_wpseo_canonical', 'rank_math_canonical_url', '_seopress_robots_canonical'), primary: first('_yoast_wpseo_primary_category', 'rank_math_primary_category'),
    noindex: first('_yoast_wpseo_meta-robots-noindex') === '1' || /noindex/.test(first('rank_math_robots') ?? '') || first('_seopress_robots_index') === 'yes',
  };
  return Object.values(out).some((x) => x) ? out : undefined;
}

/** Page builders that keep the text of an article in a field of their own, and what it says then. In its place they leave a copy of the words, without the boxes around them and what is no word. */
const BUILDERS: [by: string, field: string, says: RegExp][] = [
  ['Elementor', '_elementor_edit_mode', /^builder$/], ['Beaver Builder', '_fl_builder_enabled', /^1$/], ['Bricks', '_bricks_editor_mode', /^bricks$/], ['SiteOrigin', 'panels_data', /"widgets";a:[1-9]/], ['Thrive Architect', 'tcb_editor_enabled', /^1$/],
];

export class Wxr {
  private rest = '';
  private begun = false;
  /** The last part that began has not ended yet. */
  private open = false;
  /** Number of an author by the name of the account, which an article has. It is often an e-mail address, so it goes no further. */
  private readonly accounts = new Map<string, number>();
  constructor(private readonly give: (lists: WpLists) => void) {}

  push(text: string): void {
    this.rest += text;
    let done: number | undefined;
    PARTS.lastIndex = 0;
    for (let m = PARTS.exec(this.rest); m; m = PARTS.exec(this.rest)) {
      const start = PARTS.lastIndex, end = endOf(this.rest, m[1]!, start);
      if (!this.begun) this.head(this.rest.slice(0, m.index));
      // The rest of it is in the next piece.
      this.open = end < 0;
      if (this.open) { done = m.index; break; }
      this.part(m[1]!, this.rest.slice(start, end));
      done = PARTS.lastIndex = end + m[1]!.length + 3;
    }
    if (done !== undefined) this.rest = this.rest.slice(done);
  }
  /** Letters that wait for the end of their part. */
  get size(): number { return this.rest.length; }
  /** It was written to its end. A server that stops in the middle leaves no other sign. */
  get whole(): boolean { return !this.open && /<\/channel>\s*<\/rss>/.test(this.rest); }
  /** It is XML, but nothing that WordPress has written. */
  get other(): boolean { return !this.begun && !/<rss[\s>]/.test(this.rest); }

  private head(xml: string): void {
    this.begun = true;
    const v = values(xml.slice(xml.indexOf('<channel>') + 9));
    this.give({ index: { name: decodeHtml(v.title ?? ''), description: decodeHtml(v.description ?? ''), home: v.base_blog_url || v.link, url: v.base_site_url, language: v.language } });
  }

  private part(name: string, xml: string): void {
    if (name === 'item') return this.item(xml);
    const v = values(xml);
    if (name === 'wp:author') {
      this.accounts.set(v.author_login ?? '', Number(v.author_id));
      return this.give({ users: [{ id: Number(v.author_id), name: v.author_display_name, first_name: v.author_first_name, last_name: v.author_last_name }] });
    }
    const kind = name === 'wp:category' ? 'category' : name === 'wp:tag' ? 'post_tag' : v.term_taxonomy, meta = new Map<string, string[]>();
    if (kind !== 'category' && kind !== 'post_tag') return;
    for (const x of inside(xml)) if (x.name === 'wp:termmeta') addTo(meta, x.xml);
    this.give({ [kind === 'category' ? 'categories' : 'tags']: [{
      id: Number(v.term_id), slug: v.category_nicename ?? v.tag_slug ?? v.term_slug ?? '', name: v.cat_name ?? v.tag_name ?? v.term_name ?? '',
      parent: v.category_parent ?? v.term_parent, description: v.category_description ?? v.tag_description ?? v.term_description ?? '', head: headIn(meta),
    }] });
  }

  private item(xml: string): void {
    const v: Record<string, string> = {}, meta = new Map<string, string[]>(), terms: { kind: string; slug: string; name: string }[] = [];
    let comments = 0;
    for (const x of inside(xml)) {
      if (x.name === 'wp:postmeta') addTo(meta, x.xml);
      else if (x.name === 'wp:comment') comments += Number(values(x.xml).comment_approved === '1');
      else if (x.name === 'category') {
        const attr = (name: string) => decodeHtml(new RegExp(`\\b${name}="([^"]*)"`).exec(x.attrs)?.[1] ?? '');
        terms.push({ kind: attr('domain'), slug: attr('nicename'), name: valueOf(x.xml) });
      } else v[x.name.replace(/^wp:/, '')] ??= valueOf(x.xml);
    }
    const id = Number(v.post_id), type = v.post_type ?? '';
    if (comments) this.give({ comments });
    if (type === 'attachment') return this.give({ media: [{ id, source_url: v.attachment_url ?? '', alt_text: meta.get('_wp_attachment_image_alt')?.[0] ?? '' }] });
    if (type === 'wp_block') return this.give({ blocks: { [id]: v['content:encoded'] ?? '' } });
    if (type !== 'post' && type !== 'page') return this.give({ other: { [type || 'without a type']: 1 } });
    const of = (kind: string) => terms.filter((t) => t.kind === kind).map((t) => t.slug);
    // A file with only the articles has no list of the categories; then their names stand here alone.
    for (const [kind, list] of [['category', 'categories'], ['post_tag', 'tags']] as const) for (const t of terms) if (t.kind === kind) this.give({ [list]: [{ slug: t.slug, name: t.name }] });
    const account = v['dc:creator'] ?? '';
    // Without a list of the authors only the name of the account is there, which is no name for readers. Its number is the same in the next file, whoever stands first there.
    if (account && !this.accounts.has(account)) {
      this.accounts.set(account, 1e9 + parseInt(sha256Hex(account).slice(0, 8), 16));
      this.give({ users: [{ id: this.accounts.get(account)! }] });
    }
    const post: WpPost = {
      id, guid: { raw: v.guid ?? '' }, link: v.link ?? '', slug: v.post_name ?? '', status: v.status, date: v.post_date, date_gmt: v.post_date_gmt, modified_gmt: v.post_modified_gmt, title: { raw: v.title ?? '' },
      content: { raw: v['content:encoded'] ?? '', protected: !!v.post_password }, excerpt: { raw: v['excerpt:encoded'] ?? '' }, author: this.accounts.get(account), featured_media: Number(meta.get('_thumbnail_id')?.[0] ?? 0),
      categories: of('category'), tags: of('post_tag'), head: headIn(meta), old_slugs: meta.get('_wp_old_slug') ?? [], built_by: BUILDERS.find(([, field, says]) => says.test(meta.get(field)?.[0]?.trim() ?? ''))?.[0],
    };
    this.give({ [type === 'post' ? 'posts' : 'pages']: [post] });
  }
}
