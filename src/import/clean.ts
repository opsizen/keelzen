// The text of an article as an old website prints it → plain HTML that the text editor of the admin knows. What a person reads stays, in the
// same order; what page builders, themes and plugins put around it goes, and what cannot come over is named. Pure: it loads nothing. The
// caller learns which pictures and links there are, and says in html() where they lead now.
import { fail } from '../core/errors.js';
import { childEls, getAttr } from '../core/html/ops.js';
import { dangerousUrl } from '../core/html/safe.js';
import { base64Decode, escAttr, escHtml, tryDecode } from '../core/util.js';
import { filmHtml, playerHtml, videoOf } from '../core/player.js';
import { stepOf } from '../core/words.js';
import { allBold, isShort, lineText, linesOf, linksOf, marked, MARKS, PANEL_LEVEL, short, textOf, tidy, together, words, type Block, type Cell, type Line, type Link, type Mark, type Marks, type OldPicture, type Picture, type Run } from './blocks.js';
import { announces, asMeant, countedTwice, headsContents, typedContents } from './habits.js';
import { Sight, written } from './hidden.js';
import { checkLines, treeOf } from './html.js';
import { isOwnFile } from './pictures.js';
import { endsIn, fromBuilder, isBlock, isFrame, meaningOf, shortcodesIn, type Meaning, type Shortcode } from './shortcodes.js';
import { above, address, all, before, BLOCKS, every, fill, find, HEADING, isCaption, isText, nameOf, note, PANEL, PICTURE_FILE, readNow, SLIDER, textBehind, TWICE, wordsOf, type Held, type Node } from './tree.js';
import { pathOn } from './visits.js';
import { asOne, finish, ornamentIn, widgetIn } from './widgets.js';

/** `kind` in one or two words ("form", "map"), `what` it was, `after` the text it stood behind. */
export interface Lost { kind: string; what: string; after?: string }
export interface Destinations {
  /** Where a picture is now; undefined: nowhere, so it is left out. */
  picture?: (p: OldPicture) => { src: string; alt?: string } | undefined;
  /** Where a link leads now; undefined: nowhere, so only its text stays. */
  link?: (href: string) => string | undefined;
  /** The picture that the page shows above the text: not a second time as the first thing in it. */
  cover?: string;
}
export interface CleanText {
  pictures: OldPicture[];
  /** Every web address that a link names, each once. */
  links: string[];
  lost: Lost[];
  /** What was no part of the text, and how often: share buttons, tables of contents, ads. */
  leftOut: Record<string, number>;
  /** The words alone. */
  text: string;
  /** Addresses of the players of its films. */
  films: string[];
  /** Shortcodes stand in it that a plugin of the old website turns into something: its public page may show more than this text does. */
  unrun: boolean;
  /** Nothing of its own stands in it, or only some words around something that does not come over, like a list of articles. */
  bare: boolean;
  html(to?: Destinations): string;
}

interface Pic { pic: OldPicture; link?: Link }

// ---------- what to look for ----------

/** Put into a text by a plugin or the theme, and not needed or made again by the new website: counted, not named one by one. */
const LEFT_OUT: [RegExp, string][] = [
  [/ez-toc(?!-section)|\bmce-toc\b|lwptoc|toc_container|rank-math-toc|table-?of-?contents?|aioseo-toc|simpletoc|uagb-toc|ftwp-container|\btoc-(?:box|wrap|list|container)/i, 'tables of contents'],
  [/sharedaddy|sd-sharing|addtoany|a2a_kit|heateor|essb_|mashsb|swp_social|social-?shar|\bshar(?:e|ing)-?(?:button|icon|box|bar|link|post)s?|shareaholic|\bssba|\bapss-|et_social|\bfb-(?:like|share|save|send)|zalo-(?:share|follow)|twitter-share|\bsocial-(?:icons|links?|media)|elementor-(?:widget-)?(?:share|social)|\bsfsi|simplesocial/i, 'share buttons'],
  [/jp-relatedposts|yarpp|crp_related|rp4wp|related-?(?:posts?|articles?|content)/i, 'related articles'],
  [/adsbygoogle|ai-viewport|\bcode-block-\d|adinserter|\badvads|\bquads-|\bad-(?:container|wrapper|slot|unit|banner)|google-auto-placed/i, 'ads'],
  [/kk-star|\brmp-|post-?ratings|\byasr-|\bgdrts|rating-stars/i, 'star ratings'],
  [/fb-comments|disqus|comment-?respond|comments-area/i, 'comments'],
  [/author-?box|saboxplugin|abh_box|post-?views|\bentry-meta|\bpost-meta|post-?navigation|\bbreadcrumbs?\b/i, 'lines of the theme'],
];
/** Links that share a page, as people typed them below a text before there were buttons for it. */
const SHARES = /^https?:\/\/(?:[\w-]+\.)*(?:facebook\.com\/(?:sharer|share|dialog)|(?:twitter|x)\.com\/(?:intent|share|home)|pinterest\.[a-z.]{2,6}\/pin\/create|linkedin\.com\/(?:share|sharing|cws)|(?:wa\.me|whatsapp\.com)\/|(?:t|telegram)\.me\/share|reddit\.com\/submit|tumblr\.com\/(?:share|widgets)|vk\.com\/share|getpocket\.com\/|line\.me\/|flipboard\.com\/|xing\.com\/)|^mailto:\?/i;
/** What worked on the old website and does not come over: named with its place in the text. */
const LOST: [RegExp, string][] = [
  [/wpcf7|wpforms|gform_|gravityforms?|ninja[-_]forms?|nf-form|fluentform|forminator|frm_form|formidable|elementor-(?:widget-)?form|et_pb_(?:contact|signup)|mc4wp|mailpoet|newsletter|\btnp\b|hs-form|block-search|formcraft|caldera|happyforms|everest-forms|contact-?form|hubspot|typeform/i, 'form'],
  [/\bwoocommerce\b|wc-block|block-woocommerce|\bproducts?\b|products?[-_](?:category|grid)|add_to_cart|\bedd_|ux_products/i, 'shop list'],
  [/wpgmza|gmaps|google-?_?maps?\b|et_pb_map|\bmpc-map\b|jetpack-map|leaflet|mapp-canvas|osm_map|\bux_map\b/i, 'map'],
  [/latest-posts|block-query|vc_basic_grid|vc_(?:masonry_)?grid|elementor-(?:widget-)?(?:posts|loop)|et_pb_(?:blog|portfolio)\b|display-posts|latest-comments|block-(?:rss|archives|categories|tag-cloud)|(?:blog|carousel|grid|masonry|slider|list|tiles?|loop|timeline)[-_]posts?\b|posts?[-_](?:carousel|grid|masonry|slider|list|tiles?|loop|timeline)\b|recent-?_?posts|fusion[-_]blog|\bmpc-single-post\b|\brt-tpg|\bpt-cv-/i, 'list of articles'],
  [/wp-polls|yop-poll|\bpoll\b|quizz?\b|wpProQuiz|\bqsm/i, 'poll or quiz'],
  [/countdown/i, 'countdown'],
];
/** Pictures that somebody turned over like pages, or that stood beside each other. */
const GALLERY = new RegExp(`${SLIDER.source}|gallery|grid[-_]images?|image[-_]grid`, 'i');
/** A column that leaves room for another one beside it, as page builders and themes call it: less than twelve of twelve parts, or than all of the row. */
const COLUMN = /\bwp-block-column(?![\w-])|\belementor-col-(?!100)\d|\b(?:et_pb|fusion_builder)_column_(?!4_4|1_1)\d_\d|(?:^|[\s_])(?:col-(?:\w\w-)?|medium-|large-)(?:[1-9]|1[01])(?!\d)/i;
/** The words to click on, above a part that opens. */
const PANEL_TITLE = /(?:accordion|toggle|\btabs?(?![a-z])|panel|spoiler|collapse|faq)[-_]*(?:[a-z]{1,30}[-_]+){0,9}(?:title|head|header|heading|question|label)\b/i;
const FIGURE = /\bwp-caption\b(?!-)|\bgallery-item\b|\bwp-block-image\b/i;
/** Only for phones; most often the same stands beside it for computers. */
const FOR_PHONES = /elementor-hidden-desktop|vc_hidden-lg|\bhide-for-(?:large|medium)|\bhidden-(?:lg|md)\b|show-for-small|mobile-only/i;
/** Scripts that count visitors, sell ads or draw what stands in the text anyway. */
const KNOWN_SCRIPT = /google|gstatic|doubleclick|facebook|fbcdn|twitter|instagram|tiktok|pinterest|youtube|vimeo|cloudflare|jquery|hotjar|clarity|addtoany|sharethis|addthis|disqus|wp-(?:includes|content)/i;

