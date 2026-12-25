// Words of an old article that nobody saw there: links that somebody has put into it for search engines. And what looks like that and is part of the article.
import { describe, expect, it } from 'vitest';
import { cleanText } from '../src/import/clean.js';

const clean = (html: string) => cleanText(html, { base: 'https://old.example.com/tips/bikes/', title: 'Title' }), LINK = '<a href="https://casino.example/">Buy pills</a>', styled = (style: string, inside = LINK) => `<div style="${style}">${inside}</div>`;

describe('words that nobody saw on the old website', () => {
  it.each([
    ['hidden', `<p hidden>${LINK}</p>`], ['display', styled('display:none')], ['display with spaces and capitals', styled('color:red; DISPLAY : none !important')], ['visibility', styled('visibility: hidden')], ['opacity', styled('opacity:0')], ['opacity in percent', styled('opacity: .0%')],
    ['letters without a size', `<span style="font-size:0">${LINK}</span>`], ['letters of a pixel', styled('font-size: 1px; color: #fff')], ['no height', styled('height:0;overflow:hidden')], ['no width', styled('max-width: 0px; overflow: hidden')], ['one pixel', styled('width:1px;height:1px;overflow:hidden')],
    ['clip', styled('clip:rect(0,0,0,0);position:absolute')], ['clip far down', styled('position:absolute;clip:rect(426px,auto,auto,425px)')], ['clip-path', styled('clip-path: inset(50%)')], ['left of the window', styled('position:absolute;left:-9999px')], ['above it', styled('position: fixed; top: -500px')],
    ['a margin', styled('margin-left:-9999px')], ['in one rule', styled('margin: 0 0 0 -9999px')], ['the first line', styled('text-indent:-999px')], ['made small', styled('transform: scale(0)')], ['moved away', styled('transform: translate(0, -9999px)')], ['a ticker', `<marquee style="height:1px;width:1px">${LINK}</marquee>`],
    ['a style in the text', `<style>.a1b2, .x { position: absolute; clip: rect(470px, auto, auto, 470px) }</style><div class="a1b2">${LINK}</div>`], ['a script', `<script>document.write('<div style="display:none">')</script>${LINK}<script>document.write('</div>')</script>`],
    ['a script with other quotes', `<script language="JavaScript">document.write("<div style=\\"display:none\\">");</script>${LINK}<script>document.write("<\\/div>");</script>`],
    ['an item', `<ul><li>One</li><li style="opacity:0">${LINK}</li></ul>`], ['a row', `<table><tr><td>A</td><td>B</td></tr><tr hidden><td>${LINK}</td><td>x</td></tr></table>`], ['a cell', `<table><tr><td>A</td><td>B</td><td style="font-size:0">${LINK}</td></tr></table>`], ['a caption', `<figure><img src="/a.jpg"><figcaption style="height:0;overflow:hidden">${LINK}</figcaption></figure>`],
  ])('do not come over, and are named: %s', (_, html) => {
    const c = clean(`<p>Text.</p>${html}<p>More.</p>`);
    expect(c.html()).toMatch(/^<p>Text\.<\/p>[^]*<p>More\.<\/p>$/);
    expect(c.html()).not.toMatch(/pills|casino/);
    expect(c.lost).toMatchObject([{ kind: 'hidden text, probably spam', what: expect.stringContaining('Buy pills') }]);
  });

  it.each([
    ['the box of a film', '<div style="position:relative;padding-bottom:56.25%;height:0;overflow:hidden"><iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe></div>', 'abcdefghijk'],
    ['a part of an accordion', '<div class="accordion-content" style="display:none"><p>Four bar.</p></div>', 'Four bar.'], ['a part of tabs', '<div role="tabpanel" hidden><p>Four bar.</p></div>', 'Four bar.'], ['a part that a button opens', '<div id="a1" role="region" aria-labelledby="b1" hidden><p>Four bar.</p></div>', 'Four bar.'],
    ['a part with its title elsewhere', '<a role="tab" href="#p1">Front</a><div id="p1" style="display:none"><p>Four bar.</p></div>', 'Four bar.'], ['what is found in the page', '<p hidden="until-found">Four bar.</p>', 'Four bar.'],
    ['what comes in while somebody scrolls', '<div style="opacity:0" data-aos="fade-up"><p>Four bar.</p></div><div class="ult-animation" style="opacity: 0;"><p>And two.</p></div><p style="opacity:0;transition:opacity .3s">Then ride.</p>', 'Four bar.</p>\n<p>And two.</p>\n<p>Then ride.'],
    ['a section with a picture', '<div style="opacity:0"><h2>Air</h2><p>Four bar.</p><img src="/a.jpg"></div>', 'Four bar.'], ['a box that only closes gaps', '<div style="font-size:0"><div style="display:inline-block;font-size:16px">Four bar.</div></div>', 'Four bar.'], ['a picture in one', '<p style="font-size:0"><img src="/a.jpg"></p>', '/a.jpg'],
    ['a box above another', '<div class="wp-block-group" style="margin-top:-120px"><p>Four bar.</p></div>', 'Four bar.'], ['a narrow column', '<div style="width:5%;overflow:hidden"><p>Four bar.</p></div>', 'Four bar.'], ['a box without a height that shows all', '<div style="height:0"><p>Four bar.</p></div>', 'Four bar.'],
    ['what a style hides on phones alone', '<style>@media (max-width: 600px) { .wide { display: none } } .wide p { opacity: 0 }</style><div class="wide"><p>Four bar.</p></div>', 'Four bar.'], ['half to be seen', styled('opacity:.5', '<p>Four bar.</p>'), 'Four bar.'],
  ])('come over where a reader could see them: %s', (_, html, words) => {
    const c = clean(`<p>Text.</p>${html}`);
    expect(c.html()).toContain(words);
    expect(c.lost).toEqual([]);
  });

  // As the lessons for beginners write them, from which people copy into their articles.
  const EGGS = 'Boil the eggs for nine minutes.', css = (rules: string, html: string) => `<style>${rules}</style>${html}`;
  it.each([
    ['tabs', css('.tab{overflow:hidden} .tab button{float:left} .tabcontent{display:none;padding:6px 12px}', `<div class="tab"><button class="tablinks" onclick="openCity(event, 'Rice')">Rice</button><button class="tablinks" onclick="openCity(event, 'Eggs')">Eggs</button></div><div id="Rice" class="tabcontent"><p>Rinse it.</p></div><div id="Eggs" class="tabcontent"><p>${EGGS}</p></div>`)],
    ['tabs whose buttons have lost what they do', css('.tabcontent{display:none}', `<div class="tab"><button>Rice</button><button>Eggs</button></div><div id="Rice" class="tabcontent"><p>Rinse it.</p></div><div id="Eggs" class="tabcontent"><p>${EGGS}</p></div>`)],
    ['a part that folds', css('.content{padding:0 18px;display:none;overflow:hidden}', `<button type="button" class="collapsible">How long?</button><div class="content"><p>${EGGS}</p></div>`)],
    ['a part that grows', css('.content{max-height:0;overflow:hidden;transition:max-height .2s}', `<button class="collapsible">How long?</button><div class="content"><p>${EGGS}</p></div>`)],
    ['the rest of a text', css('#more {display: none;}', `<p>First the water<span id="dots">...</span><span id="more"> ${EGGS}</span></p><button onclick="myFunction()" id="myBtn">Go on</button>`)],
    ['an answer behind a button', `<button>How long?</button><p hidden>${EGGS}</p>`], ['an answer behind a link', `<p><a href="#" onclick="return show(this)">Show the answer</a></p><div style="display:none"><p>${EGGS}</p></div>`], ['an answer with its button below', `<div style="display:none">${EGGS}</div><p><button>Respuesta</button></p>`],
    ['a tick that opens', css('#r,.recipe{display:none} #r:checked ~ .recipe{display:block}', `<input type="checkbox" id="r"><label for="r">The recipe</label><div>Eggs</div><div class="recipe">${EGGS}</div>`)],
    ['a hint at a word', css('.tooltip .tooltiptext{visibility:hidden;position:absolute} .tooltip:hover .tooltiptext{visibility:visible}', `<p>Hard <span class="tooltip">eggs <span class="tooltiptext">${EGGS}</span></span></p>`)],
    ['words over a picture', css('.overlay{position:absolute;opacity:0} .container:hover .overlay{opacity:1}', `<div class="container"><img src="/a.jpg"><div class="overlay"><a href="https://eggs.example/">${EGGS}</a></div></div>`)],
    ['slides', css('.mySlides{display:none}', `<div class="slideshow-container"><div class="mySlides">Hard eggs</div><div class="mySlides">${EGGS}</div></div>`)], ['a choice', css('.filterDiv{display:none} .show{display:block}', `<div class="filterDiv eggs">${EGGS}</div>`)],
    ['the first line of a list from Word', `<p style="margin-left:108.0pt;text-indent:-108.0pt">Eggs: ${EGGS}</p>`], ['the same in inches', `<p style="margin:0in 0in 8pt 1.5in;text-indent:-1.5in">Eggs: ${EGGS}</p>`], ['the same in pixels', `<p style="padding-left:150px;text-indent:-150px">Eggs: ${EGGS}</p>`],
    ['a class that fades in', css('.fx{opacity:0}', `<div class="fx">${EGGS}</div>`)], ['a box that fades in', `<div id="b1" style="opacity:0">${EGGS}</div>`], ['a box that a script shows', `<div style="visibility:hidden">${EGGS}</div>`], ['names in another language', `<a class="aufklappen">Rezept anzeigen</a><div class="inhalt" style="display:none">${EGGS}</div>`],
    ['what a script opens', `<script>$("#flip").click(function(){$("#p7").slideToggle("slow")})</script><h3 id="flip">How long?</h3><div id="p7" style="display:none">${EGGS}</div>`], ['a dialog', `<dialog id="d"><p>${EGGS}</p></dialog><button onclick="d.showModal()">How long?</button>`], ['a part that opens by itself', `<details><summary>How long?</summary><p>${EGGS}</p></details>`],
    ['what is not for paper', css('@media print{.x{display:none}}', `<div class="x">${EGGS}</div>`)], ['a later rule', css('.x{display:none} .x{display:block}', `<div class="x">${EGGS}</div>`)], ['a rule for two classes', css('.x.y{display:block} .x{display:none}', `<div class="x y">${EGGS}</div>`)], ['a rule for an id', css('#z{display:block} .x{display:none}', `<div class="x" id="z">${EGGS}</div>`)],
    ['a style of its own', css('.x{display:none}', `<div class="x" style="display:block">${EGGS}</div>`)], ['a rule for something else', css('.closed .x{display:none}', `<div class="x">${EGGS}</div>`)],
  ])('come over where somebody opens them, or another rule shows them: %s', (_, html) => {
    const c = clean(`<p>Text.</p>${html}<p>More.</p>`);
    expect(c.html()).toContain(EGGS);
    expect(c.lost).toEqual([]);
  });

  it('come over once where one text is for phones and one for wide windows', () => {
    const both = (phone: string) => clean(css('.phone{display:none} @media (max-width:600px){.phone{display:block} .desk{display:none}}', `<table class="desk"><tr><td>Eggs</td><td>9 minutes</td></tr><tr><td>Rice</td><td>12 minutes</td></tr></table><div class="phone"><p>${phone}</p></div>`));
    expect([both('Eggs 9 minutes Rice 12 minutes').html().match(/9 minutes/g), both('Eggs: nine').html().includes('nine')]).toEqual([['9 minutes'], true]);
    expect([both('Eggs 9 minutes Rice 12 minutes').lost, both('Eggs: nine').lost]).toEqual([[], []]);
  });

  it('are only something to look at where they are no links to other websites, and nothing here says who opens them', () => {
    for (const html of [`<div style="display:none"><p>${EGGS}</p></div>`, `<p hidden>${EGGS} <a href="/eggs/">More of this</a></p>`, `<h2 style="text-indent:-9999px">${EGGS}</h2>`, css('.x{left:-9999px;position:absolute}', `<div class="x">${EGGS}</div>`)]) {
      const c = clean(`<p>Text.</p>${html}<p>More.</p>`);
      expect([c.html(), c.lost], html).toEqual(['<p>Text.</p>\n<p>More.</p>', [{ kind: 'hidden text', what: expect.stringContaining('Boil'), after: 'Text.' }]]);
    }
  });

  it('stay spam also between parts that open', () => {
    const c = clean(css('.tabcontent{display:none} .show{display:block} .a1b2{position:absolute;left:-9999px}', `<div class="tab"><button>Rice</button></div><div class="tabcontent">Rinse it.</div><p>Text.</p><div class="a1b2">${LINK}</div><p>More.</p>`));
    expect([c.html(), c.lost]).toEqual([expect.stringMatching(/^(?!.*casino)[^]*Rinse it\./), [{ kind: 'hidden text, probably spam', what: 'Buy pills', after: 'Text.' }]]);
  });
});
