// An old text may be a megabyte of anything. While it is read nobody else gets an answer from this server, so the time has to grow in line with its length, and a
// text with more elements or lines than anybody writes is refused.
import { describe, expect, it } from 'vitest';
import { cleanText } from '../src/import/clean.js';
import { decodeHtml } from '../src/import/entities.js';
import { articleIn, authorOn, headOf, linksOn } from '../src/import/page.js';
import { readSitemap, sitemapsOf } from '../src/import/sitemaps.js';
import { termPath } from '../src/import/survey.js';
import type { Visits } from '../src/import/visits.js';
import { articleOf, parentsFrom, termsOf, thinOf, type WpLists } from '../src/import/wordpress.js';
import { Wxr } from '../src/import/wxr.js';

const MB = 1024 * 1024, home = 'https://old.example.com', o = { base: `${home}/a/`, title: 'T' };
/** A megabyte of a piece, or as many as a text may have elements and lines. */
const fill = (x: string) => x.repeat(Math.min(Math.ceil(MB / x.length), Math.floor(195_000 / (x.match(/(?<=.)<\w|^<\w+>|\n/gs)?.length || 0.01))));
/** A megabyte of pieces that are all different. */
const each = (piece: (n: number) => string) => { const out: string[] = []; for (let n = 0, size = 0; size < MB; n++) { out.push(piece(n)); size += out[n]!.length; } return out.join(''); };
const clean = (html: string, raw = false) => cleanText(html, { ...o, raw }).html({ link: (x) => x, picture: (p) => ({ src: `/media/${p.id ?? 'a'}.png` }) });
const post = (x: object) => articleOf({ id: 1, link: `${home}/a/`, ...x }, { home, name: 'Old', categories: [], tags: [], blocks: { 5: '<p>b</p>' } });
const wxr = (item: string) => { const got: WpLists[] = [], x = new Wxr((y) => got.push(y)); x.push(`<rss><channel><title>T</title><link>${home}</link><item><wp:post_id>1</wp:post_id><wp:post_type>post</wp:post_type>${item}</item></channel></rss>`); return got; };