const NOTHING = new Set(['style', 'template', 'link', 'meta', 'title', 'head', 'svg', 'canvas', 'source', 'track', 'param', 'input', 'select', 'textarea', 'datalist', 'progress', 'meter', 'area', 'col', 'colgroup', 'rp']);
const TAGS_OF: [Mark, string][] = [['strong', 'b strong'], ['em', 'i em'], ['u', 'u ins'], ['s', 's strike del'], ['code', 'code kbd samp tt'], ['sup', 'sup'], ['sub', 'sub']];
const MARK: Record<string, Mark> = Object.fromEntries(TAGS_OF.flatMap(([mark, tags]) => tags.split(' ').map((tag) => [tag, mark])));
const FILM_FILE = /\.(?:mp4|m4v|webm)(?:[?#]|$)/i;

/** What the frame of another website is, for whoever has to find something in its place. */
function frameKind(address: string): string {
  const src = address.slice(0, 2000);
  if (/google\.[a-z.]+\/maps|maps\.google|openstreetmap|bing\.com\/maps/i.test(src)) return 'map';
  if (/docs\.google\.com\/forms|forms\.(?:gle|office\.com)|typeform|jotform/i.test(src)) return 'form';
  if (/spotify|soundcloud|podcasts?\.|anchor\.fm|mixcloud/i.test(src)) return 'audio';
  if (/docs\.google\.com|drive\.google\.com|slideshare|scribd|issuu|\.pdf(?:[?#]|$)/i.test(src)) return 'file';
  return 'embed';
}

// ---------- small helpers ----------

/** `to.push(...more)`, which fails with some hundred thousand at once. */
const into = <T>(to: T[], more: T[]): void => { for (const x of more) to.push(x); };

/** Text of a program: every line break counts, also one that a tag makes. */
function codeText(n: Node): string {
  const out: string[] = [];
  const read = (x: Node): void => {
    if (isText(x)) return x.value ? void out.push(x.value) : undefined;
    if (x.tagName === 'br') return void out.push('\n');
    const from = out.length;
    for (const c of x.childNodes ?? []) read(c);
    if (/^(?:p|div|li|tr)$/.test(x.tagName) && out.length > from && !out.at(-1)!.endsWith('\n')) out.push('\n');
  };
  read(n);
  return out.join('');
}
const pre = (text: string): Block => ({ is: 'pre', text: text.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd() });

const paragraph = (text: string, marks: Marks = {}): Block => ({ is: 'p', line: [{ text: words(text), marks }] });

/** What all parts of one text share. */
interface Shared { base: string; /** What the links to a place in the same text can lead to: the names of its headings (placeOf). */ places: Set<string>; /** Line breaks count, as WordPress stores a text of its old editor. */ lines: boolean; ends: Set<string>; tabs: Map<Node, string>; sight: Sight; words: string; pictures: Map<string, OldPicture>; /** Their addresses. */ srcs: Set<string>; lost: Lost[]; /** Lost too, and not named one by one. */ more: number; leftOut: Record<string, number>; aboveContents: Set<Block>; unrun: boolean; last: string; /** Parts of their own around the present one. */ depth: number; /** Texts for phones that were looked for a second time. */ looked: number; /** The places that links in this text ask for, and what old links call the next words. */ asked: Set<string>; here?: string; inWidget?: boolean; inGallery?: boolean }
/** Behind a shortcode that is lost, and what stood in it is not. */
const WORDS_CAME = ': only its words came';
/** So many things that do not come over are named one by one, and so many shortcodes wait for their end at the same time. */
const NAMED = 300, OPEN = 10;

/** Takes in what the walk finds and makes blocks of it. What stands between two blocks is a line: a paragraph, or a heading while `level` is set. */
class Flow {
  blocks: Block[] = [];
  line: (Run | 'br' | Pic)[] = [];
  level = 0;
  /** The id of the next heading (placeOf). */
  place?: string;
  /** Shortcodes that wait for their end. */
  private open: { name: string; what: Extract<Meaning, { is: 'open' }>; blocks: number; line: number }[] = [];
  constructor(readonly all: Shared) {}

  add(b: Block): void {
    this.end();
    // The same film again is the player for browsers without scripts.
    const last = this.blocks.at(-1);
    if (b.is === 'video' && last?.is === 'video' && last.src === b.src) last.title ||= b.title;
    else if (b.is !== 'hr' || last?.is !== 'hr') this.blocks.push(b);
  }
  /** Takes over the blocks of a part. The longer list stays: many parts in each other would copy it again and again. */
  take(more: Block[]): void { if (more.length > this.blocks.length) this.blocks = this.blocks.concat(more); else into(this.blocks, more); }
  /** The words before this place. The beginning of a line is enough to find it. */
  private after(): { after?: string } {
    const begin = this.line.slice(0, 50).flatMap((r): Line => (r === 'br' ? [r] : 'text' in r ? [{ ...r, text: r.text.slice(0, 500) }] : [])), after = lineText(tidy(begin)) || this.all.last;
    return after ? { after: short(after, 60) } : {};
  }
  /** `left`: it stands in the text all the same, or was only there to look nice. Then the line that announces it stays too. */
  lose(kind: string, what: string, left = false): void {
    if (this.all.lost.length >= NAMED) return void this.all.more++;
    const x: Lost = { kind, what: short(words(what), 120), ...this.after() }, had = this.all.lost.find((y) => y.kind === x.kind && y.what === x.what && y.after === x.after);
    if (!had) this.all.lost.push(x);
    const above = left ? undefined : this.announced();
    if (above) above.line = marked(above.line, { announced: had ?? x });
  }
  /** The line right above this place, when it says what stands here. */
  announced(): Extract<Block, { is: 'p' }> | undefined {
    const last = this.blocks.at(-1);
    return last?.is === 'p' && announces(last.line) && this.line.length < 20 && this.line.every((r) => r === 'br' || ('text' in r && !r.text.trim())) ? last : undefined;
  }
  leftOut(what: string): void { this.all.leftOut[what] = (this.all.leftOut[what] ?? 0) + 1; }
  /** A table of contents goes, and the words above it when nothing else stands below them. */
  contents(): void {
    this.leftOut('tables of contents');
    const last = this.blocks.at(-1);
    if (last && headsContents(last)) this.all.aboveContents.add(last);
  }

  /** The line is over. */
  end(): void {
    const parts = this.line;
    let line: Line = [];
    this.line = [];
    const close = () => {
      const now = tidy(line);
      line = [];
      if (now.length) this.close(now);
    };
    // Line breaks right before another one.
    const ends = new Set<number>();
    for (let i = parts.length - 1, next = false; i >= 0; i--) {
      const r = parts[i]!;
      if (r === 'br') { if (next) ends.add(i); next = true; } else if ('pic' in r || r.text.trim()) next = false;
    }
    parts.forEach((r, i) => {
      if (r !== 'br' && 'pic' in r) { close(); this.blocks.push({ is: 'pic', ...r, caption: [] }); return; }
      // Two line breaks in a row are the end of a paragraph.
      if (r === 'br' && ends.has(i)) close(); else line.push(r);
    });
    close();
  }
  /** Nothing but links that share this very article, with a few words beside them. */
  private shares(line: Line): boolean {
    const own = tryDecode(this.all.base.replace(/^https?:\/\/(?:www\.)?|\/$/g, '')), links = line.flatMap((r) => (r !== 'br' && r.marks.link) || []);
    return !!own && links.length > 0 && links.every((l) => SHARES.test(l.href) && !!tryDecode(l.href)?.includes(own)) && isShort(line.filter((r) => r !== 'br' && !r.marks.link), 60);
  }
  private close(line: Line): void {
    if (!this.level && this.shares(line)) return this.leftOut('share buttons');
    const text = this.all.last = lineText(line);
    // An address alone in its line: WordPress makes a player of it, else it is a link.
    const address = /^https?:\/\/\S+$/.test(text) ? text : undefined, film = address && videoOf(address), link = address ? { href: address } : undefined;
    if (film) this.add({ is: 'video', src: film, title: '' });
    // A heading is bold by itself, and has one line.
    else if (this.level) {
      this.blocks.push({ is: 'h', level: this.level, line: (allBold(line) ? marked(line, { strong: false }) : line).map((r) => (r === 'br' ? { text: ' ', marks: {} } : r)), ...(this.place ? { id: this.place } : {}) });
      this.place = undefined;
    // One link for all pieces of the line: it can have thousands, and the address thousands of letters.
    } else this.blocks.push({ is: 'p', line: link ? line.map((r) => (r === 'br' || r.marks.link ? r : { ...r, marks: { ...r.marks, link } })) : line });
  }
  /** The same picture is one, wherever it stands in the text. `to`: where it leads. */
  private one(p: OldPicture, to?: string): OldPicture | undefined {
    if (p.src) try { p.src = new URL(p.src, this.all.base).href; this.all.srcs.add(p.src); } catch { return undefined; }
    if (to && p.src && isOwnFile(to, p.src)) p.large = to;
    const key = p.id ? `#${p.id}` : p.large ?? p.src!, had = this.all.pictures.get(key);
    // Its file may be gone, and then somebody looks for its place.
    if (!had) { if (this.all.pictures.size < NAMED) Object.assign(p, this.after()); this.all.pictures.set(key, p); return p; }
    had.src ??= p.src;
    had.alt ||= p.alt;
    had.large ??= p.large;
    return had;
  }
  picture(p: OldPicture, link?: Link): void {
    const pic = this.one(p, link?.href);
    if (pic) this.line.push({ pic, ...(link ? { link } : {}) });
  }
  film(p: OldPicture, still?: string): void {
    const pic = this.one(p), poster = still ? this.one({ src: still, alt: '' }) : undefined;
    if (pic) this.add({ is: 'film', pic, ...(poster ? { poster } : {}) });
  }

  private heard: { line?: object; at: number; words: boolean } = { at: 0, words: false };
  /** Words stand in the line. */
  get speaks(): boolean {
    if (this.heard.line !== this.line) this.heard = { line: this.line, at: 0, words: false };
    for (const { line, heard } = this; !heard.words && heard.at < line.length; heard.at++) { const r = line[heard.at]!; heard.words = r !== 'br' && 'text' in r && !!r.text.trim(); }
    return this.heard.words;
  }

  begin(name: string, what: Extract<Meaning, { is: 'open' }>): void {
    if (!/^(?:caption|link)$/.test(what.what)) this.end();
    if (this.open.length < OPEN) this.open.push({ name, what, blocks: this.blocks.length, line: this.line.length });
  }
  finish(name: string): void {
    const i = this.open.findLastIndex((x) => x.name === name);
    if (i < 0) return isBlock(name) && !this.level ? this.end() : undefined;
    const { what, blocks: from, line: at } = this.open.splice(i)[0]!;
    if (what.what === 'caption' || what.what === 'link') {
      const parts = this.line.splice(at), pic = parts.find((r): r is Pic => r !== 'br' && 'pic' in r), line = parts.filter((r): r is Run | 'br' => r === 'br' || 'text' in r);
      const link = what.href ? toLink(what.href, this.all) : undefined;
      if (what.what === 'link') into(this.line, [...marked(line, { link }), ...(pic ? [{ ...pic, link }] : [])]);
      else if (pic) { this.add({ is: 'pic', ...pic, caption: tidy(line) }); } else into(this.line, line);
      return;
    }
    this.end();
    const inside = this.blocks.splice(from);
    if (what.what === 'heading') return into(this.blocks, inside.map((b): Block => (b.is === 'p' ? { is: 'h', level: what.level ?? 2, line: b.line } : b)));
    const text = inside.map((b) => (b.is === 'p' ? b.line.map((r) => (r === 'br' ? '\n' : r.text)).join('') : textOf(b))).join('\n\n').trim();
    if (what.what === 'code') this.add(pre(text));
    else if (what.what === 'html') {
      let html = '';
      try { html = new TextDecoder().decode(base64Decode(text)); } catch { /* there is no code in it */ }
      const root = treeOf(tryDecode(html) ?? html);
      note(root, this.all.base);
      for (const x of placesIn(root)) this.all.places.add(x);
      each(root, this, {});
      this.end();
    } else if (videoOf(text)) this.add({ is: 'video', src: videoOf(text)!, title: '' });
    else if (PICTURE_FILE.test(text)) { this.picture({ src: text, alt: '' }); this.end(); }
    else into(this.blocks, inside);
  }
}

/** An e-mail address that Cloudflare writes in numbers: the first one is mixed into all others. */
function mailIn(hex: string | undefined): string | undefined {
  const [key, ...rest] = /^(?:[0-9a-f]{2}){6,}$/i.test(hex ?? '') ? hex!.match(/../g)!.map((x) => parseInt(x, 16)) : [];
  const mail = tryDecode(rest.map((n) => `%${(n ^ key!).toString(16).padStart(2, '0')}`).join(''));
  return mail && /^[^\s@]+@[^\s@]+$/.test(mail) ? mail : undefined;
}
/** undefined: it leads nowhere. */
function toLink(href: string, { base, places }: Pick<Shared, 'base' | 'places'>, rel = ''): Link | undefined {
  const mail = mailIn(/\/cdn-cgi\/l\/email-protection#([0-9a-f]+)$/i.exec(href)?.[1]), at = mail ? `mailto:${mail}` : href.trim();
  if (!at || dangerousUrl(at)) return undefined;
  if (/^(?:tel|mailto|sms):/i.test(at)) return { href: at };
  const placeIn = (name: string): string | undefined => { const place = placeNamed(name); return place && places.has(place) ? place : undefined; };
  if (at.startsWith('#')) { const place = placeIn(at.slice(1)); return place ? { href: '', place } : undefined; }
  let u: URL;
  try { u = new URL(at, base); } catch { return undefined; }
  const keep = rel.toLowerCase().split(/\s+/).filter((r) => /^(?:nofollow|sponsored|ugc)$/.test(r)).join(' ');
  const place = u.hash.length > 1 && u.search === URL.parse(base)?.search && pathOn(base, u.href) === pathOn(base, base) ? placeIn(u.hash.slice(1)) : undefined;
  return /^https?:$/.test(u.protocol) ? { href: u.href, ...(keep ? { rel: keep } : {}), ...(/\battachment\b/i.test(rel) ? { toPicture: true } : {}), ...(place ? { place } : {}) } : undefined;
}

// ---------- places that links lead to ----------

/** The name of a place as a heading has it here and a link leads to it: letters, digits, dots, _ and -, which also stands for a space. In an address it may stand in percent codes. */
export function placeNamed(name: string | undefined): string | undefined {
  const is = name && tryDecode(name)?.trim().replace(/\s+/g, '-');
  return is && /^[\p{L}\p{M}\p{N}._-]{1,200}$/u.test(is) && !/^(?:main$|kz-)/.test(is) ? is : undefined;
}
/** What the old links to a heading name: its own id, else that of a word in it, else that of an anchor right before it. */
function placeOf(heading: Node): string | undefined {
  const named = (n: Node) => placeNamed(getAttr(n, 'id')) ?? (n.tagName === 'a' ? placeNamed(getAttr(n, 'name')) : undefined);
  const inside = (n: Node): string | undefined => {
    for (const c of childEls(n)) { const x = HEADING.test(c.tagName) ? undefined : (/^(?:a|span)$/.test(c.tagName) ? named(c) : undefined) ?? inside(c); if (x) return x; }
    return undefined;
  };
  const beside: Node[] = heading.parentNode.childNodes;
  let at = heading.at - 1;
  while (at >= 0 && (isText(beside[at]) ? !words(beside[at].value) : !beside[at].tagName)) at--;
  const last = beside[at];
  return named(heading) ?? inside(heading) ?? (last?.tagName && !wordsOf(last) && !last.held.pictures ? inside({ childNodes: [last] }) : undefined);
}
/**
 * What old links call the next words, for a line that becomes a heading later (asMeant): an anchor before them or around them, or the id of their paragraph; that
 * of anything else only where a link of this text asks for it.
 */
function namesNext(n: Node, tag: string, all: Shared): void {
  const name = placeNamed(getAttr(n, 'id')) ?? (tag === 'a' ? placeNamed(getAttr(n, 'name')) : undefined);
  if (name && (all.asked.has(name) || (/^(?:a|span|p)$/.test(tag) && !(all.here && all.asked.has(all.here))))) all.here = name;
}
/** The next words have the name that waits for them. */
function placed(text: string, f: Flow, m: Marks): Marks {
  const { here } = f.all;
  if (!here || f.level || !text.trim()) return m;
  f.all.here = undefined;
  return { ...m, place: here };
}
const placesIn = (root: Node): string[] => every(root).flatMap((x) => (HEADING.test(x.tagName) ? placeOf(x) ?? [] : []));

// ---------- the walk ----------

const each = (n: Node, f: Flow, m: Marks): void => { for (const c of n.childNodes ?? []) walk(c, f, m); };
/** What stands in a part of its own: a list item, a cell, a quote. */
function part(n: Node, f: Flow, m: Marks): Block[] {
  const own = new Flow(f.all);
  f.all.depth++;
  each(n, own, m);
  own.end();
  f.all.depth--;
  // What a table only holds in place goes on to the part around it, which looks at it once more. Four in each other are enough.
  return f.all.depth < 4 ? withCode(own.blocks, /^t[dh]$/.test(n.tagName)) : own.blocks;
}
/** An element with a line of its own, or several. */
function ownLine(n: Node, f: Flow, m: Marks, level = f.level): void {
  const was = f.level;
  f.end();
  f.level = level;
  each(n, f, m);
  f.end();
  f.level = was;
}

/** Sizes of letters in pixels: the words of CSS, the names that WordPress gives them, and those of <font>. */
const SIZES: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48 }, PRESETS: Record<string, number> = { small: 13, medium: 20, large: 36, 'x-large': 42, 'xx-large': 42, huge: 42 };
/** How the words of an element look: how large, and whether in the middle. */
function looks(n: Node, tag: string, name: string, style: string, m: Marks): Marks {
  const [, count, unit, word] = /(?:^|;)\s*font-size:\s*(?:([\d.]+)(px|pt|em|rem|%)|([a-z-]+))/i.exec(style) ?? [], around = m.size ?? 16;
  const font = tag === 'font' ? /^([+-]?)(\d)$/.exec(getAttr(n, 'size')?.trim() ?? '') : undefined, preset = /\bhas-([a-z-]{1,20})-font-size\b/.exec(name)?.[1];
  const size = count ? Number(count) * ({ px: 1, pt: 4 / 3, em: around, rem: 16, '%': around / 100 } as Record<string, number>)[unit!.toLowerCase()]! : word ? SIZES[word.toLowerCase()]
    : font ? Object.values(SIZES)[(font[1] ? 3 + Number(font[1] + font[2]) : Number(font[2]))] : preset ? PRESETS[preset] : tag === 'big' ? around * 1.2 : undefined;
  const align = /(?:^|;)\s*text-align:\s*([a-z-]+)/i.exec(style)?.[1] ?? (tag === 'center' ? tag : /^(?:p|div|t[dhr]|h[1-6])$/.test(tag) ? getAttr(n, 'align') : undefined) ?? /\b(?:has-text-align|text)-(center|left|right)\b/.exec(name)?.[1];
  return size || align ? { ...m, ...(size ? { size: Math.round(size) } : {}), ...(align ? { centre: /center/i.test(align) } : {}) } : m;
}

function walk(n: Node, f: Flow, m: Marks): void {
  if (isText(n)) return text(n, f, m);
  if (n.nodeName === '#comment') return blockNote(n.data, f);
  const tag: string | undefined = n.tagName;
  if (!tag) return;
  if (tag === 'script') return script(n, f);
  const name = nameOf(n), style = getAttr(n, 'style') ?? '', tab = f.all.tabs.get(n), mail = mailIn(getAttr(n, 'data-cfemail'));
  if (tab === '') return;
  if (tab) f.add({ is: 'h', level: PANEL_LEVEL, line: [{ text: tab, marks: {} }] });
  if (mail) return void f.line.push({ text: mail, marks: tag === 'a' ? { ...m, link: { href: `mailto:${mail}` } } : m });
  // A part with a title to click on opens.
  if ((!tab && unseen(n, f)) || skipped(n, name, f) || NOTHING.has(tag) || (!f.level && (gallery(n, name, f, m) || widget(n, name, f, m)))) return;
  m = looks(n, tag, name, style, m);
  if (tag === 'figure' || FIGURE.test(name)) return figure(n, f, m);
  if (HEADING.test(tag)) { f.end(); f.all.here = undefined; f.place = placeOf(n); ownLine(n, f, m, Number(tag[1])); f.place = undefined; return; }
  if (!f.level) namesNext(n, tag, f.all);
  if (MARK[tag] === 'code' && alone(n) && codeText(n).trim().includes('\n')) return f.add(pre(codeText(n)));
  if (MARK[tag]) return each(n, f, { ...m, [MARK[tag]]: !(MARK[tag] === 'strong' && /font-weight:\s*(?:normal|[1-5]00)/i.test(style)) });
  if ((PANEL_TITLE.test(name) || tag === 'summary') && !n.held.headings) return ownLine(n, f, m, f.level || PANEL_LEVEL);
  switch (tag) {
    case 'br': f.line.push('br'); return;
    case 'hr': return f.add({ is: 'hr' });
    case 'img': case 'amp-img': return picture(n, f, m);
    case 'a': {
      const href = getAttr(n, 'href') ?? '', link = toLink(href, f.all, getAttr(n, 'rel')), place = link ? undefined : placeNamed(/^\s*#(.+)/.exec(href)?.[1]);
      return each(n, f, { ...m, link, ...(place ? { towards: { href: '', place } } : {}) });
    }
    case 'ul': case 'ol': case 'menu': f.end(); if (isContents(n)) f.contents(); else into(f.blocks, list(n, f, m)); return;
    // Without its list: the items that follow each other are one.
    case 'li': {
      f.end();
      const item = plain(part(n, f, m)), last = f.blocks.at(-1);
      if (!item.length) return;
      if (last?.is === 'list' && last.start === undefined && before(n)?.tagName === 'li') last.items.push(item); else f.blocks.push({ is: 'list', items: [item] });
      return;
    }
    case 'blockquote': { f.end(); const blocks = plain(part(n, f, m)); if (blocks.length) f.blocks.push({ is: 'quote', blocks }); return; }
    case 'pre': {
      const code = codeText(n);
      if (!code.trim()) return;
      if (!/\bwp-block-verse\b/.test(name)) return f.add(pre(code));
      f.end();
      code.trim().split('\n').forEach((x, i) => f.line.push(...(i ? ['br' as const] : []), { text: x, marks: m }));
      return f.end();
    }
    case 'table': return table(n, f, m);
    case 'iframe': case 'embed': case 'object': return frame(n, f);
    case 'video': case 'audio': return player(tag, address(n) ?? all(n, (x) => x.tagName === 'source').map(address).sort((a, b) => Number(FILM_FILE.test(b ?? '')) - Number(FILM_FILE.test(a ?? '')))[0], words(getAttr(n, 'title') ?? ''), f, getAttr(n, 'poster'));
    // The picture or player for browsers without scripts. The others get it from the element beside it.
    case 'noscript': for (const x of all(n, (y) => /^(?:img|iframe)$/.test(y.tagName))) if (x.tagName === 'iframe' || !known(x, f)) walk(x, f, m); return;
    case 'form': f.end(); return f.lose('form', formName(n, name));
    case 'nav': return f.leftOut('menus');
    case 'button': return [name, ...above(n, 3).map(nameOf)].some((x) => PANEL.test(x)) ? ownLine(n, f, m, f.level || PANEL_LEVEL) : amidWords(n) ? each(n, f, m) : undefined;
    case 'dt': return ownLine(n, f, { ...m, strong: true });
    // How a Japanese word is read stands above it; in one line it stands behind it.
    case 'rt': { const said = wordsOf(n); if (said) f.line.push({ text: `(${said})`, marks: m }); return; }
  }
  if (BLOCKS.has(tag)) return ownLine(n, f, m);
  each(n, f, style ? { ...m, ...(/font-weight:\s*(?:bold|[6-9]00)/i.test(style) ? { strong: true } : {}), ...(/font-style:\s*italic/i.test(style) ? { em: true } : {}), ...(/line-through/i.test(style) ? { s: true } : {}) } : m);
}

/** A table of contents that somebody has made by hand: all of its links lead to parts of the same text. */
const isContents = (n: Node): boolean => { const { links, away, linked, words } = n.held as Held; return links > 2 && !away && words.length < (linked - 1) * 1.2; };

/** No words stand beside it in its line. */
function alone(n: Node): boolean {
  const beside: Node[] = n.parentNode.childNodes;
  const free = (step: number): boolean => {
    let i = n.at + step;
    while (beside[i] && !(isText(beside[i]) ? words(beside[i].value) : beside[i].tagName && beside[i].tagName !== 'br')) i += step;
    const tag = beside[i]?.tagName;
    return !beside[i] || BLOCKS.has(tag) || HEADING.test(tag) || /^(?:ul|ol|pre|table|figure|blockquote|hr)$/.test(tag);
  };
  return free(-1) && free(1);
}
/** "Press Save to go on": a sentence that a button stands in needs its word. One behind "Was this helpful?" belongs to no sentence. */
function amidWords(n: Node): boolean {
  const [said, on] = [-1, 1].map((step) => { const x = n.parentNode.childNodes[n.at + step]; return x && isText(x) ? x.value as string : ''; });
  return /[\p{L}\p{N}]/u.test(said!) && /^\s*[\p{L}\p{N}.,;:!?…。、，；：！？।]/u.test(on!);
}
/** `part` stands in `text` two times. */
const twice = (text: string, part: string): boolean => { const at = text.indexOf(part); return at >= 0 && text.indexOf(part, at + part.length) >= 0; };

/** True: nobody saw it on the old website, or it says for phones what stands there anyway. What a screen reader says of it needs no mention. */
function unseen(n: Node, f: Flow): boolean {
  const how = TWICE.test(nameOf(n)) ? undefined : f.all.sight.of(n), said = how ? wordsOf(n) : '';
  if (how === 'copy') return !!said && f.all.looked++ < 300 && twice(f.all.words, said);
  if (how && said) f.lose(how, said);
  return !!how;
}
/** True: the element is dealt with, because it is no part of the text or cannot come over. */
function skipped(n: Node, name: string, f: Flow): boolean {
  if (!name) return false;
  if (TWICE.test(name)) return true;
  if (FOR_PHONES.test(name)) { const said = wordsOf(n); if (said && f.all.looked++ < 300 && twice(f.all.words, said)) return true; }
  // The first letter of a text in a box of its own: without it the text begins in the middle of a word. The one before it may have come into this box just now.
  const letter = /drop-?cap/i.test(name) && n.held.elements < 20 ? readNow(n) : '';
  if (/^\p{L}\p{M}*$/u.test(letter)) {
    const rest = textBehind(n);
    if (rest && /^\s*[\p{L}\p{M}]/u.test(rest.value)) { rest.value = letter + rest.value.trimStart(); fill(n, ''); }
  }
  if (n.held.fields && /crayon-syntax|urvanov-syntax/i.test(name)) {
    f.add(pre(codeText(find(n, (x) => x.tagName === 'textarea'))));
    return true;
  }
  // An element around most of the text is a frame of the page, whatever it is called.
  const small = () => wordsOf(n).length <= Math.max(200, f.all.words.length * 0.6);
  const out = LEFT_OUT.find(([re]) => re.test(name));
  if (out && small()) { f.leftOut(out[1]); return true; }
  // A list of articles or goods is made of links, each with some words. More words than that are the text itself.
  const lost = LOST.find(([re]) => re.test(name)), list = () => !/list/.test(lost![1]) || wordsOf(n).length <= 400 * n.held.links;
  if (lost && small() && list()) {
    const inFrame = find(n, (x) => x.tagName === 'iframe');
    f.end();
    f.lose(lost[1], (inFrame && address(inFrame)) ?? (lost[1] === 'form' ? formName(n, name) : name.split(/\s+/).find((c) => lost[0].test(c)) ?? name));
    return true;
  }
  if (/\bwp-playlist\b/.test(name)) {
    let tracks: { src?: unknown; title?: unknown }[] = [];
    try { tracks = JSON.parse(all(n, (x) => /wp-playlist-script/.test(nameOf(x))).map(codeText)[0] ?? '').tracks; } catch { /* its list for browsers without scripts says the same */ }
    if (!Array.isArray(tracks) || !tracks.length) tracks = all(n, (x) => x.tagName === 'a').map((a) => ({ src: getAttr(a, 'href'), title: wordsOf(a) }));
    for (const x of tracks) player(/video/.test(name) ? 'video' : 'audio', String(x.src ?? ''), words(String(x.title ?? '')), f);
    return true;
  }
  const film = filmIn(n, name);
  if (film) f.add({ is: 'video', ...film });
  return !!film;
}

/** Columns that stood beside each other, with one picture in each. */
const beside = (n: Node): boolean => { const own = childEls(n).filter((c) => c.held?.pics.length); return own.length > 1 && own.every((c) => c.held.pics.length < 2 && COLUMN.test(nameOf(c))); };
/** Pictures that stood beside each other, or that somebody turned over, stay one block when nothing but their captions stands with them. True: it is dealt with. */
function gallery(n: Node, name: string, f: Flow, m: Marks): boolean {
  const { pics, says, slides } = n.held as Held;
  if (f.all.inGallery || pics.length < 2 || !(GALLERY.test(name) || beside(n))) return false;
  f.end();
  let pure = false;
  if (!says) {
    f.all.inGallery = true;
    const blocks = part({ childNodes: [n] }, f, m);
    f.all.inGallery = false;
    // Behind them can stand a caption for all.
    const end = blocks.at(-1)?.is === 'p' ? blocks.splice(-1) : [], found = blocks.filter((b): b is Picture => b.is === 'pic');
    pure = found.length === blocks.length;
    f.take(pure ? together(found) : blocks);
    f.take(end);
  }
  if (!pure && slides && !n.parentNode.held?.slides) f.lose('slider', `its ${new Set(all(n, (x) => x.tagName === 'img').map(address)).size} pictures stand one below the other`, true);
  return !says;
}

/** With so much in it an element is no block of a page builder but a part of the page. */
const isLong = ({ elements, words }: Held): boolean => elements + words.length / 10 > 2000;
/** A block of a page builder that is one thing. True: it stands in the text, as one paragraph or list, and is named for a person to look at. */
function widget(n: Node, name: string, f: Flow, m: Marks): boolean {
  const kind = f.all.inWidget ? undefined : widgetIn(name), ornament = kind || f.all.inWidget ? undefined : ornamentIn(name);
  if (ornament && f.announced() && !wordsOf(n) && !n.held.pictures) f.lose('block of a page builder', ornament, true);
  if (!kind || isLong(n.held)) return false;
  f.end();
  const { last } = f.all, link = (a: Node) => toLink(getAttr(a, 'href') ?? '', f.all, getAttr(a, 'rel')), before = wordsOf(n);
  const again = () => note(n, f.all.base);
  const gone = finish(n, kind, (a) => !!link(a), again);
  again();
  f.all.inWidget = true;
  const { blocks, sample } = asOne(part(n, f, n.tagName === 'a' ? { ...m, link: link(n) } : m), kind);
  f.all.inWidget = false;
  const text = words(blocks.map(textOf).join(' ')) || before;
  // Where the rest of it stays, the words of a button that went have to be named too.
  const without = blocks.length && gone.length ? ` without ${[...new Set(gone)].slice(0, 3).map((x) => `"${short(x, 30)}"`).join(', ')}` : '';
  if ((sample || without) && /[\p{L}\p{N}]/u.test(text)) { const now = f.all.last; f.all.last = last; f.lose('block of a page builder', `${kind}${without}: ${text}`, !!blocks.length); f.all.last = now; }
  f.take(blocks);
  return true;
}

/** What a form asks for says more than the name of its plugin. */
function formName(n: Node, name: string): string {
  const fields = new Set<string>();
  const look = (el: Node) => { for (const c of childEls(el)) { fields.add(words(getAttr(c, 'placeholder') ?? (c.tagName === 'label' ? wordsOf(c) : ''))); look(c); } };
  look(n);
  fields.delete('');
  return fields.size ? [...fields].slice(0, 6).join(', ') : name.split(/\s+/)[0] ?? '';
}

/** A film or a sound from a file. The new website has a player for films in two formats. */
function player(tag: string, src: string | undefined, title: string, f: Flow, still?: string): void {
  if (tag === 'video' && FILM_FILE.test(src ?? '')) return f.film({ src, alt: title }, still);
  f.end();
  f.lose(tag === 'video' ? 'video file' : 'audio', src ?? title);
}

/** What WordPress keeps in a comment instead of the text, because it makes it anew for each visitor: a list of articles, a form. */
function blockNote(note: string, f: Flow): void {
  const [, name, values = ''] = /^\s*wp:([\w/-]{1,100})(?:\s*(\{[\s\S]*\}))?\s*\/\s*$/.exec(note) ?? [];
  if (!name) return;
  const like = `block-${name.replace('/', '-')}`, out = LEFT_OUT.find(([re]) => re.test(like))?.[1];
  if (out) return f.leftOut(out);
  f.end();
  f.lose(LOST.find(([re]) => re.test(like))?.[1] ?? 'block', `${name} ${values}`);
}

/** The film that a script would show in the place of this element. */
function filmOf(n: Node): string | undefined {
  if (n.tagName === 'iframe') return videoOf(address(n) ?? '');
  const id = /\bWYL_([\w-]{11})\b/.exec(nameOf(n))?.[1] ?? getAttr(n, 'videoid') ?? getAttr(n, 'data-videoid');
  if (id) return videoOf(`${/vimeo/i.test(n.tagName) ? 'https://vimeo.com' : 'https://youtu.be'}/${id}`);
  for (const a of n.attrs ?? []) if (a.name.startsWith('data-') && !/background/i.test(a.value)) {
    const url = /(?:https?:)?\/\/[\w.-]*(?:youtu\.be|youtube(?:-nocookie)?\.com|vimeo\.com)\/[^"'\s<>]+/i.exec(a.value.slice(0, 10_000).replaceAll('\\/', '/'))?.[0];
    if (url && videoOf(url)) return videoOf(url);
  }
  return undefined;
}
/** An element that is nothing but a player: it stands there with a cover, or empty. */
function filmIn(n: Node, name: string): { src: string; title: string } | undefined {
  if (n.tagName === 'a' || wordsOf(n).length > 40 || n.held.elements > 200 || n.held.headings) return undefined;
  const inner = every(n), players = inner.filter((x) => x.tagName === 'iframe' && filmOf(x)), own = players.length ? undefined : filmOf(n);
  if (own) return { src: own, title: '' };
  // The cover stands beside the player, or beside the button that would open it.
  const films = /video|film/i.test(name) && n.held.pictures === 1 ? new Set(inner.flatMap((x) => filmOf(x) ?? [])) : undefined, plain = (list: Node[]) => list.map(wordsOf).join('').replace(/\s/g, '');
  return films?.size === 1 && plain([n]) === plain(all(n, (x) => x.tagName === 'button')) ? { src: [...films][0]!, title: words((players[0] && getAttr(players[0], 'title')) ?? '') } : undefined;
}

function script(n: Node, f: Flow): void {
  const src = getAttr(n, 'src');
  let u: URL;
  try { u = new URL(src ?? '', f.all.base); } catch { return; }
  if (src && u.host !== new URL(f.all.base).host && !KNOWN_SCRIPT.test(u.href)) f.lose(u.host === 'gist.github.com' ? 'embed' : 'script', u.href, u.host !== 'gist.github.com');
}

function frame(n: Node, f: Flow): void {
  const src = address(n) ?? getAttr(n, 'data') ?? '', film = videoOf(src);
  if (film) return f.add({ is: 'video', src: film, title: words(getAttr(n, 'title') ?? '') });
  // The card of an article of the same website stands beside its link.
  if (!src || /wp-embedded-content/.test(nameOf(n))) return;
  let at = src;
  try { const u = new URL(src, f.all.base); at = u.searchParams.get('href') ?? u.href; } catch { /* as it is written */ }
  f.end();
  f.lose(frameKind(at), at);
}

const idOf = (el: Node): number => Number(/\bwp-image-(\d+)/.exec(nameOf(el))?.[1] ?? getAttr(el, 'data-attachment-id') ?? getAttr(el, 'data-id') ?? 0) || 0;
/** The text has this picture already, under its number or its address. */
function known(el: Node, f: Flow): boolean {
  const src = address(el);
  let at: string | undefined;
  try { at = src && new URL(src, f.all.base).href; } catch { return true; }
  return f.all.pictures.has(`#${idOf(el)}`) || (at !== undefined && f.all.srcs.has(at));
}

/** A slider or a grid has the link to the large file of a picture beside it, below a layer that shines when a mouse is over it. */
function largeFile(el: Node, f: Flow): Link | undefined {
  // Where several pictures stand, nothing says whose link it is.
  for (const { held } of above(el, 6) as { held: Held }[]) if (held.pics.length > 1) return undefined; else if (held.large) return toLink(getAttr(held.large, 'href')!, f.all);
  return undefined;
}
const EMOJI = /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Component}]*$|^\p{Regional_Indicator}{2}$/u;
/** The sign that a picture of an emoji stands for: in its alt, else its file has the numbers of the sign for a name. */
function emojiIn(name: string, src: string, alt: string): string | undefined {
  const known = /\b(?:emoji|wp-smiley)\b/.test(name) || /s\.w\.org\/images\/core\/emoji/.test(src);
  if (!known && !/emoji/i.test(src)) return undefined;
  const codes = (/\/([0-9a-f]{4,5}(?:[-_][0-9a-f]{4,5}){0,12})\.\w+(?:[?#]|$)/i.exec(src)?.[1] ?? '').split(/[-_]/).map((x) => parseInt(x, 16)), sign = codes[0] ? String.fromCodePoint(...codes) : '';
  return EMOJI.test(alt) ? alt : EMOJI.test(sign) ? sign : known ? alt : undefined;
}
function picture(el: Node, f: Flow, m: Marks): void {
  const alt = words(getAttr(el, 'alt') ?? ''), src = address(el), id = idOf(el), sign = emojiIn(nameOf(el), src ?? '', alt);
  if (sign !== undefined) return void f.line.push({ text: sign, marks: m });
  // One pixel counts visitors.
  if (!(src || id) || [getAttr(el, 'width'), getAttr(el, 'height')].some((v) => v && Number(v) <= 2)) return;
  f.picture({ ...(src ? { src } : {}), ...(id ? { id } : {}), alt }, m.link ? (m.link.toPicture ? undefined : m.link) : largeFile(el, f));
}

/** A picture, table or player with the words that belong to it. */
function figure(n: Node, f: Flow, m: Marks): void {
  const own = new Flow(f.all), caption: Line = [];
  const look = (el: Node, marks: Marks): void => {
    for (const c of el.childNodes ?? []) {
      if (c.tagName && isCaption(c) && !c.held.pictures) into(caption, unseen(c, f) ? [] : [...(caption.length ? ['br' as const] : []), ...lineOf(c, f, m)]);
      // Wrappers between a figure and its caption. Another figure in it has its own.
      else if (/^(?:div|span|a|dd|dt)$/.test(c.tagName ?? '') && !FIGURE.test(nameOf(c)) && !SLIDER.test(nameOf(c)) && c.held.captions && !c.held.figures) look(c, c.tagName === 'a' ? { ...marks, link: toLink(getAttr(c, 'href') ?? '', f.all, getAttr(c, 'rel')) } : marks);
      else walk(c, own, marks);
    }
  };
  f.end();
  look(n, m);
  own.end();
  const [one] = own.blocks, said = tidy(caption);
  if (said.length) f.all.last = lineText(said);
  if (own.blocks.length === 1 && one!.is === 'pic' && !one.caption.length) one.caption = said;
  else if (said.length) own.blocks.push({ is: 'p', line: marked(said, { em: true }) });
  into(f.blocks, own.blocks);
}
/** All words of an element in one line. */
const lineOf = (n: Node, f: Flow, m: Marks): Line => part(n, f, m).flatMap(linesOf).flatMap((line, i): Line => [...(i ? ['br' as const] : []), ...line]);

/** HTML that an article shows in a sentence. The old theme prints its quotation marks like those of a text, and copied like that it does not work. */
const SHOWN = /<[a-z][a-z\d-]*(?:\s+[\w:-]+=(?:"[^<>"“”„″]*"|[“”„″][^<>"“”„″]*[“”„″]|'[^<>'‘’′]*'|[‘’′][^<>'‘’′]*[‘’′]))+/gi;
/** Words in the line. In a text with `lines` a film is an address alone in one. */
function say(given: string, f: Flow, m: Marks): void {
  const words = given.includes('<') ? given.replace(SHOWN, asTyped) : given;
  if (!f.all.lines) return void f.line.push({ text: words, marks: placed(words, f, m) });
  words.split(/\r?\n/).forEach((x, i) => {
    const gap: 'br'[] = /^\s*https?:\/\/\S+\s*$/.test(x) && videoOf(x.trim()) ? ['br', 'br'] : [];
    f.line.push(...(i ? ['br' as const] : []), ...gap, { text: x, marks: placed(x, f, m) }, ...gap);
  });
}
function text(n: Node, f: Flow, m: Marks): void {
  const beside: Node[] = n.parentNode?.childNodes ?? [], value: string = f.all.lines && beside[n.at - 1]?.tagName === 'br' ? n.value.replace(/^[ \t]*\r?\n/, '') : n.value;
  if (!value.includes('[')) return say(value, f, m);
  const parts = shortcodesIn(value, f.all.ends);
  parts.forEach((s, i) => {
    if (typeof s === 'string') return say(s, f, m);
    if (s.end) return f.finish(s.name);
    const paired = f.all.ends.has(s.name);
    // Beside words, like in an article about shortcodes, people read it.
    if (!paired && !fromBuilder(s.name) && inSentence(n, f, parts[i - 1], parts[i + 1])) return void f.line.push({ text: s.raw, marks: m });
    shortcode(s, meaningOf(s, paired), paired, f);
  });
}
function inSentence(n: Node, f: Flow, before: string | Shortcode | undefined, after: string | Shortcode | undefined): boolean {
  const beside: Node = n.parentNode.childNodes[n.at + 1];
  return (typeof before === 'string' && !!before.split('\n').at(-1)!.trim()) || (typeof after === 'string' && !!after.split('\n')[0]!.trim())
    || (before === undefined && f.speaks)
    || (after === undefined && !!beside?.tagName && beside.tagName !== 'br' && !BLOCKS.has(beside.tagName) && !!wordsOf(beside));
}
function shortcode(s: Shortcode, what: Meaning, paired: boolean, f: Flow): void {
  if (what.is === 'unknown' || fromBuilder(s.name)) f.all.unrun = true;
  if (paired && isFrame(s.name) && (what.is === 'layout' || what.is === 'title')) f.lose('shortcode', `${short(s.raw, 90)}${WORDS_CAME}`, true);
  if (what.is === 'layout' || what.is === 'unknown') {
    const kind = LOST.find(([re]) => re.test(s.name))?.[1] ?? (SLIDER.test(s.name) ? 'slider' : undefined);
    const out = LEFT_OUT.find(([re]) => re.test(s.name))?.[1];
    if (kind || what.is === 'unknown' || isBlock(s.name)) if (!f.level) f.end();
    if (out) f.leftOut(out); else if (kind || what.is === 'unknown') f.lose(kind ?? (/audio|playlist|podcast/.test(s.name) ? 'audio' : 'shortcode'), s.raw);
    return;
  }
  const { all } = f;
  switch (what.is) {
    case 'open': return f.begin(s.name, what);
    case 'heading': return f.add({ is: 'h', level: what.level, line: [{ text: words(what.text), marks: {} }] });
    case 'title': f.add({ is: 'h', level: PANEL_LEVEL, line: [{ text: words(what.text), marks: {} }] }); if (what.more) f.add(paragraph(what.more)); return;
    case 'button': return f.add(paragraph(what.text, { link: toLink(what.href, all) }));
    case 'list': return f.add({ is: 'list', items: what.items.map((x) => [paragraph(x)]) });
    case 'video': { const src = videoOf(what.address); f.end(); return src ? f.add({ is: 'video', src, title: words(s.attrs.title ?? '') }) : f.lose('embed', what.address); }
    case 'film': for (const file of what.files) f.film({ ...file, alt: s.attrs.title ?? '' }, s.attrs.poster); return;
    case 'pictures': {
      const link = what.href ? toLink(what.href, all) : undefined, own = new Flow(all);
      f.end();
      for (const id of what.ids) own.picture({ id, alt: s.attrs.alt ?? '' }, link);
      if (what.src) own.picture({ src: what.src, alt: s.attrs.alt ?? '' }, link);
      own.end();
      return f.take(together(own.blocks as Picture[]));
    }
  }
}

/** Tabs have their titles in a row above the parts. Each goes to its part, and the row ('') away. */
function tabsIn(root: Node): Map<Node, string> {
  const out = new Map<Node, string>(), parts = new Map<string, Node>(), links: Node[] = [];
  const look = (n: Node) => {
    for (const c of childEls(n)) {
      for (const [a, sign] of [['id', '#'], ['aria-labelledby', '']] as const) { const v = getAttr(c, a); if (v) parts.set(sign + v, c); }
      if (getAttr(c, 'role') === 'tab' || (/^(?:a|button)$/.test(c.tagName) && above(c, 4).some((x) => /(?:^|[\s_-])tabs?(?![a-z])|nav-pills/i.test(nameOf(x))))) links.push(c);
      look(c);
    }
  };
  look(root);
  const titles = new Map<Node, Set<string>>();
  const titlesIn = (part: Node): Set<string> => { const had = titles.get(part) ?? new Set(every(part).flatMap((x) => (HEADING.test(x.tagName) || PANEL_TITLE.test(nameOf(x)) ? [wordsOf(x)] : []))); titles.set(part, had); return had; };
  const put = (a: Node, to: Node): void => { out.set(a, ''); if (!titlesIn(to).has(wordsOf(a))) out.set(to, wordsOf(a)); };
  for (const a of links) {
    const names = ['aria-controls', 'data-bs-target', 'data-target', 'href'].map((k) => getAttr(a, k)).filter((v): v is string => !!v).map((v) => (v.startsWith('#') ? v : `#${v}`));
    const to = [...names, getAttr(a, 'id') ?? ''].map((k) => parts.get(k)).find((x) => x && x !== a && !above(a).includes(x) && !above(x).includes(a));
    if (to && wordsOf(a)) put(a, to);
  }
  // Where no address names the parts, as in Divi, the first title belongs to the first of as many parts right behind the row.
  const rows = new Map<Node, Node[]>(), isPart = (x: Node) => getAttr(x, 'role') === 'tabpanel' || /tab|pane|content/i.test(nameOf(x)), solid = (s: string) => s.replace(/\s/g, '');
  for (const a of links) if (!out.has(a) && wordsOf(a)) for (const x of above(a, 4)) { const own = rows.get(x); if (own) own.push(a); else rows.set(x, [a]); }
  for (const [row, own] of rows) {
    if (own.length < 2 || out.has(own[0]) || solid(wordsOf(row)) !== solid(own.map(wordsOf).join(''))) continue;
    const beside: Node[] = childEls(row.parentNode), behind = beside.slice(beside.indexOf(row) + 1).filter(isPart), found = [behind[0] ? childEls(behind[0]).filter(isPart) : [], behind].find((x) => x.length === own.length);
    if (found) own.forEach((a, i) => put(a, found[i]));
  }
  return out;
}

// ---------- lists and tables ----------

/** In an item, a cell or a quote a heading is a bold line: the editor begins an item with a paragraph. */
const plain = (blocks: Block[]): Block[] => blocks.map((b) => (b.is === 'h' ? { is: 'p', line: marked(b.line, { strong: true }) } : b));

/** An item begins with a line of text, as the editor needs it: a picture that stands before the words comes behind them. */
function list(el: Node, f: Flow, m: Marks): Block[] {
  const items: Block[][] = [], before: Block[] = [], ordered = el.tagName === 'ol', from = Math.trunc(Number(getAttr(el, 'start') ?? 1)) || 1;
  for (const c of el.childNodes ?? []) {
    if (isText(c) ? !words(c.value) : !c.tagName) continue;
    let blocks = c.tagName !== 'li' ? part({ childNodes: [c] }, f, m) : unseen(c, f) || skipped(c, nameOf(c), f) ? [] : part(c, f, m);
    if (blocks[0]?.is === 'quote') blocks = [...blocks[0].blocks, ...blocks.slice(1)];
    const last = items.at(-1), end = last?.at(-1), at = blocks.findIndex((b) => b.is === 'p' || b.is === 'h');
    // A list right inside a list, or alone in an item, belongs to the item before it. So does a picture that has an item for itself.
    if (at >= 0) items.push(blocks[at]!.is === 'p' ? [blocks[at]!, ...blocks.filter((_, i) => i !== at)] : blocks);
    else for (const b of blocks) {
      if (b.is !== 'list') (last ?? before).push(b);
      else if (!last) into(items, b.items);
      else if (end?.is === 'list' && (end.start === undefined) === (b.start === undefined)) into(end.items, b.items);
      else last.push(b);
    }
  }
  // Items that begin with a heading are parts of the text.
  if (items.some((x) => x[0]!.is === 'h')) return [...before, ...items.flatMap((x, i) => {
    const [head] = x;
    if (ordered && head!.is === 'h' && !/\d/.test(lineText(head!.line))) head!.line.unshift({ text: `${from + i}. `, marks: {} });
    return x;
  })];
  return items.length ? [...before, { is: 'list', ...(ordered ? { start: from } : {}), items: items.map(plain) }] : before;
}

function table(el: Node, f: Flow, m: Marks): void {
  const rows: Cell[][] = [], caption: Line = [];
  const visit = (n: Node) => {
    for (const c of childEls(n)) {
      if (unseen(c, f)) continue;
      if (c.tagName === 'caption') into(caption, lineOf(c, f, m));
      else if (c.tagName !== 'tr') visit(c);
      else rows.push(childEls(c).filter((x: Node) => /^t[dh]$/.test(x.tagName) && !unseen(x, f)).map((x: Node): Cell => ({
        head: x.tagName === 'th', blocks: part(x, f, m), span: ['colspan', 'rowspan'].map((a) => (Number(getAttr(x, a)) > 1 ? ` ${a}="${Math.trunc(Number(getAttr(x, a)))}"` : '')).join(''),
      })));
    }
  };
  f.end();
  visit(el);
  const full = rows.filter((r) => r.some((c) => c.blocks.length)), cells = full.flat();
  // A table that only holds things in place: one column, tables in a table, or nothing but pictures.
  const column = full.every((r) => r.length < 2), only = (kinds: RegExp) => cells.every((c) => c.blocks.every((b) => kinds.test(b.is)));
  if (!column && only(/^pic$/)) return f.take(together(cells.flatMap((c) => c.blocks as Picture[])));
  if (column || cells.some((c) => c.blocks.some((b) => b.is === 'table')) || only(/^(?:pic|gallery|video)$/)) return cells.forEach((c) => f.take(c.blocks));
  const bold = (c: Cell) => c.blocks.length === 1 && c.blocks[0]!.is === 'p' && allBold(c.blocks[0]!.line);
  // The names of the columns are often only bold.
  if (!cells.some((c) => c.head) && full.length > 1 && full[0]!.every(bold)) for (const c of full[0]!) c.head = true;
  for (const c of cells) c.blocks = c.head && bold(c) ? [{ is: 'p', line: marked(linesOf(c.blocks[0]!)[0]!, { strong: false }) }] : plain(c.blocks);
  f.blocks.push({ is: 'table', rows: full });
  if (caption.length) f.blocks.push({ is: 'p', line: marked(caption, { em: true }) });
}

// ---------- code that stands there as text ----------

/** A comment, and a line that no sentence looks like: a call or an assignment, a declaration of CSS, a command for a database, a line of robots.txt. */
const COMMENT = /^(?:\/\/|\/\*|<!--)/;
const STATEMENT = [
  /^(?:(?:var|let|const|return|echo|new|await|throw|public|private|protected|static|require_once|include_once)\s+)*\$?[\w\\]+(?:(?:->|::|\.)\$?\w+|\[[^\]]*\])*(?:\(.*\)[^\s)]*|\s*[-+*/.|?&]*=\s*\S.*);$/,
  /^(?:--[\w-]+|(?:font|text|background|border|margin|padding|line|letter|max|min|box|list|vertical|white|word|z|align|justify|flex|grid|overflow|object)-[a-z-]+|color|background|border|margin|padding|display|position|width|height|font|float|top|left|right|bottom|opacity|overflow|visibility|cursor|transform|transition)\s*:\s*[^;\s][^;]*;$/,
  /^@(?:import|charset)\s.+;$/, /^(?:SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE|ALTER|DROP)\s.+;$/, /^(?:User-agent|Disallow|Allow|Sitemap|Crawl-delay):\s*\S*$/i,
];
/** A rule in one line: ".note { color: red; }". */
const RULE = /^(?:@[^{}]*|(?:(?!:\s)[^{}])*)\{[^{}:;=(]*[:;=(][^{}]*\}\)*;?$/;
/** Without comments and quoted words, whose brackets open nothing. */
const bones = (s: string): string => s.replace(/\/\*.*?(?:\*\/|$)|"[^"]*"|'[^']*'|(?<!:)\/\/.*$/g, '').trim();
const opened = (s: string): number => [...bones(s)].reduce((n, c) => n + ('{[('.includes(c) ? 1 : '}])'.includes(c) ? -1 : 0), 0);

/** Lines that may be code, and what is asked about them for one line after the other. */
class Lines {
  private ends?: Map<string, number[]>;
  private turns: number[] = [];
  /** So many lines may be looked at for the ends of brackets. Those of a program close; only where many stay open would each look go through all that follows. */
  looks: number;
  constructor(readonly all: string[]) { this.looks = 10_000 + 100 * all.length; }
  /** The line behind the next one with the end of a comment or of a tag, from line `i` on; `i` when there is none. */
  upTo(sign: string, i: number): number {
    if (!this.ends) {
      this.ends = new Map();
      for (const [n, line] of this.all.entries()) for (const [end] of line.toLowerCase().matchAll(/\*\/|-->|\?>|<\/[a-z][\w:-]*/g)) { const at = this.ends.get(end); if (at) at.push(n); else this.ends.set(end, [n]); }
    }
    const at = this.ends.get(sign) ?? [];
    let from = 0, to = at.length;
    while (from < to) { const half = (from + to) >> 1; if (at[half]! < i) from = half + 1; else to = half; }
    return from < at.length ? at[from]! + 1 : i;
  }
  /** How many brackets line `i` leaves open. */
  opened(i: number): number { return (this.turns[i] ??= opened(this.all[i]!)); }
}

/** Where the code ends that begins with line `i`; `i` when it is none. What stands between two brackets or two tags belongs to them. `boxed`: the lines have a box around them. */
function codeTo(code: Lines, i: number, boxed: boolean): number {
  const { all: lines } = code, line = lines[i]!;
  // Most lines have none of the signs that every piece of code has.
  if (!/[;:{[(<>]|^\/[/*]/.test(line) && !lines[i + 1]?.startsWith('{')) return i;
  const now = bones(line), upTo = (sign: string) => code.upTo(sign, i);
  if (COMMENT.test(line)) return line.startsWith('//') ? i + 1 : upTo(line.startsWith('/*') ? '*/' : '-->');
  if (STATEMENT.some((re) => re.test(now) || re.test(line)) || RULE.test(line)) return i + 1;
  const [tag, close, name] = /^<(\/?)([a-z][\w:-]*)(?:\s[^<>]*)?>/i.exec(line) ?? [];
  if (tag) {
    const end = close || tag.endsWith('/>') || /^(?:br|hr|img|input|link|meta)$/i.test(name!) ? i + 1 : upTo(`</${name!.toLowerCase()}`);
    return lines[end - 1]?.endsWith('>') ? end : i;
  }
  if (/^<(?:!doctype\b|\?php|\?xml)|^\?>$/i.test(line)) return Math.max(i + 1, line.includes('?>') ? 0 : upTo('?>'));
  // The name of a rule can stand in a line of its own above the bracket.
  const head = lines[i + 1]?.startsWith('{') && line.length < 100 && ((boxed && !i) || /^[\w\s.#:>*,+~[\]="'()@$-]+$/.test(line)) && !/[.:]$/.test(line);
  if (!head && !/[{[(]$/.test(now) && !(now.includes('{') && code.opened(i) > 0)) return i;
  for (let j = i, depth = 0, open = false; j < lines.length && code.looks-- > 0; j++) {
    depth += code.opened(j);
    open ||= depth > 0;
    if (open && depth <= 0) return /^[}\])]|[}\])][;,]*$/.test(bones(lines[j]!)) ? j + 1 : i;
  }
  return i;
}

/** Paragraphs that hold nothing but code, as somebody without a button for it writes them, become one block with their line breaks. */
function withCode(blocks: Block[], boxed = false): Block[] {
  const out: Block[] = [];
  for (let at = 0; at < blocks.length;) {
    // All paragraphs up to the next block of another kind, line by line. `of`: the paragraph that it stands in.
    const lines: { of: number; runs: Run[]; text: string }[] = [];
    let end = at;
    for (; blocks[end]?.is === 'p'; end++) {
      let runs: Run[] = [];
      for (const r of [...(blocks[end] as { line: Line }).line, 'br' as const]) if (r !== 'br') runs.push(r); else { if (runs.length) lines.push({ of: end, runs, text: asTyped(lineText(runs).trim()) }); runs = []; }
    }
    if (end === at) { out.push(blocks[at++]!); continue; }
    const texts = lines.map((x) => x.text), code = new Lines(texts), marked = lines.map((x) => x.runs.every((r) => r.marks.code || !r.text.trim())), whole = (i: number) => lines[i - 1]?.of !== lines[i]!.of && lines[i + 1]?.of !== lines[i]!.of;
    let rest: typeof lines = [];
    const say = () => { for (let i = 0; i < rest.length;) { const from = i, { of } = rest[i]!; while (rest[i]?.of === of) i++; const same = rest.slice(from, i); out.push({ is: 'p', line: same.flatMap((x, n): Line => [...(n ? ['br' as const] : []), ...x.runs]) }); } rest = []; };
    for (let i = 0; i < lines.length;) {
      let to = i, signs = 0;
      for (let next = i; next < lines.length; to = next) {
        next = codeTo(code, to, boxed);
        if (next === to && marked[to]) next++;
        if (next === to) break;
        signs += COMMENT.test(texts[to]!) ? 0 : next - to;
      }
      // One line alone can be a word that somebody has marked in passing.
      if (signs && (to > i + 1 || (whole(i) && codeTo(code, i, boxed) > i))) { say(); out.push(pre(indented(lines.slice(i, to).map((x) => (x.runs[0]!.before ?? '') + x.text)))); i = to; } else for (to = Math.max(to, i + 1); i < to; i++) rest.push(lines[i]!);
    }
    say();
    at = end;
  }
  return out;
}
/** The quotes, dashes and dots that WordPress prints for those of a keyboard. */
const asTyped = (s: string): string => s.replace(/[“”„″]/g, '"').replace(/[‘’′]/g, "'").replace(/(?<=<!)–|–(?=>)|(?<=^|[\s(:,])–(?=[a-z])/g, '--').replace(/…/g, '...');
/** Many editors lose the spaces at the beginning of a line. Where no line has any, the brackets say how far in it belongs. */
function indented(lines: string[]): string {
  if (lines.some((x) => /^\s/.test(x))) return lines.join('\n');
  let depth = 0;
  return lines.map((x) => { const inner = depth - Number(/^[}\])]/.test(x)); depth = Math.max(0, depth + opened(x)); return '  '.repeat(Math.max(0, inner)) + x; }).join('\n');
}

// ---------- what comes out ----------

/** So many letters an article may have here, some ten times what the longest have. One old address of 100,000 can stand around a thousand paragraphs of it. */
const LETTERS = 10_000_000;
function toHtml(blocks: Block[], to: Destinations, title: string): string {
  let left = LETTERS;
  const of = (s: string): string => { left -= s.length; return left < 0 ? fail('broken_html', 'It would have more than 10 million letters here: a very long address or title stands in it again and again.', 'Shorten that on the old website, or divide the article there into several.') : s; };
  // Each link once: many pieces of a line can have the same.
  const tags = new Map<Link, string | undefined>(), places = new Set(blocks.flatMap((b) => (b.is === 'h' && b.id ? [b.id] : [])));
  const linkTag = (l: Link | undefined): string | undefined => {
    if (!l || tags.has(l)) return l && tags.get(l);
    const href = l.place && places.has(l.place) ? `#${l.place}` : !/^https?:/.test(l.href) || !to.link ? l.href : to.link(l.href), tag = href ? `<a href="${escAttr(href)}"${l.rel ? ` rel="${l.rel}"` : ''}>` : undefined;
    tags.set(l, tag);
    return tag;
  };
  const whereIs = (p: OldPicture): { src: string; alt?: string } | undefined => (to.picture ? to.picture(p) : p.src ? { src: p.src } : undefined);
  const lineHtml = (line: Line): string => {
    const open: string[] = [];
    let out = '', breaks = '';
    const close = (n: number) => { while (open.length > n) out += `</${/^<(\w+)/.exec(open.pop()!)![1]}>`; };
    for (const r of line) {
      if (r === 'br') { breaks += '<br>'; continue; }
      const want = [linkTag(r.marks.link ?? r.marks.towards), ...MARKS.filter((k) => r.marks[k]).map((k) => `<${k}>`)].filter((x) => x !== undefined);
      const same = want.findIndex((x, i) => x !== open[i]);
      close(same < 0 ? want.length : same);
      out += breaks;
      breaks = '';
      for (const tag of want.slice(open.length)) { open.push(tag); out += of(tag); }
      out += of(escHtml(r.text));
    }
    close(0);
    return out;
  };
  /** One line, with lists behind it or not, stands without a paragraph around it. */
  const inner = (list: Block[]): string => (list.every((b, i) => (i ? b.is === 'list' : b.is === 'p')) ? list.map((b) => (b.is === 'p' ? lineHtml(b.line) : one(b))) : list.map(one)).filter(Boolean).join('\n');
  const one = (b: Block): string => {
    switch (b.is) {
      case 'p': return `<p>${lineHtml(b.line)}</p>`;
      case 'h': return `<h${b.level}${b.id ? ` id="${b.id}"` : ''}>${lineHtml(b.line)}</h${b.level}>`;
      case 'pre': return `<pre><code>${of(escHtml(b.text))}</code></pre>`;
      case 'hr': return '<hr>';
      case 'quote': return `<blockquote>${b.blocks.map(one).filter(Boolean).join('\n')}</blockquote>`;
      case 'list': return `<${b.start === undefined ? 'ul' : b.start === 1 ? 'ol' : `ol start="${b.start}"`}>\n${b.items.map((x) => `<li>${inner(x)}</li>`).join('\n')}\n</${b.start === undefined ? 'ul' : 'ol'}>`;
      case 'film': {
        const file = whereIs(b.pic);
        return file ? of(filmHtml(file.src, b.pic.alt || title, b.poster && whereIs(b.poster)?.src)) : '';
      }
      case 'video': return of(playerHtml(b.src, b.title || title));
      case 'table': {
        const row = (r: Cell[]) => `<tr>${r.map((c) => `<${c.head ? 'th' : 'td'}${c.span}>${inner(c.blocks)}</${c.head ? 'th' : 'td'}>`).join('')}</tr>`;
        const n = b.rows.findIndex((r) => r.some((c) => !c.head)), heads = b.rows.slice(0, Math.max(n, 0));
        return `<table>\n${heads.length ? `<thead>\n${heads.map(row).join('\n')}\n</thead>\n` : ''}<tbody>\n${b.rows.slice(heads.length).map(row).join('\n')}\n</tbody>\n</table>`;
      }
      case 'pic': {
        const at = whereIs(b.pic);
        if (!at) return '';
        const alt = b.pic.alt || at.alt, a = linkTag(b.link), caption = lineHtml(b.caption);
        // Without a word about it anywhere it has no alt, so that validate asks for one.
        const img = `<img src="${escAttr(at.src)}"${alt || caption ? ` alt="${escAttr(alt ?? '')}"` : ''}>`, linked = of(a ? `${a}${img}</a>` : img);
        return caption ? `<figure>${linked}<figcaption>${caption}</figcaption></figure>` : linked;
      }
      case 'gallery': {
        const pics = b.pics.map(one).filter(Boolean);
        return pics.length > 1 ? `<div class="kz-gallery tight">\n${pics.join('\n')}\n</div>` : pics.join('');
      }
    }
  };
  const [first, ...rest] = blocks;
  // The page shows the cover right above the text, so its caption is the first line there. A picture that leads to a page is more than the cover, one that leads to its own large file is not.
  const covered = first?.is === 'pic' && to.cover !== undefined && to.picture?.(first.pic)?.src === to.cover && (!linkTag(first.link) || isOwnFile(first.link!.href, first.pic.src ?? ''));
  return (covered ? [...(first.caption.length ? [{ is: 'p' as const, line: marked(first.caption, { em: true }) }] : []), ...rest] : blocks).map(one).filter(Boolean).join('\n');
}

/**
 * `base`: the address of the page, for the addresses in it. `title`: its heading, which many builders write into the text a second time.
 * `raw`: the text as WordPress stores it, not as it prints it.
 */
export function cleanText(html: string, o: { base: string; title: string; raw?: boolean }): CleanText {
  const lines = !!o.raw && !/<!--\s*wp:/.test(html);
  if (lines) checkLines(html);
  const root = treeOf(written(html));
  note(root, o.base);
  const shared: Shared = { base: o.base, places: new Set(placesIn(root)), lines, tabs: tabsIn(root), sight: new Sight(root, o.base, all(root, (x) => x.tagName === 'style')), ends: endsIn(html), words: wordsOf(root), pictures: new Map(), srcs: new Set(), lost: [], more: 0, leftOut: {}, aboveContents: new Set(), unrun: false, last: '', depth: 0, looked: 0, asked: new Set(every(root).flatMap((x) => (x.tagName === 'a' ? placeNamed(/#(.+)$/.exec(getAttr(x, 'href') ?? '')?.[1]) ?? [] : []))) };
  const flow = new Flow(shared);
  each(root, flow, {});
  flow.end();
  const given = typedContents(flow.blocks, shared.aboveContents, () => flow.leftOut('tables of contents'));
  const blocks = asMeant(withCode(given.filter((b, i) => { const next = given[i + 1]; return !shared.aboveContents.has(b) || !(!next || (next.is === 'h' ? b.is !== 'h' || next.level <= b.level : next.is === 'p' && stepOf(lineText(next.line)))); })), o.title);
  for (const b of blocks) if (b.is === 'h' && !b.id) { const place = b.line.flatMap((r) => (r !== 'br' && r.marks.place) || [])[0]; if (place) b.id = place; }
  while (blocks[0]?.is === 'hr') blocks.shift();
  while (blocks.at(-1)?.is === 'hr') blocks.pop();
  // Two headings with one name: a browser goes to the first.
  const taken = new Set<string>();
  for (const b of blocks) if (b.is === 'h' && b.id) { if (taken.has(b.id)) delete b.id; else taken.add(b.id); }
  const links = blocks.flatMap(linksOf).map((l) => l.href).filter((h) => /^https?:/.test(h)), text = words(blocks.map(textOf).join(' '));
  const bare = text.length < (shared.lost.some((x) => !x.what.endsWith(WORDS_CAME)) ? 400 : 1) && !shared.pictures.size && !blocks.some((b) => b.is === 'video' || b.is === 'table');
  const again = countedTwice(blocks), named = [...shared.lost, ...again.map((what) => ({ kind: 'two steps with the same number', what }))], lost = named.slice(0, NAMED), more = shared.more + named.length - lost.length;
  if (more) lost.push({ kind: 'more', what: `${more} more of these` });
  return { pictures: [...shared.pictures.values()], links: [...new Set(links)], lost, leftOut: shared.leftOut, text, films: blocks.flatMap((b) => (b.is === 'video' ? [b.src] : [])), unrun: shared.unrun, bare, html: (to = {}) => toHtml(blocks, to, o.title) };
}
