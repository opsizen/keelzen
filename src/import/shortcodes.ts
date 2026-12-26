// Shortcodes that the old website printed instead of running them: [vc_row], [et_pb_text …], [contact-form-7 id="5"]. Page builders write whole
// articles with them, and their plugin does not always run where the text is read. What they say about a text is the same in all builders:
// a heading, a picture by its number, a film, a button; the rest is layout.

export interface Shortcode { name: string; end: boolean; attrs: Record<string, string>; raw: string }

/** What stands for a shortcode in the text. `open`: what is written up to its end belongs to it. */
export type Meaning =
  | { is: 'layout' }
  | { is: 'heading'; level: number; text: string }
  | { is: 'title'; text: string; more?: string }
  | { is: 'list'; items: string[] }
  | { is: 'pictures'; ids: number[]; src?: string; href?: string }
  | { is: 'video'; address: string }
  | { is: 'film'; files: { src?: string; id?: number }[] }
  | { is: 'button'; href: string; text: string }
  | { is: 'open'; what: 'heading' | 'caption' | 'code' | 'html' | 'address' | 'link'; level?: number; href?: string }
  | { is: 'unknown' };

const TOKEN = /\[(\/?)([a-z][a-z0-9_-]{1,60})((?:[\s/=][^[\]]*)?)\]/gi;
/** Page builders whose shortcodes are markup wherever they stand. */
export const fromBuilder = (name: string): boolean => /^(?:vc_|et_pb_|fusion_|ux_|av_|tatsu_|kc_|mk_|mpc_|nectar_|cs_|wpb_)/i.test(name);
/** Shortcodes that are often written without anything else in the brackets. */
const BARE = /^(?:contact-form.*|wpforms|gravityforms?|ninja_forms?|products?|woocommerce_\w+|rev_slider|metaslider|smartslider\d?|toc|ez-toc|lwptoc|share|follow|gap|divider|spacer|related_posts)$/i;
const CODE = /^(?:code|sourcecode|php|html|css|js|javascript|bash|shell|sql|python|java|crayon|pastacode)$/i;
/** Layout that begins a new line. The other wrappers stand inside of one, like [highlight]. */
export const isBlock = (name: string): boolean => /row|col(?:umn)?s?(?:_|-|\d|$)|section|container|inner|wrapper|text|content|tabs?|accordion|toggle|panel|box|item|group|block|message|gap|space|separator|divider|clear|alert|note|cta|blurb|quote|list|slide/i.test(name);

/** What a plugin puts around words to say more with it: a tip, a warning, a text for members. Only the words come. */
export const isFrame = (name: string): boolean => !fromBuilder(name) && /(?:^|[_-])(?:tips?|tooltip|notes?|notice|alert|hint|warning|message|callout|info|quote|pullquote|members?|logged|private|restrict|protect|hid(?:e|den))|box(?:$|[_-])/i.test(name);