/** What stands in an article, in what order ever, and how a look for something in it could begin anew at every letter. */
const texts: Record<string, string> = {
  'signs of tags': fill('<'), 'tags without an end': fill('<a '), 'comments without an end': fill('<!--'), 'comments': fill('<!--a-->'), 'signs of entities': fill('&'), 'spaces': `<p>a${fill(' ')}b</p>`,
  'line breaks': fill('<br>'), 'lines': `<p>${fill('a<br>')}</p>`, 'typed lists': `<p>${fill('- a<br>')}</p>`, 'paragraphs': fill('<p>a'), 'items without a list': fill('<li>a'), 'terms': `<dl>${fill('<dt>a<dd>b')}</dl>`, 'headings like the title': fill('<h3>T</h3><h2>T</h2>'), 'a heading of dots': `<h2>${fill('.')}a</h2>`,
  'cells': `<table><tr>${fill('<td>a')}</table>`, 'tables in tables': '<table><tr><td>'.repeat(120) + fill('<p>a'), 'lists in lists': '<ul><li>'.repeat(200) + fill('<a href="#a">a</a>') + '<a href="/b">b</a>', 'quotes in quotes': '<blockquote>'.repeat(400) + fill('a '),
  'headings that links lead to': each((n) => `<a name="p${n}"></a><h2><a href="#p${n}">a</a></h2>`), 'headings in headings': '<h2><div>'.repeat(250) + fill('<span>a</span>'), 'anchors before a heading': `${fill('<a name="&amp;"></a>')}<h2>a</h2>`,
  'boxes in boxes': '<div class="a">'.repeat(500) + fill('a '), 'empty boxes in boxes': '<div class="video">'.repeat(500) + fill('<i></i>'), 'code in code': '<code>'.repeat(500) + fill('a\n'),
  'code in lines': fill('b <code>a\nb</code>'), 'a program with spaces': `<pre>${fill(' ')}a</pre>`, 'a program with empty lines': `<pre>${fill('\n')}a</pre>`, 'a call': `<p>a(${fill(')')}</p>`, 'calls': `<p>${fill('a(')}</p>`, 'fields': `<p>a${fill('[a]')}b</p>`, 'a rule': `<p>a{${fill(':')}</p>`, 'a declaration': `<p>color:${fill('a ')}</p>`,
  'comments of a program': `<p>${fill('/* ')}</p>`, 'lines with a comment': `<p>${fill('/* a<br>')}</p>`, 'lines with an open bracket': `<p>${fill('a {<br>')}</p>`, 'lines with statements': `<p>${fill('var a = 1;<br>')}</p>`, 'lines with quotes': `<p>${fill('"a<br>')}</p>`, 'lines with tags': `<p>${each((n) => `&lt;x${n}&gt;<br>`)}</p>`,
  'pictures': fill('<img src="/a.png">'), 'pictures for browsers without scripts': each((n) => `<noscript><img src="/${n}.png"></noscript>`), 'a picture in the text': `<img src="data:image/png;base64,${fill('A')}">`, 'a player': `<div data-video="${fill('/')}">a</div>`, 'a frame': `<iframe src="https://${fill('google.')}com"></iframe>`,
  'a class': `<div class="${fill('panel-')}">a</div>`, 'parts for phones': each((n) => `<i class="mobile-only">${n}</i>`), 'captions': `<figure>${'<div>'.repeat(400)}${fill('<i>a</i>')}<figcaption>b</figcaption>`, 'tabs': each((n) => `<a role="tab" href="#p">${n}</a>`) + '<div id="p">a</div>', 'ribbons of forms': fill('<div class="wpcf7"><label>a</label></div>'),
  'a block of the editor': `<!-- wp:${fill('{')} /-->`, 'blocks of the editor': fill('<!-- wp:a/b {"c":1} /-->'), 'a block with spaces': `<!-- wp:a${fill(' ')}a-->`,
  'a line that closes many brackets': `<p>a {<br>b${fill('}')}b</p>`, 'attributes': `<a${each((n) => ` a${n}`)}>a</a>`, 'a long link around many pieces': `<a href="${home}/${'a'.repeat(MB / 2)}">${'<b>a</b>b'.repeat(50_000)}</a>`, 'an address in many pieces': `<p>${home}/${fill('<b>a</b>b')}</p>`, 'an address in another element': `<loc>${home}/</loc>${fill('<i>a</i>')}`, 'a long link around a picture': `<a href="${home}${fill('/wp-content/uploads/')}a"><img src="/a.png"></a>`, 'a long attribute in boxes': `${'<div class="video">'.repeat(500)}<i data-a="${fill('//a ')}"></i>`,
  'styles': fill('<style>.a{opacity:0}</style><p class="a b c">a</p>'), 'a style with many rules': `<style>${each((n) => `.a${n},`)}b{a:b}${fill('{')}</style><p class="a1">a</p>`, 'a long style': `<p style="${fill('margin:0 0;')}">a</p>`,
  'many rules for one name': `<style>${fill('.a{display:none}').slice(0, MB / 2)}</style>${fill('<p class="a">a</p>').slice(0, MB / 2)}`, 'rules for what stands beside or in something': `<style>${each((n) => `.b${n % 90} ~ .a,.c${n % 90} .a{display:none}`).slice(0, 200_000)}</style>${fill('<i class="a">a</i>')}`,
  'joints in a style': `<style>${fill('a > ')}{display:none}</style><a>a</a>`, 'brackets in a style': `<style>${fill('[')}{display:none}</style><a>a</a>`, 'round brackets in a style': `<style>${fill('(')}{display:none}</style><a>a</a>`, 'spaces in a style': `<style>a${fill(' ')}b{display:none}</style><a>a</a>`, 'rules in rules': `<style>${fill('a{').slice(0, MB / 2)}${fill('}').slice(0, MB / 2)}</style><a>a</a>`,
  'hidden parts beside each other': fill('<i class="a" hidden>a</i>'), 'hidden links beside each other': fill('<p class="a" hidden><a href="https://b.example/">a</a></p>'), 'hidden parts and buttons': fill('<button>a</button><i hidden>a</i>'), 'a hidden part beside many': `<i hidden>a</i><p>${fill('<i></i>')}</p><i hidden>a</i>`, 'names in a script': `<script>${fill('show(a) ')}</script>${'<i id="b" hidden>a</i>'.repeat(9000)}`,
  'scripts that write': fill(`<script>document.write('<i></i>')</script>`), 'a script that writes without an end': `<script>document.write('${fill('\\\\')}`,
  'hidden parts in boxes with long names': `<div class="${'a'.repeat(990)}">`.repeat(500) + '<i style="display:none">a</i>'.repeat(20_000), 'slides in boxes with long names': `<div class="${'a'.repeat(990)}">`.repeat(500) + '<i class="swiper">a</i>'.repeat(20_000), 'links in boxes': '<div>'.repeat(500) + fill('<a>a'), 'boxes without their program': '<div class="crayon-syntax">'.repeat(500) + fill('<i></i>'),
};
/** What somebody typed for its look, and the blocks of a page builder. */
const typed: Record<string, string> = {
  'numbers before lines': `<p>${each((n) => `${(n % 99) + 1}. a<br>`)}</p>`, 'numbers before paragraphs': each((n) => `<p>${(n % 99) + 1}) a</p>`), 'steps': each((n) => `<p>Step ${(n % 99) + 1}: Open the page, then press the button and wait for it. More.</p><p>a</p>`), 'bold lines with numbers': each((n) => `<p><b>${(n % 99) + 1}. A part</b></p><p>a</p><p>b</p>`),
  'large lines': fill('<p style="font-size:30px">Large</p><p>a</p>'), 'lines below pictures': each((n) => `<img src="/${n}.png"><p align="center">Caption ${n}</p>`), 'bold lines in the middle': fill('<p align="center"><b>The T of T</b></p>'), 'lines in quotes in quotes': `${'<blockquote>'.repeat(400)}${fill('<p>a')}${'</blockquote><p>b</p>'.repeat(400)}`,
  'spaces at the edges of links': fill('<a href="/b"> a </a>'), 'signs behind a heading': fill(`<p><b>1. A${' .'.repeat(40)}</b></p><p>a</p>`), 'names of sizes': fill(`<i class="${'has-'.repeat(250)}">a</i>`), 'signs of HTML': `<p>${fill('&lt;a b=“c” ')}</p>`, 'a sign of HTML with spaces': `<p>&lt;a${fill(' ')}</p>`,
  'counters': each((n) => `<div class="vc_counter" data-to="${n + 1}"><b>0</b><i>a</i></div>`), 'boxes of a page builder': fill('<div class="vc_cta"><h4>a</h4><p>b</p></div>'), 'boxes of a page builder in each other': '<div class="vc_cta">'.repeat(500) + fill('<b>1</b><i>a</i>'), 'deep boxes of a page builder': fill(`<div class="vc_cta">${'<div><b>1</b>'.repeat(450)}a${'</div>'.repeat(450)}</div>`),
  'a counter with a long number': `<div class="vc_counter" data-to="${fill('1')}">0</div>`, 'tabs of a page builder': fill('<div class="vc_tabs"><ul><li>a</li><li>b</li></ul><div><div class="tab">c</div><div class="tab">d</div></div></div>'), 'lines that say what does not come': each((n) => `<p>Map ${n}:</p><div class="gmaps">a</div>`), 'steps with one number': fill('<h2>Step 1</h2><p>a</p>'),
  'galleries': each((n) => `<div class="gallery"><img src="/${n}.png"><img src="/a.png"></div>`), 'galleries in galleries': '<div class="gallery">'.repeat(500) + each((n) => `<img src="/${n}.png">`), 'galleries with words in galleries': '<div class="swiper">'.repeat(500) + each((n) => `<img src="/${n}.png">a`), 'large files beside pictures': `${'<div><img src="/a.png">'.repeat(500)}${fill('<a class="popup" href="/a.jpg"></a>')}`,
  'lines above films': each((n) => `<p>Video ${n}</p><iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>`), 'captions that change': each((n) => `<figure><img src="/${n}.png"><figcaption>${n % 2 ? 'Before' : 'After'}</figcaption></figure>`), 'what people say': fill('<p>– Robin: Pass me the bread, please.</p>'),
  'signs that change': fill('<p>+ a</p><p>- b</p>'), 'a step that never ends': `${[1, 2, 3].map((n) => `<p>Step ${n}: ${fill('and then ').slice(0, MB / 3)}</p><p>a</p>`).join('')}`, 'lines above ornaments': fill('<p>So:</p><div class="vc_separator"></div><h2>a</h2>'),
  'prices with cents': fill('<div class="elementor-price-table"><b class="elementor-price-table__integer-part">8</b><i class="elementor-price-table__fractional-part">5</i></div>'), 'years': fill('<div class="wp-block-uagb-content-timeline"><div>2009</div><h3>a</h3><div>2012</div><h3>b</h3></div>'), 'tabs of Divi': fill('<div class="et_pb_tabs"><ul class="et_pb_tabs_controls"><li>a</li><li>b</li></ul><div class="et_pb_all_tabs"><div class="et_pb_tab">c</div><div class="et_pb_tab">d</div></div></div>'),
  'first letters': fill('<span class="dropcap">A</span><p>b</p>'), 'first letters in each other': '<span class="dropcap">'.repeat(500) + 'A' + fill('<i></i>'), 'a picture of an emoji': `<img src="/emoji/${fill('1f600-')}1f600.png">`,
};
/** As WordPress stores it, with shortcodes. */
const stored: Record<string, string> = {
  'brackets': fill('['), 'ends of shortcodes': fill('[/a]'), 'a shortcode with a long word': `[vc_row ${fill('a')}]`, 'a shortcode with quotes': `[vc_row ${fill('a="')}]`, 'a shortcode with tags': `[vc_row ${fill('<')}]`, 'shortcodes that nobody knows': fill('[a b=1]'), 'shortcodes in a heading': `<h2>${fill('<b> </b>[a b=1]')}</h2>`,
  'shortcodes that never end': `${fill('[code]')}[/code]${fill('[/css]')}`, 'shortcodes in shortcodes': '[title]'.repeat(50_000) + fill('a\n\n') + '[/title]'.repeat(50_000), 'paragraphs without tags': fill('a\n\n'), 'numbers of pictures': `[gallery ids="${fill('1,').slice(0, 300_000)}1"]`, 'tables of contents': fill('<p>a<br>b</p>[toc]'), 'films in lines': fill('https://youtu.be/abcdefghijk\n'),
};
const others: Record<string, () => unknown> = {
  'headings nearly like the title': () => cleanText(fill('<h3>One two three four and six</h3><p>a</p>'), { ...o, title: 'One two three four five six' }).html(), 'a long title in many headings': () => { const title = each((n) => `w${n} `).slice(0, 900); return cleanText(fill(`<h3>${title}x</h3><p>a</p>`), { ...o, title }).html(); },
  'words of a page': () => articleIn(`<main>${'<div>'.repeat(500)}${fill('abc ')}`, fill('abc ')), 'links of a page': () => linksOn(fill('<a href="/x">a</a>'), home), 'the author of a page': () => authorOn(`${'<div>'.repeat(9000)}<a rel="author" href="/author/x">a</a>`, home), 'the data of a page': () => ['<script application/ld+json>', '<script application/ld+json ', '<script type="application/ld+json">{"@type":"Person","name":"a"}</script>', '['].map((x) => authorOn(`<a rel="author" href="/author/x">a</a><script type="application/ld+json">${fill(x)}</script>`, home)), 'the head of a page': () => headOf(`<head>${fill('<meta name=a content=b>')}`),
  'tags in a name': () => decodeHtml(fill('<b>')), 'entities in a name': () => decodeHtml(fill('&amp')),
  'a sitemap with spaces': () => readSitemap(`<loc>${fill(' ')}a<b`), 'a sitemap': () => readSitemap(fill('<loc><![CDATA[a</loc>')), 'robots.txt': () => sitemapsOf({ get: async (url: string) => ({ status: url.endsWith('robots.txt') ? 200 : 404, body: new TextEncoder().encode(fill('\n')) }) } as unknown as Visits, home),
  'a title for search engines': () => post({ head: { title: `%%title%%${' -'.repeat(MB / 2)} a`, description: fill('%a(') } }), 'saved blocks': () => post({ content: { raw: fill('<!-- wp:block {"ref":5 ') } }), 'a short text': () => thinOf(post({ content: { raw: fill('<') } })),
  'categories': () => { const all = Array.from({ length: 20_000 }, (_, i) => ({ id: i + 1, slug: `c${i}`, name: 'C', parent: i })), terms = termsOf(all, home); return terms.map((t) => termPath(t, terms, '/{slug}')).length + parentsFrom(terms, [{ path: fill('/a'), categories: ['a'] }]).length; },
  'an article of an export file': () => wxr(`<title>${fill('&#1')}</title><content:encoded><![CDATA[${fill('<![CDATA[')}]]></content:encoded>`), 'fields of an export file': () => wxr(fill('<category domain="category" nicename="a"><![CDATA[A]]></category>')), 'an export file without an end': () => { const x = new Wxr(() => {}); x.push(`<rss><channel><item>${fill('<![CDATA[')}`); return x.whole; },
};

