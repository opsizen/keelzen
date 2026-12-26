// The text of an old article: what page builders, themes and plugins put around it goes, what people read stays in its order, and what cannot come
// over is named.
import { describe, expect, it } from 'vitest';
import { cleanText } from '../src/import/clean.js';
import { articleIn } from '../src/import/page.js';

const UPLOADS = 'https://old.example.com/wp-content/uploads';
const clean = (html: string, raw = false) => cleanText(html, { base: 'https://old.example.com/tips/bikes/', title: 'Title', raw });
const FILM = '<div class="kz-media ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/abcdefghijk" title="Title" loading="lazy" allowfullscreen></iframe></div>';

describe('the text of an old article', () => {
  it.each<[string, string, string]>([
    ['the blocks of WordPress', `<p class="has-text-align-center" style="color:red">A <strong>bold</strong> <a class="x" href="/shop/" target="_blank" rel="noopener nofollow">link</a></p><p>&nbsp;</p>
      <figure class="wp-block-image size-large"><a href="${UPLOADS}/a.png"><img class="wp-image-5" src="${UPLOADS}/a-300x200.jpg" srcset="x 300w" alt="Bike"></a><figcaption>Our <em>bike</em></figcaption></figure>
      <figure class="wp-block-table"><table class="has-fixed-layout"><thead><tr><th>Size</th><th>Price</th></tr></thead><tbody><tr><td>S</td><td>5</td></tr></tbody></table></figure>
      <figure class="wp-block-embed"><div class="wp-block-embed__wrapper">\nhttps://www.youtube.com/watch?v=abcdefghijk\n</div></figure>`,
    `<p>A <strong>bold</strong> <a href="https://old.example.com/shop/" rel="nofollow">link</a></p>
<figure><a href="${UPLOADS}/a.png"><img src="${UPLOADS}/a-300x200.jpg" alt="Bike"></a><figcaption>Our <em>bike</em></figcaption></figure>
<table>
<thead>
<tr><th>Size</th><th>Price</th></tr>
</thead>
<tbody>
<tr><td>S</td><td>5</td></tr>
</tbody>
</table>
${FILM}`],
    ['WPBakery', `<div class="vc_row wpb_row"><div class="wpb_column vc_col-sm-12"><div class="vc_column-inner"><div class="wpb_wrapper"><h2 class="vc_custom_heading">Tires</h2>
      <div class="wpb_text_column"><div class="wpb_wrapper"><p>One<br /><br />Two</p></div></div><div class="vc_empty_space"></div>
      <div class="vc_toggle"><div class="vc_toggle_title"><h4>Why?</h4></div><div class="vc_toggle_content"><p>Because.</p></div></div>
      <div class="vc_tta-container"><div class="vc_tta-tabs"><div class="vc_tta-tabs-container"><ul class="vc_tta-tabs-list"><li class="vc_tta-tab"><a href="#a"><span>Front</span></a></li><li class="vc_tta-tab"><a href="#b"><span>Back</span></a></li></ul></div>
      <div class="vc_tta-panels"><div class="vc_tta-panel" id="a"><div class="vc_tta-panel-heading"><h4 class="vc_tta-panel-title"><a href="#a"><span class="vc_tta-title-text">Front</span></a></h4></div><div class="vc_tta-panel-body"><p>42</p></div></div>
      <div class="vc_tta-panel" id="b"><div class="vc_tta-panel-heading"><h4 class="vc_tta-panel-title"><a href="#b"><span class="vc_tta-title-text">Back</span></a></h4></div><div class="vc_tta-panel-body"><p>38</p></div></div></div></div></div></div></div></div></div>`,
    '<h2>Tires</h2>\n<p>One</p>\n<p>Two</p>\n<h3>Why?</h3>\n<p>Because.</p>\n<h3>Front</h3>\n<p>42</p>\n<h3>Back</h3>\n<p>38</p>'],
    ['WPBakery that did not run', `<p>[vc_row][vc_column width=&#8221;1/2&#8243;][vc_custom_heading text=&#8221;Tires&#8221;][vc_column_text]</p><p>One</p><p>Two[/vc_column_text][vc_btn title=&#8221;Shop&#8221; link=&#8221;url:%2Fshop%2F|title:Shop&#8221;][/vc_column][/vc_row]</p>`,
      '<h2>Tires</h2>\n<p>One</p>\n<p>Two</p>\n<p><a href="https://old.example.com/shop/">Shop</a></p>'],
    ['Elementor', `<div data-elementor-type="wp-post" class="elementor"><section class="elementor-section"><div class="elementor-widget-heading"><h1 class="elementor-heading-title">Tires</h1></div>
      <div class="elementor-widget-text-editor">loose <b>text</b><p>and a paragraph</p></div>
      <div class="elementor-widget-video" data-settings='{"youtube_url":"https:\\/\\/youtu.be\\/abcdefghijk"}'><div class="elementor-video"></div></div>
      <div class="elementor-accordion-item"><div class="elementor-tab-title" role="button"><a>Why?</a></div><div class="elementor-tab-content" style="display:none">Because.</div></div>
      <div class="elementor-accordion-item"><div class="elementor-tab-title" role="button"><a>When?</a></div><div class="elementor-tab-content" style="display:none"><h5>Now</h5>Soon.</div></div></section></div>`,
    `<h2>Tires</h2>\n<p>loose <strong>text</strong></p>\n<p>and a paragraph</p>\n${FILM}\n<h3>Why?</h3>\n<p>Because.</p>\n<h3>When?</h3>\n<h4>Now</h4>\n<p>Soon.</p>`],
    ['Divi that did not run', '[et_pb_section][et_pb_row][et_pb_column type=&#8221;4_4&#8243;][et_pb_text]</p><h2>Tires</h2><p>One[/et_pb_text][et_pb_image src=&#8221;/p.jpg&#8221; alt=&#8221;Bike&#8221;][/et_pb_image][et_pb_toggle title=&#8221;Why?&#8221;]Because.[/et_pb_toggle][/et_pb_column][/et_pb_row][/et_pb_section]',
      '<h2>Tires</h2>\n<p>One</p>\n<img src="https://old.example.com/p.jpg" alt="Bike">\n<h3>Why?</h3>\n<p>Because.</p>'],
    ['tabs of a theme, whose titles stand in a row above', '<h2>Sizes</h2><div class="tabs"><ul class="tab-nav"><li><a href="#t1">Front</a></li><li><a href="#t2">Back</a></li></ul><div id="t1"><p>42</p></div><div id="t2"><p>38</p></div></div><h2>Next</h2>',
      '<h2>Sizes</h2>\n<h3>Front</h3>\n<p>42</p>\n<h3>Back</h3>\n<p>38</p>\n<h2>Next</h2>'],
    ['headings: no h1, no jumps, and the first is not the title once more', '<p>Hello</p><h1>“Title”</h1><h1>A</h1><h4><b>B</b></h4><h3></h3><h6>C</h6><h2>D</h2>'.replace(/[“”]/g, ''), '<p>Hello</p>\n<h2>A</h2>\n<h3>B</h3>\n<h4>C</h4>\n<h2>D</h2>'],
    ['the title once more above all other headings', '<h3>In short</h3><p>A</p><h2>Title</h2><h3>Why</h3><p>B</p><h3>How</h3><p>C</p>', '<h2>In short</h2>\n<p>A</p>\n<h2>Why</h2>\n<p>B</p>\n<h2>How</h2>\n<p>C</p>'],
    ['lists', '<ul><li>One<ul><li>Two</li></ul></li><li>&nbsp;</li></ul><ol start="3"><li>Step<br><img src="/s.png"></li></ol>', '<ul>\n<li>One\n<ul>\n<li>Two</li>\n</ul></li>\n</ul>\n<ol start="3">\n<li><p>Step</p>\n<img src="https://old.example.com/s.png"></li>\n</ol>'],
    ['quotes and code', '<blockquote class="x"><p>Said</p><cite>Robin</cite></blockquote><pre class="wp-block-code"><code>if (a &lt; b)\n  go()</code></pre><p>Use <code>ls</code></p>', '<blockquote><p>Said</p>\n<p>Robin</p></blockquote>\n<pre><code>if (a &lt; b)\n  go()</code></pre>\n<p>Use <code>ls</code></p>'],
    ['pictures that a script loads, and one that counts visitors', '<p>A<img class="lazy" src="data:image/gif;base64,R0" data-src="/l.jpg" alt="L"><noscript><img src="/l.jpg" alt="L"></noscript>B</p><img src="https://t.example.net/p.gif" width="1" height="1">', '<p>A</p>\n<img src="https://old.example.com/l.jpg" alt="L">\n<p>B</p>'],
    ['a film behind a cover, and one from a file', `<div class="yt-cover" data-src="https://www.youtube.com/embed/abcdefghijk"><img src="https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"><button aria-label="Play"></button></div>
      <div class="wp-playlist wp-video-playlist"><video></video><noscript><ol><li><a href="${UPLOADS}/ride.mp4">The ride</a></li></ol></noscript></div>`, `${FILM}\n<kz-video mp4="${UPLOADS}/ride.mp4" controls title="The ride"></kz-video>`],
    ['a film whose cover stands beside its player, or beside the button for it', `<div class="widget-video"><h3><span>In short</span></h3><div class="addon-video"><div><img src="/c.jpg"></div><div class="modal"><button><span>×</span></button><iframe></iframe></div>
      <button data-src="https://www.youtube.com/embed/abcdefghijk?autoplay=1"><span>Play it</span></button></div></div><div class="video-box"><img src="/2.jpg"><iframe src="https://www.youtube.com/embed/bcdefghijkl" title="Two"></iframe></div>`,
      `<h2>In short</h2>\n${FILM}\n${FILM.replace('abcdefghijk', 'bcdefghijkl').replace('"Title"', '"Two"')}`],
    ['captions from before the blocks', `<div id="attachment_9" class="wp-caption alignnone" style="width:310px"><img src="/9.jpg" alt=""><p class="wp-caption-text">Nine</p></div>[caption id="attachment_8" width="300"]<img src="/8.jpg" alt="Eight"> Eight here[/caption]`,
      '<figure><img src="https://old.example.com/9.jpg" alt=""><figcaption>Nine</figcaption></figure>\n<figure><img src="https://old.example.com/8.jpg" alt="Eight"><figcaption>Eight here</figcaption></figure>'],
    ['an e-mail address that Cloudflare hid', '<p>Write to <a class="__cf_email__" data-cfemail="422a2b02273a232f322e276c212d2f" href="/cdn-cgi/l/email-protection">[email&#160;protected]</a> or <a href="/cdn-cgi/l/email-protection#422a2b02273a232f322e276c212d2f">us</a>.</p>', '<p>Write to <a href="mailto:hi@example.com">hi@example.com</a> or <a href="mailto:hi@example.com">us</a>.</p>'],
    ['a shortcode that people read', '<p>Write [contact-form-7 id="12"] into the page. [Update]</p>', '<p>Write [contact-form-7 id="12"] into the page. [Update]</p>'],
    ['code in a box, as somebody without a button for it writes it', '<p>Copy this:</p><table><tbody><tr><td><p>.card a:hover { /* your class */</p><p>border: 1px solid black;</p><p>}</p></td></tr></tbody></table><p>Then save.</p>',
      '<p>Copy this:</p>\n<pre><code>.card a:hover { /* your class */\n  border: 1px solid black;\n}</code></pre>\n<p>Then save.</p>'],
    ['code between the words, with the quotes of a printed text', '<p>Put this below:<br>\n&lt;script&gt;<br>\n&nbsp; go(&#8220;now&#8221;);<br>\n&lt;/script&gt;</p><p>add_filter(&#8216;the_title&#8217;, &#8216;go&#8217;);</p><p>&lt;iframe src=&#8221;/a.pdf&#8221;&gt;&lt;/iframe&gt; shows it.</p>',
      '<p>Put this below:</p>\n<pre><code>&lt;script&gt;\n  go("now");\n&lt;/script&gt;\nadd_filter(\'the_title\', \'go\');</code></pre>\n<p>&lt;iframe src="/a.pdf"&gt;&lt;/iframe&gt; shows it.</p>'],
    ['words that only look like code', '<p>Choose a colour;<br>Click Save (or Ctrl+S);</p><p>Dear {name}, your order {number} is here.</p><p>&lt;Your name&gt;</p><p>Use <code>npm</code></p>', '<p>Choose a colour;<br>Click Save (or Ctrl+S);</p>\n<p>Dear {name}, your order {number} is here.</p>\n<p>&lt;Your name&gt;</p>\n<p>Use <code>npm</code></p>'],
    ['a table that only holds things in place', '<table><tr><td><p>One</p><p>Two</p></td></tr></table>', '<p>One</p>\n<p>Two</p>'],
    ['a button that a sentence speaks of, and those that only worked with a script', '<p>Press <button type="button">Save</button> to go on, then <button><b>Close</b></button>.</p><p>Was this helpful? <button>Yes</button> <button>No</button></p><p><button>More</button></p><p>按<button>保存</button>。</p>',
      '<p>Press Save to go on, then <strong>Close</strong>.</p>\n<p>Was this helpful?</p>\n<p>按保存。</p>'],
  ])('%s', (_, html, out) => { expect(clean(html).html()).toBe(out); });

  it('makes one block of code also where each line has a paragraph of its own in the stored text', () => {
    expect(clean('Copy this:\n<table>\n<tbody>\n<tr>\n<td style="width: 100%;">name\n\n{\n\ncolor: red;\n\n}</td>\n</tr>\n</tbody>\n</table>\nThen save.', true).html()).toBe('<p>Copy this:</p>\n<pre><code>name\n{\n  color: red;\n}</code></pre>\n<p>Then save.</p>');
  });

  it('says when next to nothing of its own stands in a text', () => {
    expect(['<p>All guides:</p><ul class="wp-block-latest-posts"><li><a href="/one/">One</a></li></ul>', '<p>[my_list id="1"]</p>', '<p>&nbsp;</p>', '<p>Short.</p>', '<p>Look:</p><img src="/a.jpg">[my_list id="1"]'].map((x) => clean(x).bare)).toEqual([true, true, true, false, false]);
  });

  it('reads the text as WordPress stores it: line breaks count, and a comment stands for what it fills in later', () => {
    const c = clean('One\nline\n\n<strong>Two</strong><br />\nthree\n<h2>Four</h2>\nFive\n<ul>\n <li>Six</li>\n</ul>\nhttps://youtu.be/abcdefghijk\n[video mp4="/ride.mp4"][/video]', true);
    expect(c.html()).toBe(`<p>One<br>line</p>\n<p><strong>Two</strong><br>three</p>\n<h2>Four</h2>\n<p>Five</p>\n<ul>\n<li>Six</li>\n</ul>\n${FILM}\n<kz-video mp4="https://old.example.com/ride.mp4" controls title="Title"></kz-video>`);
    const blocks = clean('<!-- wp:paragraph -->\n<p>One\ntwo</p>\n<!-- /wp:paragraph -->\n<!-- wp:latest-posts {"postsToShow":3} /-->\n<!-- wp:social-link {"url":"https://social.example"} /-->', true);
    expect(blocks.html()).toBe('<p>One two</p>');
    expect(blocks.lost).toEqual([{ kind: 'list of articles', what: 'latest-posts {"postsToShow":3}', after: 'One two' }]);
    expect(blocks.leftOut).toEqual({ 'share buttons': 1 });
  });

  it('names what cannot come over with its place, and only counts what the new website makes itself', () => {
    const c = clean(`<div id="ez-toc-container"><p>Contents</p><ul><li><a href="#a">A</a></li></ul></div><p>Write to us.</p><div class="wpcf7"><form><label>Your name <input></label><input placeholder="Email"></form></div>
      <p>We are here.</p><iframe src="https://www.google.com/maps/embed?pb=1"></iframe><p>[wpforms id="3"]</p>[products limit="4"]<div class="my-carousel-posts"><h3><a href="/a/">A</a></h3></div><p style="display:none">Casino</p><div class="owl-carousel"><img src="/1.jpg"><b>Air</b><img src="/2.jpg"></div>
      <p>${'The rest of a long text. '.repeat(20)}</p><div class="sharedaddy"><a href="https://social.example/share">Share</a></div><script>track()</script>`);
    const after = 'We are here.';
    expect(c.lost).toEqual([
      { kind: 'form', what: 'Your name, Email', after: 'Write to us.' }, { kind: 'map', what: 'https://www.google.com/maps/embed?pb=1', after }, { kind: 'form', what: '[wpforms id="3"]', after },
      { kind: 'shop list', what: '[products limit="4"]', after }, { kind: 'list of articles', what: 'my-carousel-posts', after }, { kind: 'hidden text', what: 'Casino', after }, { kind: 'slider', what: 'its 2 pictures stand one below the other', after },
    ]);
    expect(c.leftOut).toEqual({ 'tables of contents': 1, 'share buttons': 1 });
    expect(c.html()).not.toMatch(/Contents|Casino|Share|track/);
  });

  it('names what a plugin had around some words, and keeps these and the line above them', () => {
    const c = clean('<p>Do this first:</p><p>[kg_tip_box color="green"]Mind the <strong>ice</strong>.[/kg_tip_box]</p><p>A [highlight]long[/highlight] [tooltip text="Its links"]chain[/tooltip] lasts.</p><p>[one_half]Left.[/one_half]</p><p>[members_only]Ask us.[/members_only]</p>');
    expect(c.html()).toBe('<p>Do this first:</p>\n<p>Mind the <strong>ice</strong>.</p>\n<p>A long chain lasts.</p>\n<p>Left.</p>\n<p>Ask us.</p>');
    expect(c.lost).toEqual([
      { kind: 'shortcode', what: '[kg_tip_box color="green"]: only its words came', after: 'Do this first:' }, { kind: 'shortcode', what: '[tooltip text="Its links"]: only its words came', after: 'A long' },
      { kind: 'shortcode', what: '[members_only]: only its words came', after: 'Left.' },
    ]);
    // It is no article with nothing in it.
    expect(c.bare).toBe(false);
  });

  it('takes no part of the text for a list of articles or goods, whatever its element is called', () => {
    const text = `<p>${'Air first, then look at the side of the tire. '.repeat(12)}<a href="https://pump.example/">A pump</a> helps.</p>`, more = `<p>${'Then ride. '.repeat(80)}</p>`;
    for (const name of ['blog-post-intro', 'product-review', 'post-list']) {
      const c = clean(`<div class="${name}">${text}</div>${more}`);
      expect([c.html(), c.lost]).toEqual([clean(text + more).html(), []]);
    }
  });

  it('leaves out a table of contents, also one that somebody made by hand, with the words above it', () => {
    const items = (at: string) => `<ul><li><a href="${at}#a">One</a><ul><li><a href="${at}#b">Two</a></li></ul></li><li><a href="${at}#c">Three</a></li></ul>`, text = '<h2 id="a">One</h2>\n<p>A</p>';
    for (const contents of [`<div class="mce-toc"><h2>Contents</h2>${items('')}</div>`, `<h2>Contents</h2>${items('https://old.example.com/tips/bikes/')}`, `<p><b>In this article</b></p>${items('')}`]) {
      const c = clean(`${contents}<h2 id="a">One</h2><p>A</p>`);
      expect([c.html(), c.leftOut]).toEqual([text, { 'tables of contents': 1 }]);
    }
    expect(clean(`<h2>Bikes</h2>${items('')}<p>Read on.</p>`).html()).toBe('<h2>Bikes</h2>\n<p>Read on.</p>');
    expect(clean(`<h2>More</h2>${items('/tips/tires/')}`).html()).toContain('<li><a href="https://old.example.com/tips/tires/#a">One</a>');
  });

  it('leaves out links that somebody typed to share the article, and no others that lead there', () => {
    const to = (at: string) => `<a href="https://www.facebook.com/sharer/sharer.php?u=${at}">Like</a> | <a href="https://twitter.com/intent/tweet?url=${encodeURIComponent(at)}&amp;text=Air">Tweet</a>`, own = 'https://www.old.example.com/tips/bikes/', mail = `<a href="mailto:?subject=Air&amp;body=${own}">Mail</a>`;
    for (const line of [`<p>Share this with a friend: ${to(own)} | ${mail}</p>`, `<p style="text-align: right;">${to(own)}</p>`]) { const c = clean(`<p>A</p>${line}`); expect([c.html(), c.leftOut, c.links]).toEqual(['<p>A</p>', { 'share buttons': 1 }, []]); }
    expect(clean(`A\n\nShare: ${to(own)}`, true).html()).toBe('<p>A</p>');
    for (const line of [to('https://old.example.com/tips/tires/'), `Ring us, or ${mail}, or come to the workshop on any day of the week but Monday, when we ride.`, `<a href="https://www.facebook.com/our-shop">We are there</a> | ${to(own)}`]) expect(clean(`<p>${line}</p>`).leftOut).toEqual({});
  });

  it('leaves out contents that somebody typed line by line, and nothing that only looks like them', () => {
    const said = (html: string) => html.replace(/<[^>]*>|\s+/g, ' ').replace(/ +/g, ' '), link = (n: number) => `<a href="#part-${n}">Part ${n}</a>`, text = '<h2>One</h2>\n<p>A</p>', by = (sign: (n: number) => string, between: string) => [1, 2, 3].map((n) => sign(n) + link(n)).join(between);
    for (const contents of [`<p><strong>In this guide</strong></p><p>${by((n) => `${n}. `, '<br>\n')}</p>`, `<p><b>In this guide</b><br>${by(() => '– ', '<br>')}</p>`, `<p>In short:</p><p>${by(() => '', '</p><p>')}</p>`]) {
      const c = clean(`${contents}<h2>One</h2><p>A</p>`);
      expect([c.html(), c.leftOut], contents).toEqual([text, { 'tables of contents': 1 }]);
    }
    const typed = clean(`<p><b>In this guide</b></p><p>${by((n) => `${n}. `, '<br>')}</p>${[1, 2, 3].map((n) => `<p><a id="part-${n}"></a><b>Step ${n}: Look</b></p><p>A</p>`).join('')}`);
    expect(typed.html()).toBe([1, 2, 3].map((n) => `<h2 id="part-${n}">Step ${n}: Look</h2>\n<p>A</p>`).join('\n'));
    for (const stays of [`<p>${link(1)}<br>${link(2)}</p>`, `<p>${link(1)}<br>${link(2)}<br>${link(3)} and more</p>`, `<p>${by(() => '', '<br>').replaceAll('#part', '/tips/tires/#part')}</p>`]) expect(said(clean(`${stays}${text}`).html())).toBe(said(`${stays}${text}`));
    expect(clean(`<p><b>Bikes</b></p><p>${by(() => '', '<br>')}</p><p>Read on.</p>`).html()).toBe('<p><strong>Bikes</strong></p>\n<p>Read on.</p>');
  });

  it('keeps the places that old links lead to at steps which somebody typed', () => {
    const after = '</p><p>Pump.</p>', text = `<p>Go to <a href="#two">two</a>, <a href="#Step%203">three</a>, <a href="https://old.example.com/tips/bikes/#five">five</a>, <a href="#tip">a tip</a> or <a href="#no">nowhere</a>.</p>
      <div id="box"><p><a id="one"></a><strong>Step 1: Look</strong>${after}</div><p><a name="two"></a></p><p><strong>Step 2: Turn</strong>${after}<p><strong><a name="Step 3">Step 3: Press</a></strong>${after}<p id="four"><strong>Step 4: Hold.</strong> Not too long.</p><p id="tip">A tip.</p><div id="five"><b>Step 5: Ride</b></div><p>Go.</p>`;
    const c = clean(text), heads = [...c.html().matchAll(/<h2( id="[^"]*")?>(Step \d)/g)].map((m) => [m[2], m[1]]);
    expect(heads).toEqual([['Step 1', ' id="one"'], ['Step 2', ' id="two"'], ['Step 3', ' id="Step-3"'], ['Step 4', ' id="four"'], ['Step 5', ' id="five"']]);
    expect(c.html()).toContain('<p>Go to <a href="#two">two</a>, <a href="#Step-3">three</a>, <a href="https://old.example.com/tips/bikes/#five">five</a>, a tip or nowhere.</p>');
    // The export file has no paragraphs, and only the first line behind an anchor has its name.
    const raw = cleanText('<a id="one"></a><b>Step 1: Look</b>\n\nPump.\n\n<a id="note"></a>A note.\n\nStep 2: Turn\n\nPump.\n\nStep 3: Press\n\nPump.', { base: 'https://old.example.com/a/', title: 'Air', raw: true }).html();
    expect([...raw.matchAll(/<h2[^>]*>/g)].map((m) => m[0])).toEqual(['<h2 id="one">', '<h2>', '<h2>']);
  });

  it('keeps the places that old links lead to: the id of a heading, of a word in it, or of an anchor right before it', () => {
    const c = clean(`<p>Read <a href="#oil">two</a>, <a href="https://www.old.example.com/tips/bikes#B%C6%B0%E1%BB%9Bc_1">one</a>, <a href="#air">three</a>, <a href="#note">a note</a> or <a href="/tips/bikes/#note">this one</a>, and <a href="/tips/tires/#oil">the tires</a>.</p>
      <h2><span id="B%C6%B0%E1%BB%9Bc_1">One</span></h2><p id="note">A</p><h2 id="oil"><span id="x">Two</span></h2><p>B</p><p><a name="air"></a></p><h2>Three</h2><p>C</p><h3 id="oil">Two again</h3><h3 id="main">Four</h3><h3 id='a" onclick="x'>Five</h3><ul><li><h4 id="six">Six</h4></li></ul>`);
    expect(c.html({ link: (href) => href.replace('https://old.example.com', '') })).toBe(`<p>Read <a href="#oil">two</a>, <a href="#Bước_1">one</a>, <a href="#air">three</a>, a note or <a href="/tips/bikes/#note">this one</a>, and <a href="/tips/tires/#oil">the tires</a>.</p>
<h2 id="Bước_1">One</h2>\n<p>A</p>\n<h2 id="oil">Two</h2>\n<p>B</p>\n<h2 id="air">Three</h2>\n<p>C</p>\n<h3>Two again</h3>\n<h3>Four</h3>\n<h3>Five</h3>\n<h4 id="six">Six</h4>`);
  });

  it('asks where each picture and link leads now, and leaves out what leads nowhere', () => {
    const c = clean('<img class="wp-image-7" src="/c-150x150.jpg"><p>See <a href="/tips/tires/">tires</a> and <a href="https://old.example.com/gone/">more</a>.</p><img src="/no.jpg" alt="x"><img src="/d.jpg">');
    expect(c.pictures).toEqual([{ src: 'https://old.example.com/c-150x150.jpg', id: 7, alt: '' }, { src: 'https://old.example.com/no.jpg', alt: 'x', after: 'See tires and more.' }, { src: 'https://old.example.com/d.jpg', alt: '', after: 'See tires and more.' }]);
    expect(c.links).toEqual(['https://old.example.com/tips/tires/', 'https://old.example.com/gone/']);
    // The cover stands above the text already.
    expect(c.html({ cover: '/media/c.jpg', picture: (p) => (p.id === 7 ? { src: '/media/c.jpg' } : p.src!.endsWith('no.jpg') ? undefined : { src: '/media/d.jpg', alt: 'From the library' }), link: (href) => (href.includes('gone') ? undefined : '/tips/tires/') }))
      .toBe('<p>See <a href="/tips/tires/">tires</a> and more.</p>\n<img src="/media/d.jpg" alt="From the library">');
  });

  it('leaves out the first picture when it is the cover, and keeps its caption as a line and the page that it leads to', () => {
    const to = { cover: '/c.jpg', picture: ({ src }: { src?: string }) => ({ src: new URL(src!).pathname }), link: (href: string) => new URL(href).pathname };
    for (const [html, out] of [
      ['<figure><img src="/c.jpg"><figcaption>The <a href="/lake/">lake</a> at nine</figcaption></figure><p>Fog.</p>', '<p><em>The </em><a href="/lake/"><em>lake</em></a><em> at nine</em></p>\n<p>Fog.</p>'],
      ['<p align="center"><img src="/c.jpg"></p><p align="center">Der See um neun</p><p>Nebel.</p><p>Mehr nicht.</p><p>Am Tag danach Sonne.</p><p>Wir fuhren weiter.</p>', '<p><em>Der See um neun</em></p>\n<p>Nebel.</p>\n<p>Mehr nicht.</p>\n<p>Am Tag danach Sonne.</p>\n<p>Wir fuhren weiter.</p>'],
      ['<a href="/shop/"><img src="/c.jpg"></a><p>Fog.</p>', '<a href="/shop/"><img src="/c.jpg"></a>\n<p>Fog.</p>'],
      // The file of the picture itself is no other page.
      ['<a href="/c.jpg"><img src="/c.jpg"></a><p>Fog.</p>', '<p>Fog.</p>'],
      ['<a href="/shop/"><img src="/c.jpg"></a><p>Fog.</p><a href="/c.jpg"><img src="/c.jpg"></a>', '<a href="/shop/"><img src="/c.jpg"></a>\n<p>Fog.</p>\n<a href="/c.jpg"><img src="/c.jpg"></a>'],
      ['<p>Fog.</p><img src="/c.jpg">', '<p>Fog.</p>\n<img src="/c.jpg">'],
    ] as const) expect(clean(html).html(to)).toBe(out);
  });
});

describe('an article in its public page', () => {
  const known = 'Air first, then look at the side of the tire before you pump it up.', text = `<p>${known}</p>`, page = (inside: string) => `<html><body><div class="elementor-location-header"><a href="/">Home</a></div>${inside}<footer>Bye</footer></body></html>`;
  it('has beside the known words what a theme adds to its page builder', () => {
    const row = `<div class="vc_row"><div class="wpb_wrapper"><div class="theme-film"><img src="/c.jpg"></div><div class="wpb_text_column">${text}</div></div></div>`;
    expect(articleIn(page(`<main><h1>Tires</h1><div class="entry">${row}</div><aside>More</aside></main>`), known)).toBe(row);
  });
  it('ends where the page around it begins, also when that is made with the same page builder', () => {
    const inside = `<div class="elementor-widget-container">${text}<p>Four bar.</p></div>`;
    expect(articleIn(page(`<div class="elementor-location-single"><div class="elementor-widget-wrap"><div class="elementor-widget-post-title">Tires</div><div class="elementor-widget-theme-post-content">${inside}</div><div class="elementor-widget-posts">More</div></div></div>`), known)).toBe(inside);
  });
});