/** Attributes as they are written, also with the curly quotes that WordPress puts into a text it does not run. */
function attrsOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const plain = text.replace(/<[^<>]*>/g, ' ').replace(/[“”„″]/g, '"').replace(/[‘’′]/g, "'");
  for (const m of plain.matchAll(/(?<![\w-])([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g)) out[m[1]!.toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? '').trim();
  return out;
}

/** Names of the shortcodes that end somewhere in the text: what has an end is no word in brackets. */
export const endsIn = (text: string): Set<string> => new Set([...text.matchAll(/\[\/([a-z][a-z0-9_-]{1,60})\]/gi)].map((m) => m[1]!.toLowerCase()));

/** A text and the shortcodes in it, in their order. Other words in brackets, "[Update]", stay text. */
export function shortcodesIn(text: string, ends: Set<string>): (string | Shortcode)[] {
  const out: (string | Shortcode)[] = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    const name = m[2]!.toLowerCase(), rest = m[3]!;
    if (!m[1] && !ends.has(name) && !fromBuilder(name) && !BARE.test(name) && !/=/.test(rest)) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({ name, end: !!m[1], attrs: attrsOf(rest), raw: m[0] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const first = (a: Record<string, string>, ...names: string[]): string | undefined => names.map((n) => a[n]).find((v) => v);
const numbers = (s: string | undefined): number[] => (s && /^\d+(?:\s*,\s*\d+)*$/.test(s) ? s.split(',').map(Number) : []);
const decoded = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };
/** "url:https%3A%2F%2Fexample.com|title:Read%20more|target:_blank", as WPBakery writes a link, or the address alone. */
function linkOf(s: string | undefined): { href: string; title?: string } | undefined {
  if (!s || !/^url:/.test(s)) return s && /[/:.#]/.test(s) ? { href: s } : undefined;
  const parts = Object.fromEntries(s.split('|').map((p) => [p.slice(0, p.indexOf(':')), decoded(p.slice(p.indexOf(':') + 1))]));
  return parts.url ? { href: parts.url, title: parts.title } : undefined;
}
/** A list that WPBakery keeps in one attribute: "%5B%7B%22title%22%3A%22One%22%2C%22text%22…", an object for each item. */
function itemsOf(a: Record<string, string>): string[] {
  const coded = Object.values(a).find((v) => /^%5B%7B/i.test(v));
  let list: unknown;
  try { list = JSON.parse(decoded(coded ?? '')); } catch { /* another kind of value */ }
  const say = (x: Record<string, unknown>, names: string[]) => names.map((n) => x[n]).find((v): v is string => typeof v === 'string' && !!v.trim());
  return Array.isArray(list) ? list.flatMap((x) => (x && typeof x === 'object' ? [say(x, ['title', 'label', 'name', 'heading']), say(x, ['text', 'content', 'description', 'value'])].filter(Boolean).join(': ') || [] : [])) : [];
}
/** The heading level that an attribute names: "h2", "2", "tag:h2|font_size:30". */
const levelOf = (a: Record<string, string>): number => Number(/(?:^|tag:)h?([1-6])\b/i.exec(first(a, 'tag', 'tag_name', 'title_tag', 'heading_tag', 'header_level', 'size', 'level', 'font_container') ?? '')?.[1] ?? 2);

/** `paired`: it has an end, so what stands in it is text. */
export function meaningOf({ name, attrs: a }: Shortcode, paired: boolean): Meaning {
  const film = Object.values(a).map(decoded).find((v) => /^(?:https?:)?\/\/\S*(?:youtu\.be|youtube(?:-nocookie)?\.com|vimeo\.com)\//i.test(v))
    ?? (/youtube|vimeo/.test(name) && a.id ? (/vimeo/.test(name) ? 'https://vimeo.com/' : 'https://youtu.be/') + a.id : undefined);
  if (film) return { is: 'video', address: film };
  const file = first(a, 'mp4', 'webm', 'm4v', 'src');
  if (/^(?:wp_)?video$/.test(name) && file && /\.(?:mp4|m4v|webm)(?:[?#]|$)/i.test(file)) return { is: 'film', files: [{ src: file }] };
  if (name === 'playlist' && a.type === 'video') return { is: 'film', files: numbers(a.ids).map((id) => ({ id })) };
  if (paired) {
    if (/caption$/.test(name)) return { is: 'open', what: 'caption' };
    if (CODE.test(name)) return { is: 'open', what: 'code' };
    if (/raw_(?:html|js)$/.test(name)) return { is: 'open', what: 'html' };
    if (/^embed$|youtube|vimeo|imageframe/.test(name)) return { is: 'open', what: 'address' };
  }
  const to = linkOf(first(a, 'link', 'url', 'href', 'button_url', 'button_link'));
  if (/button|btn|cta_link/.test(name)) {
    const text = first(a, 'text', 'title', 'button_text', 'label', 'content') ?? to?.title;
    return !to ? { is: 'layout' } : text ? { is: 'button', href: to.href, text } : paired ? { is: 'open', what: 'link', href: to.href } : { is: 'layout' };
  }
  if (/image|img|gallery|photo|picture|carousel|slide/.test(name) && !/(?:slider|slides)$/.test(name)) {
    const ids = numbers(first(a, 'image', 'images', 'ids', 'include', 'image_id', 'img', 'media', 'id', 'gallery_ids'));
    const src = first(a, 'src', 'image', 'image_url', 'img', 'url');
    if (ids.length || (src && /[/.]/.test(src))) return { is: 'pictures', ids, ...(ids.length ? {} : { src }), ...(a.link && to ? { href: to.href } : {}) };
  }
  const items = itemsOf(a);
  if (items.length) return { is: 'list', items };
  const text = first(a, 'text', 'title', 'heading', 'question', 'header', 'h2', 'name');
  if (/heading|title/.test(name)) return text ? { is: 'heading', level: levelOf(a), text } : paired ? { is: 'open', what: 'heading', level: levelOf(a) } : { is: 'layout' };
  if (text && (paired || /toggle|accordion|tab|panel|faq|section|item|cta|blurb|box/.test(name)) && !/^(?:[a-z]+_)?(?:row|col(?:umn)?|section)(?:_|$)|tooltip/.test(name)) return { is: 'title', text, more: first(a, 'h4', 'subtitle', 'description', 'content') };
  if (paired || /row|col(?:umn)?s?(?:_|$)|section|container|inner|gap|space|separator|divider|clear|anchor|scroll|tabs$|accordion|wrapper|toc$|^share$|^follow$|^related_posts$/.test(name)) return { is: 'layout' };
  return { is: 'unknown' };
}