describe('an awkward text of a megabyte', () => {
  it.each([...Object.entries({ ...texts, ...typed }).map(([name, html]): [string, () => unknown] => [name, () => clean(html)]), ...Object.entries(stored).map(([name, html]): [string, () => unknown] => [name, () => clean(html, true)]), ...Object.entries(others)])('%s', async (_, read) => {
    const began = performance.now();
    await read();
    expect(performance.now() - began).toBeLessThan(20_000);
  });
  it('is refused with the reason where its HTML would become a thousand times as long, or endlessly deep, or where nobody could read it', () => {
    expect(() => clean('<div>'.repeat(600))).toThrow('more than 512 elements stand inside each other');
    expect(() => clean(`<p>${Array.from({ length: 300 }, (_, n) => `<font size="${n}">`).join('')}</p>${'<p>a</p>'.repeat(300)}`)).toThrow('never closed');
    expect(() => clean('<p>a'.repeat(200_001))).toThrow('more than 200000 elements');
    expect(() => clean('a\n'.repeat(200_001), true)).toThrow('more than 200000 lines');
    // One long address, or one long title, that would stand in every line of it.
    expect(() => clean(`<a href="${home}/${'a'.repeat(50_000)}">${'<p>a</p>'.repeat(1000)}</a>`)).toThrow('more than 10 million letters');
    expect(() => cleanText('<iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe><p>a</p>'.repeat(1000), { ...o, title: 'T'.repeat(50_000) }).html()).toThrow('more than 10 million letters');
  });
});
