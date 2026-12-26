// What people meant by the look of a line in an old text: each rule where it applies, and where it leaves the text alone.
import { describe, expect, it } from 'vitest';
import { cleanText } from '../src/import/clean.js';

const read = (html: string, title = 'Title') => cleanText(html, { base: 'https://old.example.com/tips/bikes/', title });
/** Without the empty alt, which a picture without words has only beside a caption. */
const clean = (html: string, title?: string) => bare(read(html, title).html());
const bare = (html: string) => html.replaceAll('https://old.example.com', '').replaceAll(' alt=""', '');
const p = (...lines: string[]) => lines.map((x) => `<p>${x}</p>`).join('\n');
const large = (text: string, tag = 'b') => `<p><span style="font-size: 18pt;"><${tag}>${text}</${tag}></span></p>`;
const list = (...items: string[]) => `<ul>\n${items.map((x) => `<li>${x}</li>`).join('\n')}\n</ul>`;

describe('the title once more', () => {
  const parts = (n: number, level: number) => ['Tools', 'Air', 'Ride', 'Home'].slice(0, n).map((x) => `<h${level}>${x}</h${level}>\n<p>${x} first.</p>`).join('\n');
  it.each<[string, string, string, string]>([
    ['goes as the first heading, whatever its capitals and signs are', 'Mend a flat tire, in ten minutes', `<h2>MEND A FLAT TIRE IN TEN MINUTES!</h2><p>Look.</p>${parts(1, 3)}`, `<p>Look.</p>\n${parts(1, 2)}`],
    ['goes as a line in bold, without its accents', 'Réparer un pneu crevé', '<p><strong>Reparer un pneu crevé</strong></p><p>Regardez.</p>', p('Regardez.')],
    ['goes when it stands there twice', 'Einen Reifen flicken', `<h1>Einen Reifen flicken</h1><p><b>Einen Reifen flicken</b></p>${parts(2, 2)}`, parts(2, 2)],
    ['goes with a word less, below a picture', '自転車のタイヤのパンクを直す方法', `<p><img src="/a.jpg" alt=""></p><h2>自転車タイヤのパンクを直す</h2>${p('まず空気です。')}`, `<img src="/a.jpg" alt="">\n${p('まず空気です。')}`],
    ['stays where the guide begins behind an introduction', 'Einen Reifen flicken', `${p('Hallo!')}<h2>Einen Reifen flicken</h2>${parts(2, 3)}`, `${p('Hallo!')}\n<h2>Einen Reifen flicken</h2>\n${parts(2, 3)}`],
    ['goes there above three other headings, which move up', 'Einen Reifen flicken', `${p('Hallo!')}<h2>Einen Reifen flicken</h2>${parts(3, 3)}`, `${p('Hallo!')}\n${parts(3, 2)}`],
    ['goes beside others when nothing stands below it, also with a word less', 'Einen Reifen in zehn Minuten flicken', `${p('Hallo!')}<h2>Reifen in zehn Minuten flicken</h2>${parts(3, 2)}`, `${p('Hallo!')}\n${parts(3, 2)}`],
    ...([['steps', 'Schritt 1: Luft', 'Schritt 2: Mantel', 'Schritt 3: Schlauch'], ['bold numbers', '<strong>1. Luft</strong>', '<strong>2. Mantel</strong>', '<strong>3. Schlauch</strong>']] as const).map(([what, ...lines]): [string, string, string, string] =>
      [`goes above ${what}, which take its place beside the other headings`, 'Einen Reifen flicken', `${p('Hallo!')}<h2>Einen Reifen flicken</h2>${lines.map((x) => p(x, 'So geht es.')).join('')}<h2>Zum Schluss</h2>${p('Los.')}`, `${p('Hallo!')}\n${lines.map((x) => `<h2>${x.replace(/<.?strong>/g, '')}</h2>\n${p('So geht es.')}`).join('\n')}\n<h2>Zum Schluss</h2>\n${p('Los.')}`]),
    ['goes above steps and a smaller heading, which move up together', 'Einen Reifen flicken', `${p('Hallo!')}<h2>Einen Reifen flicken</h2>${[1, 2, 3].map((n) => p(`Schritt ${n}: Los`, 'So geht es.')).join('')}<h3>Zum Schluss</h3>${p('Los.')}`, `${p('Hallo!')}\n${[1, 2, 3].map((n) => `<h2>Schritt ${n}: Los</h2>\n${p('So geht es.')}`).join('\n')}\n<h2>Zum Schluss</h2>\n${p('Los.')}`],
    ['stays with a word more above a text of its own', 'Einen Reifen in zehn Minuten flicken', `${p('Hallo!')}<h2>Einen Reifen in nur zehn Minuten flicken</h2>${p('Los.')}${parts(3, 2)}`, `${p('Hallo!')}\n<h2>Einen Reifen in nur zehn Minuten flicken</h2>\n${p('Los.')}\n${parts(3, 2)}`],
    ['stays between them', 'Einen Reifen flicken', `${parts(1, 2)}<h2>Einen Reifen flicken</h2>${parts(3, 2)}`, `${parts(1, 2)}\n<h2>Einen Reifen flicken</h2>\n${parts(3, 2)}`],
    ['goes with another word for a guide', 'Hướng dẫn vá lốp xe đạp tại nhà', `<h2>Cách vá lốp xe đạp tại nhà</h2>${p('Bơm.')}`, p('Bơm.')],
    ['stays when it says more than a word more', 'Einen Reifen in zehn Minuten flicken', `<h2>Einen Reifen in zehn Minuten flicken, auch ohne Werkzeug</h2>${p('Los.')}`, `<h2>Einen Reifen in zehn Minuten flicken, auch ohne Werkzeug</h2>\n${p('Los.')}`],
    ['stays with a number of its own', 'Die besten Räder im Jahr 2014', `<h2>Die besten Räder im Jahr 2013</h2>${p('Los.')}`, `<h2>Die besten Räder im Jahr 2013</h2>\n${p('Los.')}`],
    ['stays when it says something else', 'Seis razones para reparar un pinchazo', `<h2>1. Una de las razones para reparar un pinchazo</h2>${p('Aire.')}`, `<h2>1. Una de las razones para reparar un pinchazo</h2>\n${p('Aire.')}`],
  ])('%s', (_, title, html, out) => { expect(clean(html, title)).toBe(bare(out)); });
  // What stands in the line alone would be lost.
  it.each<[string, string, string]>([
    ['an answer', 'Why I left the big city', 'Why I left the big city? No idea.'], ['a short answer', 'Can you freeze fresh bread', 'Can you freeze fresh bread? Yes!'], ['"not"', 'Bread is good for you', 'Bread is not good for you'], ['what the title denies', 'Warum Brot nicht krank macht', 'Warum Brot krank macht'],
    ['"without"', 'Et helt døgn på fjellet med barn', 'Et helt døgn på fjellet uten barn'], ['one word that is another', 'Comment choisir un petit vélo pour la ville', 'Comment choisir un grand vélo pour la ville'], ['a word more', 'Einen Reifen in zehn Minuten flicken', 'Einen Reifen in nur zehn Minuten flicken'],
    ['the same words in another order', 'Por qué el perro muerde al hombre del parque', 'Por qué el hombre muerde al perro del parque'], ['a character more', '自転車のパンクを直す方法', '自転車のタイヤのパンクを直す方法'], ['a denial of one character', '面包对你的身体很有好处吗', '面包对你的身体没有好处'],
    ['a denial at its end', 'रोज़ रोटी खाना सेहत के लिए अच्छा है', 'रोज़ रोटी खाना सेहत के लिए अच्छा नहीं है'], ['a word more that is written as two', 'Hướng dẫn vá lốp tại nhà', 'Hướng dẫn vá lốp xe đạp tại nhà'], ['a dog that guides', 'Dogs for the blind in Oslo', 'Guide dogs for the blind in Oslo'],
  ])('stays with %s, as a heading, in bold and behind an introduction', (_, title, line) => {
    for (const html of [`<h2>${line}</h2>\n${p('Los.')}`, `<p><strong>${line}</strong></p>\n${p('Los.')}`, `${p('Hallo!')}\n<h2>${line}</h2>\n${parts(4, 3)}`]) expect(clean(html, title)).toBe(html);
  });
});

describe('a caption typed as a line in the middle', () => {
  const pic = (n: number, caption?: string) => (caption === undefined ? `<p style="text-align: center;"><img src="/${n}.jpg" alt=""></p>` : `<figure><img src="/${n}.jpg" alt=""><figcaption>${caption}</figcaption></figure>`), text = p('Erst die Luft, dann der Mantel.', 'Danach der Schlauch.');
  it.each<[string, string, string]>([
    ['by its style', `${text}${pic(1)}<p style="text-align:center"><em>Das Ventil von oben</em></p>`, `${text}\n${pic(1, 'Das Ventil von oben')}`],
    ['by its class, its attribute and an old element', `${text}${pic(1)}<p class="has-text-align-center">Eins</p>${pic(2)}<p align="center">Zwei</p>${pic(3)}<center>Drei</center>`, `${text}\n${pic(1, 'Eins')}\n${pic(2, 'Zwei')}\n${pic(3, 'Drei')}`],
    ['not when it announces what follows', `${text}${pic(1)}<p align="center">So geht es:</p>`, `${text}\n<img src="/1.jpg" alt="">\n${p('So geht es:')}`],
    ['not when it is a whole sentence of the text', `${text}${pic(1)}<p align="center">${'Nun dreht man das Rad um und zieht mit beiden Händen kräftig am Mantel. '.repeat(2)}</p>`, `${text}\n<img src="/1.jpg" alt="">\n${p('Nun dreht man das Rad um und zieht mit beiden Händen kräftig am Mantel. '.repeat(2).trim())}`],
    ['not when it only parts the text', `${text}${pic(1)}<p align="center">* * *</p>`, `${text}\n<img src="/1.jpg" alt="">\n${p('* * *')}`],
    ['not in bold where the article has such lines without a picture too', `${text.repeat(3)}${pic(1)}<p align="center"><b>Zutaten</b></p>${text}<p align="center"><b>Zubereitung</b></p>${text}`, `${[text, text, text].join('\n')}\n<img src="/1.jpg" alt="">\n${p('<strong>Zutaten</strong>')}\n${text}\n${p('<strong>Zubereitung</strong>')}\n${text}`],
    ['in bold too where only the title and the line below a gallery look like it', `<p align="center"><b>Title</b></p>${text.repeat(5)}<div class="gallery">${pic(1)}${pic(2)}</div><p align="center"><b>Beide</b></p>${pic(3)}<p align="center"><b>Drei</b></p>${pic(4)}<p align="center"><b>Vier</b></p><h2>Luft</h2>${text}`,
      `${Array(5).fill(text).join('\n')}\n<div class="kz-gallery tight">\n<img src="/1.jpg" alt="">\n<img src="/2.jpg" alt="">\n</div>\n${p('<strong>Beide</strong>')}\n${pic(3, 'Drei')}\n${pic(4, 'Vier')}\n<h2>Luft</h2>\n${text}`],
    ['not in bold with a list or a text of its own below it, as a heading has', `${text}${pic(1)}<p align="center"><b>Ingredients</b></p><ul><li>flour</li><li>milk</li></ul>${text}${text}${pic(2)}<p align="center"><b>二日目</b></p>${text}${pic(3)}<p align="center"><b>Horaires</b></p><table><tr><td>Lundi</td><td>9 h</td></tr></table>`,
      `${text}\n<img src="/1.jpg" alt="">\n${p('<strong>Ingredients</strong>')}\n${list('flour', 'milk')}\n${text}\n${text}\n<img src="/2.jpg" alt="">\n${p('<strong>二日目</strong>')}\n${text}\n<img src="/3.jpg" alt="">\n${p('<strong>Horaires</strong>')}\n<table>\n<tbody>\n<tr><td>Lundi</td><td>9 h</td></tr>\n</tbody>\n</table>`],
    ['not when each picture has such a line above it and the last has none below', `${text}${text}<p align="center">Rouen</p>${pic(1)}<p align="center">Dieppe</p>${pic(2)}<p align="center">Fécamp</p>${pic(3)}${text}`, `${text}\n${text}\n${p('Rouen')}\n<img src="/1.jpg" alt="">\n${p('Dieppe')}\n<img src="/2.jpg" alt="">\n${p('Fécamp')}\n<img src="/3.jpg" alt="">\n${text}`],
    ...['Fig. 3', 'Abb. 2: Das Ventil', 'Photo of the lake', 'Foto de la rueda', 'Illustrasjon', 'Capture d’écran', '図 1', '写真：川辺', '示意图', 'चित्र 2', 'Hình 1. Van xe', 'Ảnh minh họa'].map((of): [string, string, string] => [`in bold too where it speaks of the picture: ${of}`, `${text}${pic(1)}<p align="center"><b>${of}</b></p>${text}`, `${text}\n${pic(1, of)}\n${text}`]),
    ...['Photo tips', 'Bilder', 'Foto kommt noch', '図書館', 'Hình thức', 'Figurines'].map((other): [string, string, string] => [`not in bold where it only begins with such a word: ${other}`, `${text}${pic(1)}<p align="center"><b>${other}</b></p>${text}`, `${text}\n<img src="/1.jpg" alt="">\n${p(`<strong>${other}</strong>`)}\n${text}`]),
    ['not when it has two lines, as a verse has', `${text}${pic(1)}<p align="center">The leaves are down,<br>the lamps are lit</p>${text}`, `${text}\n<img src="/1.jpg" alt="">\n${p('The leaves are down,<br>the lamps are lit')}\n${text}`],
    ['not where all lines stand in the middle, as in a poem', `<center><p>Das Rad</p><p>rollt</p><img src="/1.jpg" alt=""><p>und rollt</p><p>davon.</p></center>`, `${p('Das Rad', 'rollt')}\n<img src="/1.jpg" alt="">\n${p('und rollt', 'davon.')}`],
    ['goes when it says no more than the title', `${text}${pic(1, 'Title')}${pic(2, 'title')}`, `${text}\n<img src="/1.jpg" alt="">\n<img src="/2.jpg" alt="">`],
    ['goes when the heading right above says it, and names the picture then', `<h2>1. Le pneu</h2>${pic(1, 'Le pneu')}${text}<h2>Air</h2>${text}${pic(2, 'Air')}`, `<h2>1. Le pneu</h2>\n<img src="/1.jpg" alt="Le pneu">\n${text}\n<h2>Air</h2>\n${text}\n${pic(2, 'Air')}`],
    ['goes when all pictures share it, and names each of them then', `${text}${[1, 2, 3].map((n) => pic(n, 'Mein Rad')).join('')}`, `${text}\n${[1, 2, 3].map((n) => `<img src="/${n}.jpg" alt="Mein Rad">`).join('\n')}`],
    ['goes from ten pictures beside a single other', `${text}${[...Array(10).keys()].map((n) => pic(n, 'Mein Rad')).join('')}${pic(10, 'Der See')}`, `${text}\n${[...Array(10).keys()].map((n) => `<img src="/${n}.jpg" alt="Mein Rad">`).join('\n')}\n${pic(10, 'Der See')}`],
    ...[['Before', 'After', 'Before', 'After', 'Before', 'After'], ['Oslo', 'Oslo', 'Oslo', 'Bergen'], ['前', '後', '前', '後', '前', '後'], ['Foto: Robin', 'Foto: Robin', 'Foto: Robin'], ['Mein Rad', 'Mein Rad']].map((all): [string, string, string] => [`stays below each picture: ${all.join(', ')}`, `${text}${all.map((x, n) => pic(n, x)).join('')}`, `${text}\n${all.map((x, n) => pic(n, x)).join('\n')}`]),
  ])('%s', (_, html, out) => { expect(clean(html)).toBe(bare(out)); });
});

describe('a list typed with signs', () => {
  it.each(['+', '•', '*', '✓', '►', '◦', '・', '-', '–'])('%s before each line', (sign) => {
    expect(clean(p('You need:', `${sign} a pump`, `<b>${sign} glue</b> and patience`, 'That is all.'))).toBe(`${p('You need:')}\n${list('a pump', '<strong>glue</strong> and patience')}\n${p('That is all.')}`);
    expect(clean(`<p>You need:<br>${sign} a pump<br>${sign} glue<br>That is all.</p>`)).toBe(`${p('You need:')}\n${list('a pump', 'glue')}\n${p('That is all.')}`);
  });
  it('with numbers, which go on behind a picture', () => {
    expect(clean(`${p('1. Rad raus', '2) Luft raus')}<img src="/a.jpg">${p('3. Mantel ab', '4. Schlauch raus')}`)).toBe('<ol>\n<li>Rad raus</li>\n<li>Luft raus</li>\n</ol>\n<img src="/a.jpg">\n<ol start="3">\n<li>Mantel ab</li>\n<li>Schlauch raus</li>\n</ol>');
  });
  it.each(['1 – | 2 – | 3 –', '1 - | 2 - | 3 -', '#1 | #2 | #3', '# 1. | # 2. | # 3.', '1.- | 2.- | 3.-', '1、 | 2、 | 3、', '1） | 2） | 3）', '① | ② | ③', '１． | ２． | ３．', '१. | २. | ३.'])('with numbers like %s', (numbers) => {
    expect(clean(p(...numbers.split(' | ').map((n, i) => `${n} ${['Hjul av', 'Luft ut', 'Lapp på'][i]}`)))).toBe('<ol>\n<li>Hjul av</li>\n<li>Luft ut</li>\n<li>Lapp på</li>\n</ol>');
  });
  it('with numbers, also where an item begins with one', () => {
    expect(clean(p('1. Mehl', '2. 3 Eier', '3. 1/2 Liter Milch', '4. Salz'))).toBe('<ol>\n<li>Mehl</li>\n<li>3 Eier</li>\n<li>1/2 Liter Milch</li>\n<li>Salz</li>\n</ol>');
    expect(clean(p('1. 2 trứng', '2. 100 g bột', 'Trộn đều.'))).toBe(`<ol>\n<li>2 trứng</li>\n<li>100 g bột</li>\n</ol>\n${p('Trộn đều.')}`);
  });
  it('in an item of a list', () => {
    expect(clean('<ul><li>Outils :<br>– une pompe<br>– une rustine</li></ul>')).toBe(`<ul>\n<li>Outils :\n${list('une pompe', 'une rustine')}</li>\n</ul>`);
  });
  it('with ">" only where it is bold, for its look', () => {
    expect(clean(p('<b>&gt; </b>Luft', '<b>&gt;</b> Mantel'))).toBe(list('Luft', 'Mantel'));
  });
  it('of questions that something announces', () => {
    expect(clean(p('Hãy tự hỏi:', '– Lốp còn tốt không?', '– Bơm ở đâu?'))).toBe(`${p('Hãy tự hỏi:')}\n${list('Lốp còn tốt không?', 'Bơm ở đâu?')}`);
  });
  it('keeps two levels apart, whose first lines end with a colon', () => {
    expect(clean(p('+ Werkzeug:', '- Pumpe', '- Kleber', '+ Teile:', '- Mantel', '- Schlauch'))).toBe(`${p('+ Werkzeug:')}\n${list('Pumpe', 'Kleber')}\n${p('+ Teile:')}\n${list('Mantel', 'Schlauch')}`);
    expect(clean(p('Pro:', '+ 5 % leichter', '+ leise', 'Contra:', '- teuer', '- kein Licht'))).toBe(`${p('Pro:')}\n${list('5 % leichter', 'leise')}\n${p('Contra:')}\n${list('teuer', 'kein Licht')}`);
  });
  it.each<[string, string[]]>([
    ['people who talk to each other', ['— Bonjour !', '— Bonjour, tu as une pompe ?']], ['the same in Vietnamese', ['– Chào anh.', '– Chào em, em có bơm không?', '– Có chứ.']], ['the same in Spanish', ['—¿Vienes?', '—Sí, ya voy.']], ['the same in Arabic', ['- أهلا', '- هل لديك مضخة؟', '- نعم']],
    ['what somebody else wrote', ['&gt; Hallo Tom,', '&gt; bis morgen', '&gt; Robin']], ['words between dashes', ['Er kam', '– wie immer zu spät –', '– und ohne Luft –', 'an.']],
    ['a temperature and a telephone number', ['-5 °C', '-7 °C', '+1 555 0100', '+1 555 0101']], ['dates', ['1. Mai', '2. Juni']], ['dates in numbers', ['1. 5. Oslo', '2. 5. Bergen', '3. 5. 2014 Hamar']], ['numbers that begin in the middle', ['3. Platz', '4. Platz']], ['amounts', ['1 - 2 cups of flour', '2 - 3 eggs']], ['numbers that count something', ['1 egg', '2 onions']],
    ['what speaks for something and against it', ['+ léger', '+ silencieux', '- cher', '- sans lampe']], ['what is earned and spent', ['Im Januar 300 €', '- Schlauch 25 €', '- Pumpe 40 €', '+ Flohmarkt 60 €', '+ Kurse 120 €']], ['a price on top of another', ['Haircut $45', '+ Colour $30', '+ Wash $5']], ['prices behind dashes', ['– billett 50 kr', '– kaffe 30 kr']],
    ['what comes along and what does not', ['✅ ポンプ', '✅ パッチ', '❌ ハンマー']], ['what somebody says below a colon', ['Da sagte meine Oma:', '– Ich komme erst im nächsten Frühling zurück.', '– Dann warte ich hier am See auf dich, wie immer.']], ['people with their names', ['– Robin: Pass me the pump, please.', '– Kim: There is none left, you lost it.']],
    ['an interview', ['Hun forteller:', '– Vi begynte med to sykler i et lite lokale ved havna.', '– Etter hvert ble vi flere, og i dag er vi tolv stykker.', '– Neste år flytter vi til et større hus.', '– Da blir det plass til et verksted også.', '– Jeg gleder meg til å vise det fram.']],
    ['small headings', ['+ Front wheel:', 'Lift it.', '+ Back wheel:', 'Shift down.']], ['a line alone', ['You need:', '- patience', 'That is all.']],
  ])('leaves %s alone', (_, lines) => { expect(clean(p(...lines))).toBe(p(...lines)); });
});

describe('a heading typed with large letters', () => {
  const text = p('Lift the wheel and turn it, so that the valve stands above.', 'Then let the air out.');
  it('stands one level below the last real one, or beside one that looks like it', () => {
    expect(clean(`<h2>Repair</h2>${text}${large('Front wheel')}${text}${large('Back wheel', 'span')}${text}`)).toBe(`<h2>Repair</h2>\n${text}\n<h3>Front wheel</h3>\n${text}\n<h3>Back wheel</h3>\n${text}`);
    expect(clean(`<h2><span style="font-size: 24px">Repair</span></h2>${text}${large('Ride')}${text}`)).toBe(`<h2>Repair</h2>\n${text}\n<h2>Ride</h2>\n${text}`);
  });
  it('is one of the main parts where the text has no other', () => {
    expect(clean(`${text}<p class="has-large-font-size">前輪を外す</p>${text}`)).toBe(`${text}\n<h2>前輪を外す</h2>\n${text}`);
  });
  it.each(['1. Schläuche unter 10 €', 'Hidden gears', 'Heizung', 'Cherbourg', '祝日の営業', 'Holand'])('is one too with a price behind its number, or where it only begins like a greeting: %s', (line) => {
    expect(clean(`${text}${large(line)}${text}`)).toBe(`${text}\n<h2>${line}</h2>\n${text}`);
  });
  it('has something below it before the next part begins', () => {
    const real = `<h2>Air</h2>${text}`, small = `<h2>Tools</h2>${text}<h4>Pump</h4>${text}`;
    expect(clean(`${text}${large('Sunday song', 'i')}${real}`)).toBe(`${text}\n<p><em>Sunday song</em></p>\n<h2>Air</h2>\n${text}`);
    expect(clean(`${small.replace('<h4>', `${large('Front wheel')}<h4>`)}`)).toBe(`<h2>Tools</h2>\n${text}\n<h3>Front wheel</h3>\n<h4>Pump</h4>\n${text}`);
  });
  it.each<[string, string]>([
    ['a text in large letters', `<div style="font-size: 24px">${text}<p>Front wheel</p>${text}</div>`], ['a sentence', `${text}${large('Never ride on a flat tire.')}${text}`], ['two lines in a row, like an address', `${text}${large('Bike Shop')}${large('Main Street 1')}${text}`],
    ['a line that is large only in part', `${text}<p><span style="font-size: 24px">Tip</span> for the front wheel</p>${text}`], ['a price above a button', `${text}${large('From 49 €', 'span')}<p><a href="/shop/">Shop</a></p>`], ['the last line', `${text}${large('Have fun')}`],
    ...['49 €', 'Only this week 20 € off', 'Zehnerkarte 120 CHF', 'Abonnement 1 990 kr', '月額1,000円', '全场 99 元起', 'Combo 2 lốp 900.000 đ'].map((x): [string, string] => [`a price or an offer (${x})`, `${text}${large(x)}${text}`]),
    ...['Dear friends', 'Welcome to our shop', 'Tusen takk til alle', 'Liebe Freunde', 'Bonjour à tous', 'Queridos amigos', '皆さん、こんにちは', '亲爱的朋友们', 'प्रिय मित्रों', 'Xin chào các bạn'].map((x): [string, string] => [`a greeting (${x})`, `${text}${large(x)}${text}`]), ['a telephone number', `${text}${large('Tel. +1 555 0100')}${text}`], ['what somebody said', `${text}${large('“Life is like riding a bicycle”', 'em')}${text}`], ['a command', `${text}${large('npm install', 'code')}${text}`],
  ])('leaves %s alone', (_, html) => { expect(clean(html)).not.toMatch(/<h\d>/); });
});

describe('a line in bold with a number', () => {
  const text = p('Lift the wheel and turn it.', 'Then let the air out.');
  it.each(['1. | 2. | 3.', '#1 | #2 | #3', '1: | 2: | 3:', '1 – | 2 – | 3 –'])('is a heading below the last one when the others have the next numbers: %s', (numbers) => {
    const lines = numbers.split(' | ').map((n, i) => `${n} ${['Wheel', 'Tire?', 'Tube!'][i]}`);
    expect(clean(`<h2>Repair</h2>${lines.map((x) => `<p><strong><em>${x}</em></strong></p>${text}`).join('')}`)).toBe(`<h2>Repair</h2>\n${lines.map((x) => `<h3>${x}</h3>\n${text}`).join('\n')}`);
  });
  it('stands beside real headings that have the other numbers', () => {
    expect(clean(`<h2>1. Roue</h2>${text}<p>2. <strong>Pneu</strong></p>${text}<h2>3. Air</h2>${text}`)).toBe(`<h2>1. Roue</h2>\n${text}\n<h2>2. Pneu</h2>\n${text}\n<h2>3. Air</h2>\n${text}`);
  });
  it.each<[string, string]>([
    ['one alone', `<p><b>1. Wheel</b></p>${text}`], ['a row whose last line ends the text', `<p><b>1. Wheel</b></p>${text}<p><b>2. Tire</b></p>`], ['numbers that do not follow each other', `<p><b>2. Wheel</b></p>${text}<p><b>5. Tire</b></p>${text}`], ['lines that end in a comma', `<p><b>1. Wheel,</b></p>${text}<p><b>2. Tire,</b></p>${text}`],
    ['two with nothing between them', `${text}<p><b>3. Wheel</b></p><p><b>4. Tire</b></p>${text}`], ['a text that is bold as a whole', `<p><b>1. Wheel</b></p><p><b>Lift it.</b></p><p><b>2. Tire</b></p><p><b>Pull it.</b></p>`], ['lines without a number', `<p><b>Wheel</b></p>${text}<p><b>Tire</b></p>${text}`],
  ])('leaves %s alone', (_, html) => { expect(clean(html)).not.toMatch(/<h\d>/); });
});

describe('a heading that is none, and a line that is one', () => {
  const film = '<iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>', heads = (html: string) => clean(html).match(/<h\d>.*?<\/h\d>/g) ?? [];
  it('a text of several lines that somebody has made a heading is a paragraph', () => {
    const long = 'Wer sein Rad im Herbst einmal gründlich putzt, die Kette ölt und die Reifen aufpumpt, hat im Frühling nichts zu tun, spart Geld und kann schon am ersten warmen Tag losfahren.';
    expect(clean(`<h4>${long}</h4>`)).toBe(p(long));
    expect(heads(`<h4>${long.slice(0, 120)}</h4>`)).toHaveLength(1);
    expect(clean(`<details><summary>${long}</summary><p>Ja.</p></details>`)).toBe(`<h2>${long}</h2>\n${p('Ja.')}`);
  });
  it.each(['Video', 'Video guide', 'Video om hjulet', 'Das Video zum Reifenwechsel', 'Erklärvideo', 'Vidéo du montage', 'Vídeo sobre la rueda', '動画で見るパンク修理', 'パンク修理の動画', '视频教程', '教学视频', 'वीडियो गाइड', 'पंक्चर का वीडियो', 'Video hướng dẫn thay lốp'])('a short line that names the film below it is its heading: %s', (line) => {
    expect(heads(`<h2>Repair</h2>${p('Lift it.')}<p align="center">${line}</p>${film}<h3>Air</h3>`)).toEqual(['<h2>Repair</h2>', `<h3>${line}</h3>`, '<h3>Air</h3>']);
    expect(heads(`<p>${line}</p>${film}`)).toEqual([`<h2>${line}</h2>`]);
  });
  it.each(['So geht es am Telefon', 'パンクの直し方', 'Thay lốp trước'])('and so is another line that is bold, or that most of several films have: %s', (line) => {
    expect(heads(`<h2>Repair</h2>${p('Lift it.')}<p><b>${line}</b></p>${film}<h3>Air</h3>`)).toEqual(['<h2>Repair</h2>', `<h3>${line}</h3>`, '<h3>Air</h3>']);
    expect(heads(`<p>${line}</p>${film}${p('Lift it.')}<p>On a film</p>${film}${p('Then the tire.')}${film}`)).toEqual([`<h2>${line}</h2>`, '<h2>On a film</h2>']);
    expect(heads(`<p>${line}</p>${film}${p('Lift it.')}<p>On a film</p>${film}${p('Then the tire.')}${film}${p('And back.')}${film}`)).toEqual([]);
    expect(heads(`<p><b>${line}</b></p>${film}<p><b>Lift it.</b></p>`)).toEqual([]);
  });
  it('and does not stand below a step', () => {
    const steps = [1, 2, 3].map((n) => `<p>Step ${n}: Part ${n}</p>${p('Lift it.')}`).join('');
    expect(heads(`<h2>Repair</h2>${steps}<p><b>On a film</b></p>${film}<h2>Done</h2>`)).toEqual(['<h2>Repair</h2>', '<h3>Step 1: Part 1</h3>', '<h3>Step 2: Part 2</h3>', '<h3>Step 3: Part 3</h3>', '<h3>On a film</h3>', '<h2>Done</h2>']);
  });
  it.each<[string, string]>([
    ['a sentence', 'Here you can see how it works.'], ['a line that leads to the film', 'Watch this:'], ['who made it', 'Foto Robin'], ['the end of a sentence', 'and this is what it looks like'], ['a link', '<a href="/wheel/">The wheel</a>'], ['a step', 'Step 2: Watch it'], ['the title', 'Title'],
    ['a long line', 'Everything that you have to know about wheels before you take one off'], ['two lines', 'The wheel<br>The tire'],
    ...['Hope you like it', 'Enjoy the video', 'Video by Robin', 'Video coming soon', 'Filmen kommer snart', 'Viel Spaß mit dem Film', 'Vidéo de Robin', 'Disfruta del vídeo', '動画をご覧ください', '動画でご覧ください', '请看视频', 'वीडियो देखें', 'Video này của Robin'].map((line): [string, string] => [`an ordinary line (${line})`, line]),
  ])('leaves %s above a film alone', (_, line) => { expect(heads(`<p>${line}</p>${film}`)).toEqual([]); });
  it('leaves a line alone that stands right below a heading', () => { expect(heads(`<h2>Repair</h2><p>The wheel</p>${film}`)).toEqual(['<h2>Repair</h2>']); });
});

describe('the steps of a guide without headings', () => {
  it.each(['Step 1: | Step 2: | Step 3:', 'Bước 1: | Bước 2: | Bước 3:', 'Étape 1 | Étape 2 | Étape 3', 'Schritt 1 | Schritt 2 | Schritt 3', 'Paso 1 – | Paso 2 – | Paso 3 –', 'Trinn 1. | Trinn 2. | Trinn 3.', 'ステップ1 | ステップ2 | ステップ3', '手順1： | 手順２： | 手順3：', '步骤1： | 步骤2： | 步骤3：', '第1步 | 第2步 | 第三步', 'चरण 1: | चरण 2: | चरण 3:',
    'Step one: | Step two: | Step three:', 'Bước một: | Bước hai: | Bước ba:', 'Étape n°1 : | Étape n°2 : | Étape n°3 :', 'Schritt eins – | Schritt zwei – | Schritt drei –', 'Paso nº 1 | Paso nº 2 | Paso nº 3', 'Trinn nr. 1: | Trinn nr. 2: | Trinn nr. 3:', '步骤一： | 步骤二： | 步骤三：', 'स्टेप 1 – | स्टेप 2 – | स्टेप 3 –', 'चरण १: | चरण २: | चरण ३:'])('%s', (labels) => {
    const steps = labels.split(' | ').map((x, i) => `${x} ${['Wheel', 'Tire', 'Tube'][i]}`), pic = '<img src="/a.jpg">';
    expect(clean(steps.map((x) => `<p><b>${x}</b></p><p>${pic}</p>`).join(''))).toBe(steps.map((x) => `<h2>${x}</h2>\n${pic}`).join('\n'));
  });
  it('a long one is a heading with its first sentence or clause, and the rest stays below it', () => {
    const more = 'so the tire comes off without any tool, and nothing gets lost in the grass beside the road';
    expect(clean(`<h2>In short</h2>${p(`Step 1: Turn the bike over. Stand it on a cloth, ${more}.`, `Step 2: Pull the tire off with both hands, ${more}, as we saw.`, `Step 3: Take <a href="/glue/">glue</a> etc. from the box and wait`)}<p>Done.</p>`)).toBe(
      `<h2>In short</h2>\n<h3>Step 1: Turn the bike over</h3>\n<p>Stand it on a cloth, ${more}.</p>\n<h3>Step 2: Pull the tire off with both hands</h3>\n<p>So the tire comes off without any tool, and nothing gets lost in the grass beside the road, as we saw.</p>\n<h3>Step 3: Take <a href="/glue/">glue</a> etc. from the box and wait</h3>\n<p>Done.</p>`);
  });
  it('cuts none in brackets or between the parts of a list, and then only its number is the heading', () => {
    const long = 'Take the pump, the glue and the patch (the small one, not the large one) out of the box that stands below the bench beside the door and wait';
    expect(clean(p(`Step 1: ${long}.`, 'Step 2: Pump.', 'Now.', 'Step 3: Ride.', 'Fine.'))).toBe(`<h2>Step 1</h2>\n${p(`${long}.`)}\n<h2>Step 2: Pump</h2>\n${p('Now.')}\n<h2>Step 3: Ride</h2>\n${p('Fine.')}`);
    // What is in brackets at the end goes, and not the few words before it.
    const aside = '(when you have never cut one, look at the pictures in the article about the tools before you begin)';
    expect(clean(p('Step 1: Wheel', 'Off.', 'Step 2: Tire', 'Off.', `Step 3: Cut the patch into three, equal parts ${aside}`))).toContain(`<h2>Step 3: Cut the patch into three, equal parts</h2>\n<p>${aside}</p>`);
  });
  it('ends a heading that is longer than two lines of a phone where the first part of its sentence says enough', () => {
    const steps = (...lines: string[]) => clean(p(...lines.flatMap((x, i) => [`Step ${i + 1}: ${x}`, 'Off.'])));
    expect(steps('Open the settings of your account in the menu, then choose the language of all pages', 'Press the plus sign on the first of the two rows → Choose the block for words', 'Open the menu, then the page with all languages')).toBe(
      ['<h2>Step 1: Open the settings of your account in the menu</h2>', p('Then choose the language of all pages', 'Off.'), '<h2>Step 2: Press the plus sign on the first of the two rows</h2>', p('Choose the block for words', 'Off.'), '<h2>Step 3: Open the menu, then the page with all languages</h2>', p('Off.')].join('\n'));
    // The way through a menu, two names, and a comma after a few words.
    const whole = ['Open the settings of the whole website → languages of the pages → the first one', 'Write the name of the new part into the first field and its address into the second', 'When all is done, press the large button on the right side of the page once more'];
    expect(steps(...whole)).toBe(whole.map((x, i) => `<h2>Step ${i + 1}: ${x}</h2>\n${p('Off.')}`).join('\n'));
  });
  it.each([
    ['Loosen the two screws on the left side of the wheel | and then pull it out of the fork', 'Press the blue button at the bottom of the page | in order to keep all changes'], ['Løsne de to skruene på venstre side av hjulet | og deretter trekker du det ut av gaffelen', 'Trykk på den blå knappen nederst på siden | for å lagre alle endringene'],
    ['Lösen Sie die beiden Schrauben auf der linken Seite | und dann ziehen Sie das Rad aus der Gabel', 'Drehen Sie das Rad eine ganze Runde herum | anschließend sitzt der Reifen überall fest'], ['Desserrez les deux vis sur le côté gauche de la roue | puis tirez-la hors de la fourche', 'Appuyez sur le bouton bleu en bas de la page | afin d’enregistrer tous les changements'],
    ['Afloja los dos tornillos del lado izquierdo de la rueda | y luego sácala de la horquilla', 'Pulsa el botón azul que está al final de la página | para que se guarden todos los cambios'], ['車輪の左側にある二本のねじをゆっくりと緩めて | それからフォークからまっすぐ引き抜く', '前輪を両手でしっかりと持って床の上に置いて | そして空気がすべて抜けるまで待つ'],
    ['用扳手慢慢松开车轮左侧的两颗固定螺丝钉 | 然后把车轮从前叉里直接拉出来', '按一下这个网页最下面的那个蓝色的大按钮 | 以便保存刚才所做的全部更改'], ['पहिए के बाईं ओर लगे दोनों पेंच धीरे-धीरे ढीले करें | और फिर उसे कांटे से बाहर निकालें', 'पन्ने के सबसे नीचे बने नीले बटन को एक बार दबाएं | ताकि सारे बदलाव सहेजे जा सकें'],
    ['Nới lỏng hai con ốc ở bên trái của bánh xe trước | rồi kéo bánh xe ra khỏi càng', 'Nhấn vào nút màu xanh ở cuối trang phía bên phải | để lưu lại toàn bộ thay đổi'],
  ])('ends such a heading before "and then" and "in order to" too: %s', (...steps) => {
    const said = steps.map((x) => x.split(' | ') as [string, string]), html = p(...said.flatMap(([a, b], i) => [`Step ${i + 1}: ${a}${/[一-鿿ぁ-ヿ]$/u.test(a) ? '' : ' '}${b}`, 'Off.']), 'Step 3: Ride', 'Fine.');
    expect(clean(html)).toBe(`${said.map(([a, b], i) => `<h2>Step ${i + 1}: ${a}</h2>\n${p(b[0]!.toUpperCase() + b.slice(1), 'Off.')}`).join('\n')}\n<h2>Step 3: Ride</h2>\n${p('Fine.')}`);
  });
  it.each([
    'Turn the wheel a little with your hand every now and then while the glue is drying', 'Press the patch down with both of your thumbs until then without moving it on the tube', 'Trykk lappen godt ned med den store tommelen i stedet for å dra i den med hånden',
    'Ziehen Sie die Schraube an der Sattelstütze erst dann ganz fest an wenn die Höhe stimmt', 'Pon la rueda en su sitio y espera un poco más y después de pegar el parche aprieta', 'टायर को दोनों हाथों से पकड़कर रिम पर रखें और उसे एक बार फिर से जोर से दबाएं',
    '把轮胎放回轮圈上以后用你的双手紧接着把外胎的边缘全部压进轮圈里', 'Đặt miếng vá lên chỗ thủng của ruột xe và mười phút sau đó mới bơm hơi vào lốp', 'Trong phần này chúng ta sẽ cùng nhau tìm hiểu cách để vá một chiếc lốp xe',
  ])('and not where these words belong to what stands before them: %s', (step) => {
    expect(clean(p(`Step 1: ${step}`, 'Off.', 'Step 2: Tire', 'Off.', 'Step 3: Ride', 'Fine.'))).toContain(`<h2>Step 1: ${step}</h2>`);
  });
  it('two are enough where another heading makes three', () => {
    expect(clean(`<h2>Tools</h2>${p('A pump.', 'Schritt 1: Luft', 'Los.', 'Schritt 2: Mantel', 'Los.')}`)).toBe(`<h2>Tools</h2>\n${p('A pump.')}\n<h3>Schritt 1: Luft</h3>\n${p('Los.')}\n<h3>Schritt 2: Mantel</h3>\n${p('Los.')}`);
  });
  it('stay lines of text in a summary above the guide that counts them once more', () => {
    const all = ['Step 1: Wheel', 'Step 2: Tire', 'Step 3: Tube'], guide = (level: number) => all.map((x) => `<h${level}>${x}</h${level}>\n${p('Off.')}`).join('\n'), typed = p(...all.flatMap((x) => [x, 'Off.']));
    expect(clean(`${p(...all)}${typed}`)).toBe(`${p(...all)}\n${guide(2)}`);
    expect(clean(`${p(...all)}<h2>How to</h2>${typed}`)).toBe(`${p(...all)}\n<h2>How to</h2>\n${guide(3)}`);
  });
  it('looks for the end of a heading only where one can be, however long the text is', () => {
    const long = 'oil, '.repeat(4000), at = performance.now();
    expect(clean([1, 2, 3].map((n) => `<p>Step ${n}: ${long}</p>`).join(''))).toBe([1, 2, 3].map((n) => `<h2>Step ${n}</h2>\n<p>O${long.slice(1).trim()}</p>`).join('\n'));
    expect(performance.now() - at).toBeLessThan(5000);
  });
  it.each<[string, string]>([
    ['two steps', p('Step 1: Wheel', 'Off.', 'Step 2: Tire', 'Off.')], ['steps out of order', p('Step 1: Wheel', 'Off.', 'Step 3: Tube', 'Off.', 'Step 2: Tire', 'Off.')], ['a summary', p('Step 1: Wheel', 'Step 2: Tire', 'Step 3: Tube')],
    ['a text that names a step', p('Step by step.', 'Step 1 is easy.', 'Steps 2 to 4 too.', 'Stepping out.')],
    ['a story that counts steps', p('Step 1 is always the hardest, because the water is cold.', 'I was six.', 'Step 2 comes by itself.', 'It took a week.', 'Step 3 I never learned.', 'I sink.')],
    ...([['German', 'Schritt 1 ist schwer.', 'Schritt 2 geht von selbst.', 'Schritt 3 habe ich nie gelernt.'], ['Japanese', 'ステップ1はいつも難しいです。', 'ステップ2は簡単です。', 'ステップ3も楽しいです。'], ['Chinese', '第一步总是最难的。', '第二步是等。', '第三步也很难。'], ['Hindi', 'चरण 1 हमेशा कठिन है।', 'चरण 2 आसान है।', 'चरण 3 भी आसान है।']] as const).map(([language, ...lines]): [string, string] => [`the same in ${language}`, p(...lines.flatMap((x) => [x, 'Off.']))]),
  ])('leaves %s alone', (_, html) => { expect(clean(html)).toBe(html); });
  it('are named when two of them have the same number, unless they are parts of one', () => {
    const lost = (...steps: string[]) => read(p(...steps.flatMap((x) => [x, 'Off.']))).lost;
    expect(lost('Step 1: Wheel', 'Step 2: Tire', 'Step 2: Tube', 'Step 3: Air')).toEqual([{ kind: 'two steps with the same number', what: 'Step 2' }]);
    expect(lost('第1步：车轮', '第2步：外胎', '第2步：内胎')).toMatchObject([{ what: '第2步' }]);
    for (const steps of [['Step 1: Wheel', 'Step 2.1: Tire', 'Step 2.2: Tube'], ['Step 1: Wheel', 'Step 2: Tire', 'Step 1: Air', 'Step 2: Ride']]) expect(lost(...steps)).toEqual([]);
  });
  it('leaves them alone below three headings', () => {
    const html = `<h2>One</h2>\n<h2>Two</h2>\n<h2>Three</h2>\n${p('Step 1: Wheel', 'Off.', 'Step 2: Tire', 'Off.', 'Step 3: Tube', 'Off.')}`;
    expect(clean(html)).toBe(html);
  });
});

describe('the levels of the headings', () => {
  const heads = (levels: string) => [...levels].map((n, i) => `<h${n}>${'ABCDEFGHIJ'[i]}</h${n}>`).join(''), now = (levels: string) => (clean(heads(levels)).match(/<h\d/g) ?? []).map((x) => x[2]).join('');
  it.each([['3444324', '2333223'], ['2444', '2333'], ['23552', '23442'], ['34423', '23323'], ['33232', '22232'], ['1335', '2334'], ['5555', '2222']])('%s become %s: each old one gets one, in their order, and nothing before the first h2 stands below it', (old, is) => { expect(now(old)).toBe(is); });
});

describe('a block of a page builder is one thing', () => {
  const lost = (html: string) => { const c = read(`<p>Look here.</p>${html}`); return [bare(c.html()).replace(/^<p>Look here\.<\/p>\n?/, ''), c.lost.map((x) => `${x.kind} | ${x.what} | ${x.after}`)]; };
  const named = (name: string, text: string) => [`block of a page builder | ${name}: ${text} | Look here.`];
  it.each<[string, string, string, string[]]>([
    ['a counter of Massive Addons', '<div class="mpc-counter mpc-init"><div class="mpc-counter__counter"><div class="mpc-counter--target" data-to="68791">0</div><div class="mpc-counter--sizer">68791</div></div><h3 class="mpc-counter__heading">Riders</h3></div>', p('68791 Riders'), named('mpc-counter', '68791 Riders')],
    ['a counter of Elementor', '<div class="elementor-widget elementor-widget-counter"><div class="elementor-counter"><div class="elementor-counter-title">Riders</div><div class="elementor-counter-number-wrapper"><span class="elementor-counter-number" data-to-value="100">0</span><span class="elementor-counter-number-suffix">+</span></div></div></div>', p('Riders 100+'), named('elementor-widget-counter', 'Riders 100+')],
    ['a counter of Divi', '<div class="et_pb_module et_pb_number_counter" data-number-value="25"><div class="percent"><p><span class="percent-value"></span><span class="percent-sign">%</span></p></div><h3 class="title">Uphill</h3></div>', p('25% Uphill'), named('et_pb_number_counter', '25% Uphill')],
    ['bars of Divi', '<ul class="et_pb_module et_pb_counters"><li class="et_pb_counter"><span class="et_pb_counter_title">Front</span><span class="et_pb_counter_container"><span class="et_pb_counter_amount"><span class="et_pb_counter_amount_number">80%</span></span><span class="et_pb_counter_amount overlay">80%</span></span></li><li class="et_pb_counter"><span class="et_pb_counter_title">Back</span><span class="et_pb_counter_container"><span class="et_pb_counter_amount">60%</span></span></li></ul>', list('Front 80%', 'Back 60%'), []],
    ['bars of WPBakery', '<div class="vc_progress_bar wpb_content_element"><div class="vc_general vc_single_bar"><small class="vc_label">Front <span class="vc_label_units">80%</span></small><span class="vc_bar" data-value="80"></span></div><div class="vc_general vc_single_bar"><small class="vc_label">Back <span class="vc_label_units">60%</span></small><span class="vc_bar" data-value="60"></span></div></div>', '<p>Front 80%<br>Back 60%</p>', named('vc_progress', 'Front 80% Back 60%')],
    ['a box that turns over', '<div class="elementor-widget-flip-box"><div class="elementor-flip-box"><div class="elementor-flip-box__front"><h3 class="elementor-flip-box__layer__title">Front</h3><div>42 teeth</div></div><div class="elementor-flip-box__back"><h3 class="elementor-flip-box__layer__title">Back</h3><div>11 teeth</div><a class="elementor-flip-box__button elementor-button" href="#">More</a></div></div></div>', list('<strong>Front</strong>: 42 teeth', '<strong>Back</strong>: 11 teeth'), named('elementor-widget-flip-box without "More"', 'Front: 42 teeth Back: 11 teeth')],
    ['a box with a title, a second title and a real button', '<section class="vc_cta3-container"><div class="vc_general vc_cta3"><header><h2>Ride with us</h2><h4>Every Sunday</h4></header><p>From the bridge.</p><div class="vc_btn3-container"><a class="vc_general vc_btn3" href="/join/">Join</a></div></div></section>', '<p><strong>Ride with us</strong><br>Every Sunday<br>From the bridge.</p>\n<p><a href="/join/">Join</a></p>', named('vc_cta3', 'Ride with us Every Sunday From the bridge. Join')],
    ['a box whose icon is a letter of a font', '<div class="et_pb_module et_pb_blurb"><div class="et_pb_main_blurb_image"><span class="et-pb-icon">E</span></div><h4 class="et_pb_module_header"><span>Pump</span></h4><div class="et_pb_blurb_description"><p>For both tires.</p></div></div>', p('<strong>Pump</strong>: For both tires.'), named('et_pb_blurb', 'Pump: For both tires.')],
    ['words that change', '<div class="mpc-animated-text"><div class="mpc-animated-text__before">We ride</div><div class="mpc-animated-text__blocks"><div class="mpc-animated-text__block">uphill</div><div class="mpc-animated-text__block">downhill</div></div></div>', p('We ride uphill downhill'), named('mpc-animated-text', 'We ride uphill downhill')],
    ['what somebody said', '<div class="mpc-quote"><div class="mpc-quote__content"><div class="mpc-quote__signature"><span>Robin</span></div><div class="mpc-quote__description"><p>I ride every day.</p></div></div></div>', '<blockquote><p>I ride every day.</p>\n<p>Robin</p></blockquote>', named('mpc-quote', 'I ride every day. Robin')],
    ['a button that leads nowhere', '<div class="elementor-widget-button"><a class="elementor-button" href="#"><span>Click here</span></a></div>', '', named('elementor-widget-button', 'Click here')],
    ['a button of the block editor that leads nowhere', '<div class="wp-block-buttons"><div class="wp-block-button"><a class="wp-block-button__link" href="#">Click here</a></div></div>', '', named('wp-block-button', 'Click here')],
    ['a button of the block editor that leads somewhere', '<div class="wp-block-buttons"><div class="wp-block-button is-style-outline"><a class="wp-block-button__link" href="/shop/">Shop</a></div></div>', '<p><a href="/shop/">Shop</a></p>', []],
    ['a button that leads somewhere', '<div class="et_pb_button_module_wrapper"><a class="et_pb_button" href="/shop/">Shop</a></div>', '<p><a href="/shop/">Shop</a></p>', []],
    ['a list with icons', '<div class="elementor-widget-icon-list"><ul><li class="elementor-icon-list-item"><span>Pump</span></li><li class="elementor-icon-list-item"><span>Glue</span></li></ul></div>', list('Pump', 'Glue'), []],
    ['an icon in a sentence, whose name is written in it', '<p>Go <i class="material-icons">home</i> now.</p><div class="material-icons-list">Home</div>', '<p>Go now.</p>\n<p>Home</p>', []],
    ['a lone sign', '<div class="mpc-carousel__wrapper"><div class="mpc-carousel__count"><span>/</span></div><img src="/a.jpg"></div>', '<img src="/a.jpg">', []],
    ['a counter of Divi with a year in its label', '<div class="et_pb_number_counter" data-number-value="18000"><div class="percent"><p><span class="percent-value"></span></p></div><h3>Haarschnitte seit 2012</h3></div>', p('18000 Haarschnitte seit 2012'), named('et_pb_number_counter', '18000 Haarschnitte seit 2012')],
    ['a counter whose number stands there in another form', '<div class="vc_counter" data-count="18000"><span class="vc_counter-label">Depuis 2012</span><b>18 000 coupes</b></div>', '<p>Depuis 2012<strong> 18 000 coupes</strong></p>', named('vc_counter', 'Depuis 2012 18 000 coupes')],
    ['a counter with an element for each digit', '<div class="vc_odometer"><span>1</span><span>8</span><h3>हज़ार</h3></div>', p('18 हज़ार'), named('vc_odometer', '18 हज़ार')],
    ['a price of Elementor', '<div class="elementor-price-table"><h3 class="elementor-price-table__heading">Pequeño</h3><div class="elementor-price-table__price"><span class="elementor-price-table__currency">€</span><span class="elementor-price-table__integer-part">89</span><div class="elementor-price-table__after-price"><span class="elementor-price-table__fractional-part">50</span></div><span class="elementor-price-table__period">al mes</span></div></div>', p('<strong>Pequeño</strong>: €89.50 al mes'), named('elementor-price-table', 'Pequeño: €89.50 al mes')],
    ['a price of Avada', '<div class="fusion-pricing-table"><h3>Liten</h3><div class="price price-with-decimal"><span class="currency">kr </span><span class="integer-part">15</span><sup class="decimal-part">55</sup><span class="time">per uke</span></div></div>', p('<strong>Liten</strong>: kr 15.55 per uke'), named('fusion-pricing-table', 'Liten: kr 15.55 per uke')],
    ['a list of prices', '<ul class="elementor-price-list"><li><span class="elementor-price-list-title">Tageskarte</span><span class="elementor-price-list-separator"></span><span class="elementor-price-list-price">15 €</span></li><li><span class="elementor-price-list-title">Vé tuần</span><span class="elementor-price-list-separator"></span><span class="elementor-price-list-price">$60</span></li></ul>', list('Tageskarte 15 €', 'Vé tuần $60'), []],
    ['tabs of Divi', '<div class="et_pb_tabs"><ul class="et_pb_tabs_controls"><li class="et_pb_tab_0"><a href="#">冬</a></li><li class="et_pb_tab_1"><a href="#">夏</a></li></ul><div class="et_pb_all_tabs"><div class="et_pb_tab et_pb_tab_0"><p>九時から。</p></div><div class="et_pb_tab et_pb_tab_1"><p>八時から。</p></div></div></div>', list('<strong>冬</strong>: 九時から。', '<strong>夏</strong>: 八時から。'), named('et_pb_all_tabs', '冬: 九時から。 夏: 八時から。')],
    ['its real headings', '<div class="vc_custom_heading"><h2>Tires</h2></div><p>Air.</p><div class="elementor-widget-heading"><h3 class="elementor-heading-title">Front</h3></div><p>Air.</p>', '<h2>Tires</h2>\n<p>Air.</p>\n<h3>Front</h3>\n<p>Air.</p>', []],
    ['words about buttons', '<div class="about-buttons"><h2>Buttons</h2><p>They click.</p></div>', '<h2>Buttons</h2>\n<p>They click.</p>', []],
  ])('%s', (_, html, out, names) => { expect(lost(html)).toEqual([out, names]); });
  it.each<[string, string, string, string[]]>([
    ['a box that is called like its button', '<div class="fusion-content-boxes"><div class="content-box-wrapper link-type-button"><h2>Bremsen</h2><p>Wir nehmen sie auseinander.</p><a class="fusion-button" href="#">Buchen</a></div><div class="content-box-wrapper link-type-button"><h2>Gänge</h2><p>Sie klicken wieder.</p><a class="fusion-button" href="/book/">Buchen</a></div></div>', '<ul>\n<li><strong>Bremsen</strong>: Wir nehmen sie auseinander.</li>\n<li><p><strong>Gänge</strong>: Sie klicken wieder.</p>\n<p><a href="/book/">Buchen</a></p></li>\n</ul>', named('fusion-content-boxes without "Buchen"', 'Bremsen: Wir nehmen sie auseinander. Gänge: Sie klicken wieder. Buchen')],
    ['a box around a button, and what a sentence in it says of one', '<div class="wp-block-uagb-info-box wp-block-button"><h3>Kjør med oss</h3><p>Hver søndag <a href="#">klokka ni</a>. Trykk <span class="btn">Lagre</span> her.</p><a href="#">Bli med</a></div>', p('<strong>Kjør med oss</strong>: Hver søndag klokka ni. Trykk Lagre her.'), named('wp-block-uagb-info-box without "Bli med"', 'Kjør med oss: Hver søndag klokka ni. Trykk Lagre her.')],
    ['words beside a button', '<div class="vc_cta3"><h2>看房</h2><div class="button-row"><a href="#">预约</a> 或致电 555 0100</div></div>', p('<strong>看房</strong>: 或致电 555 0100'), named('vc_cta3 without "预约"', '看房: 或致电 555 0100')],
    ['a list', '<div class="vc_cta3 button"><h2>हम साथ हैं</h2><ul><li>रोटी</li><li>चाय</li></ul></div>', `${p('<strong>हम साथ हैं</strong>')}\n${list('रोटी', 'चाय')}`, named('vc_cta3', 'हम साथ हैं रोटी चाय')],
    ['the title of a part that opens', '<div class="wp-block-uagb-modal"><h3 class="accordion-header"><button class="accordion-button">¿Qué traigo?</button></h3><div class="accordion-body">Pan.</div></div>', p('<strong>¿Qué traigo?</strong> Pan.'), named('wp-block-uagb-modal', '¿Qué traigo? Pan.')],
  ])('takes out the button alone and names it, not %s', (_, html, out, names) => { expect(lost(html)).toEqual([out, names]); });
  it.each<[string, string, string]>([
    ['words, a list and a picture in a box', '<div class="et_pb_blurb"><h4>Wochenende</h4><p>Im Korb:</p><ul><li>Brot</li><li>Käse</li></ul><p>Am Montag zurück.</p><img src="/see.jpg"><p>Bis dann.</p></div>', `<p><strong>Wochenende</strong><br>Im Korb:</p>\n${list('Brot', 'Käse')}\n${p('Am Montag zurück.')}\n<img src="/see.jpg">\n${p('Bis dann.')}`],
    ['what several people said', '<div class="mpc-testimonials"><img src="/a.jpg"><p>I ride.</p><p>Robin</p><img src="/b.jpg"><p>I walk.</p><p>Kim</p></div>', '<img src="/a.jpg">\n<blockquote><p>I ride.</p>\n<p>Robin</p></blockquote>\n<img src="/b.jpg">\n<blockquote><p>I walk.</p>\n<p>Kim</p></blockquote>'],
    ['the years of a timeline, each with what follows it', '<div class="wp-block-uagb-content-timeline"><div>2009</div><h3>Una puerta</h3><p>No cierra.</p><div>2012</div><h3>Llega Kim</h3><p>Y se queda.</p></div>', list('<strong>2009 Una puerta</strong>: No cierra.', '<strong>2012 Llega Kim</strong>: Y se queda.')],
    ['numbers below a title for all of them', '<div class="wp-block-uagb-stats"><h2>數字</h2><div>68791</div><h4>騎士</h4><div>25</div><h4>自行車</h4></div>', '<p><strong>數字</strong><br>68791 騎士<br>25 自行車</p>'],
    ['numbers behind their titles', '<div class="mpc-progress"><h4>Speed</h4><div>80%</div><p>Downhill.</p><h4>Grip</h4><div>60%</div><p>Uphill.</p></div>', list('<strong>Speed 80%</strong> Downhill.', '<strong>Grip 60%</strong> Uphill.')],
  ])('keeps the order of %s', (_, html, out) => { expect(lost(html)[0]).toBe(out); });
  it.each<[string, string]>([
    ['several titles with pictures between the words', '<h2>Ce qu’il faut</h2>\n<p>De la farine et du sel.</p>\n<img src="/a.jpg">\n<p>Rien d’autre.</p>\n<h2>Comment faire</h2>\n<p>Mélanger le soir.</p>\n<img src="/b.jpg">\n<p>Cuire le matin.</p>'],
    ['pictures with words between them', '<p>朝の湖です。</p>\n<img src="/a.jpg">\n<p>昼の湖です。</p>\n<img src="/b.jpg">\n<p>夜の湖です。</p>'],
    ['a long text', `<h2>Giờ mở cửa</h2>\n<p>${'Chúng tôi mở cửa mỗi ngày từ chín giờ sáng. '.repeat(6).trim()}</p>`],
  ])('leaves a part of the page alone that stands in a box: %s', (_, html) => { expect(lost(`<div class="ult-content-box">${html}</div>`)).toEqual([html, []]); });
  it('takes the short line that announces it along where nothing of it stays and the next part begins, and the report has the words', () => {
    const say = '<p>It looks like this:</p>', button = '<div class="mpc-button-set"><div class="mpc-button"><span>Click here</span></div></div>', map = '<div class="mpc-map-wrap"></div>', now = (html: string) => { const c = read(html); return [bare(c.html()), c.lost.map((x) => `${x.what} | ${x.after}`)]; };
    for (const [html, what] of [[button, 'mpc-button: Click here'], [map, 'mpc-map-wrap']] as const) {
      const gone = [`${what}, below "It looks like this:" | Tools.`];
      expect(now(`<p>Tools.</p>${say}${html}<h2>Air</h2><p>Pump.</p>`)).toEqual(['<p>Tools.</p>\n<h2>Air</h2>\n<p>Pump.</p>', gone]);
      expect(now(`<p>Tools.</p>${say}${html}`)).toEqual(['<p>Tools.</p>', gone]);
      // What follows may be what it announces.
      expect(now(`<p>Tools.</p>${say}${html}<p>Pump.</p>`)).toEqual(['<p>Tools.</p>\n<p>It looks like this:</p>\n<p>Pump.</p>', [`${what} | It looks like this:`]]);
    }
    const steps = [1, 2, 3].map((n) => p(`Step ${n}: Air`, 'Pump.')).join('');
    expect(now(`<h2>Tools</h2>${say}${button}${steps}`)).toEqual([`<h2>Tools</h2>\n${steps.replace(/<p>(Step \d: Air)<\/p>/g, '<h3>$1</h3>').replace(/><(?=[hp])/g, '>\n<')}`, ['mpc-button: Click here, below "It looks like this:" | Tools']]);
    // Something of it stays, a sentence of the text announces it, nothing announces it.
    expect(now(`${say}<div class="mpc-counter"><span>7</span><h3>Riders</h3></div><h2>Air</h2>`)[0]).toBe('<p>It looks like this:</p>\n<p>7 Riders</p>\n<h2>Air</h2>');
    const long = `<p>${'When the pump is ready you see what comes out of it here on this page. '.repeat(2)}So:</p>`;
    expect(now(`${long}${button}<h2>Air</h2>`)[0]).toBe(`${long}\n<h2>Air</h2>`);
    // A sign or a line that only looks nice was no answer to it in the old website either, and it is named.
    for (const [html, what] of [['<div class="mpc-icon"><i class="fa"></i></div>', 'mpc-icon'], ['<div class="mpc-divider-wrap"><div class="mpc-divider"><span></span></div></div>', 'mpc-divider'], ['<div class="vc_separator"><span></span></div>', 'vc_separator']] as const) {
      expect(now(`<p>Tools.</p>${say}${html}<h2>Air</h2><p>Pump.</p>`)).toEqual([`<p>Tools.</p>\n${say}\n<h2>Air</h2>\n<p>Pump.</p>`, [`${what} | It looks like this:`]]);
      expect(now(`<p>Tools.</p>${say}${html}`)).toEqual([`<p>Tools.</p>\n${say}`, [`${what} | It looks like this:`]]);
      expect(now(`<p>Tools.</p>${say}${html}${map}<h2>Air</h2>`)).toEqual(['<p>Tools.</p>\n<h2>Air</h2>', [`${what} | It looks like this:`, 'mpc-map-wrap, below "It looks like this:" | Tools.']]);
    }
    expect(now('<p>Tools.</p><div class="vc_icon_element"><i></i></div><div class="vc_separator"><span></span></div><h2>Air</h2>')).toEqual(['<p>Tools.</p>\n<h2>Air</h2>', []]);
  });
  it('joins the first letter in a box with its word', () => {
    expect(clean('<div class="mpc-dropcap">O</div><div><p>nce upon a ride.</p></div>')).toBe(p('Once upon a ride.'));
  });
});

describe('pictures and links', () => {
  it('writes the picture of an emoji as its sign, in the sentence', () => {
    expect(clean('<p>Ride on <img src="https://s.w.org/images/core/emoji/2.3/svg/1f6b2.svg" alt="🚲"> now</p><p>Done</p><img src="https://social.example/images/emoji.php/v9/16/1f601.png" alt="?">')).toBe(p('Ride on 🚲 now', 'Done 😁').replace('Done 😁', 'Done') + '\n<p>😁</p>');
    expect(clean('<p>Our <img src="/emoji-party.jpg" alt="party"></p>')).toBe('<p>Our</p>\n<img src="/emoji-party.jpg" alt="party">');
  });
  it('keeps the link of a picture in a slider or grid to its large file', () => {
    const item = (n: number) => `<div class="mpc-item"><img src="/${n}-300x200.jpg" alt=""><div class="mpc-item-overlay"><a class="mpc-magnific-popup" href="/${n}.jpg"><i></i></a></div></div>`;
    expect(clean(`<div class="my-grid">${item(1)}${item(2)}</div>`)).toBe('<a href="/1.jpg"><img src="/1-300x200.jpg"></a>\n<a href="/2.jpg"><img src="/2-300x200.jpg"></a>');
    expect(clean('<div><img src="/1.jpg" alt=""><img src="/2.jpg" alt=""><a class="popup" href="/3.jpg"></a></div>')).not.toContain('<a');
  });
  it('keeps pictures together that stood beside each other or in a slider, with their links and captions', () => {
    const pic = (n: number) => `<a href="/${n}.jpg"><img src="/${n}-300x200.jpg" alt=""></a>`, side = (...pics: string[]) => `<div class="kz-gallery tight">\n${pics.join('\n').replaceAll(' alt=""', '')}\n</div>`, all = side(pic(1), pic(2), pic(3)), three = [1, 2, 3].map(pic);
    const said = (html: string) => { const c = read(`<p>Look.</p>${html}<p>Done.</p>`); expect(c.lost).toEqual([]); return bare(c.html()).slice(13, -13); };
    for (const html of [
      `<div class="wpb_gallery"><div class="nivoSlider">${three.join('')}</div></div>`, `<div class="mpc-grid-images"><div class="mpc-grid__content">${three.map((x) => `<div class="mpc-grid__image">${x}</div>`).join('')}</div></div>`,
      `<div class="owl-carousel">${three.map((x) => `<div class="item">${x}</div>`).join('')}<div class="owl-nav slick-arrow">Next</div></div>`, `<ul class="wp-block-gallery columns-3">${three.map((x) => `<li class="blocks-gallery-item"><figure>${x}</figure></li>`).join('')}</ul>`,
      `<table><tr><td>${three[0]}</td><td>${three[1]}</td></tr><tr><td>${three[2]}</td><td></td></tr></table>`,
    ]) expect(said(html)).toBe(all);
    expect(said(`<div id="gallery-1" class="gallery"><dl class="gallery-item"><dt>${pic(1)}</dt><dd class="wp-caption-text gallery-caption">Air</dd></dl><dl class="gallery-item"><dt>${pic(2)}</dt></dl></div>`)).toBe(side(`<figure>${pic(1).replace(' alt=""', '')}<figcaption>Air</figcaption></figure>`, pic(2)));
    expect(said(`<figure class="wp-block-gallery"><figure class="wp-block-image">${pic(1)}</figure><figure class="wp-block-image">${pic(2)}</figure><figcaption class="blocks-gallery-caption">Two rides</figcaption></figure>`)).toBe(`${side(pic(1), pic(2))}\n<p><em>Two rides</em></p>`);
    expect(said('[gallery ids="7,8"]')).toBe('');
    expect(read('[gallery ids="7,8"]').html({ picture: (x) => ({ src: `/${x.id}.jpg` }) })).toBe(side('<img src="/7.jpg">', '<img src="/8.jpg">'));
  });
  it('keeps pictures beside each other that a page builder had in columns, with their captions', () => {
    const pic = (n: number) => `<img src="/${n}.jpg" alt="">`, shown = (...pics: string[]) => `<p>Look.</p>\n<div class="kz-gallery tight">\n${pics.join('\n')}\n</div>\n<p>Done.</p>`, both = shown('<img src="/1.jpg">', '<img src="/2.jpg">');
    const row = (box: string, column: string, ...inside: string[]) => clean(`<p>Look.</p><div class="${box}">${inside.map((x) => `<div class="${column}"><div>${x}</div></div>`).join('')}</div><p>Done.</p>`);
    const names: [string, string][] = [
      ['vc_row wpb_row vc_row-fluid', 'wpb_column vc_column_container vc_col-sm-6'], ['vc_row vc_inner', 'wpb_column vc_column_container vc_col-sm-12 vc_col-lg-4'], ['wp-block-columns', 'wp-block-column is-layout-flow'],
      ['elementor-container', 'elementor-column elementor-col-50'], ['et_pb_row', 'et_pb_column et_pb_column_1_2'], ['fusion-builder-row', 'fusion_builder_column fusion_builder_column_1_2'], ['row', 'col-md-6'], ['row', 'col medium-6 small-12 large-6'],
    ];
    for (const [box, column] of names) expect(row(box, column, pic(1), pic(2)), column).toBe(both);
    // A lazy picture stands there a second time for browsers without scripts, and one column may be empty.
    expect(row('vc_row', 'vc_col-sm-4', `<img data-src="/1.jpg"><noscript>${pic(1)}</noscript>`, pic(2), ' ')).toBe(both);
    const caption = '<figure class="wpb_wrapper vc_figure"><div class="vc_single_image-wrapper"><img src="/1.jpg" alt=""></div><figcaption class="vc_figure-caption">Cut first</figcaption></figure>';
    expect(row('vc_row', 'vc_col-sm-6', caption, pic(2))).toBe(shown('<figure><img src="/1.jpg"><figcaption>Cut first</figcaption></figure>', '<img src="/2.jpg">'));
    // Below each other stay: columns as wide as the row, those with words, and more than one in a column.
    const below = (...pics: number[]) => `<p>Look.</p>\n${pics.map((n) => `<img src="/${n}.jpg">`).join('\n')}\n<p>Done.</p>`;
    for (const whole of ['vc_col-sm-12', 'elementor-column elementor-col-100', 'et_pb_column et_pb_column_4_4', 'fusion_builder_column fusion-builder-column-1 fusion_builder_column_1_1', 'col-md-12', 'col small-12 large-12', 'my-part']) expect(row('row', whole, pic(1), pic(2)), whole).toBe(below(1, 2));
    expect(row('vc_row', 'vc_col-sm-6', pic(1), `${pic(2)}${pic(3)}`)).toBe(below(1, 2, 3));
    expect(row('vc_row', 'vc_col-sm-6', `${pic(1)}<p>Air</p>`, pic(2))).toBe('<p>Look.</p>\n<img src="/1.jpg">\n<p>Air</p>\n<img src="/2.jpg">\n<p>Done.</p>');
  });
  it('leaves pictures one below the other where words stand with them, and one alone', () => {
    const pic = (n: number) => `<img src="/${n}.jpg" alt="">`, two = '<img src="/1.jpg">\n<img src="/2.jpg">';
    expect(clean(`<div class="post-gallery"><p>Air.</p>${pic(1)}${pic(2)}</div>`)).toBe(`<p>Air.</p>\n${two}`);
    expect(clean(`${pic(1)}${pic(2)}`)).toBe(two);
    expect(clean(`<div class="gallery">${pic(1)}</div>`)).toBe('<img src="/1.jpg">');
    const words = read(`<div class="swiper"><div class="swiper-slide">${pic(1)}<h3>Air</h3></div><div class="swiper-slide">${pic(2)}<h3>Oil</h3></div></div>`);
    expect([bare(words.html()), words.lost.map((x) => x.what)]).toEqual(['<img src="/1.jpg">\n<h2>Air</h2>\n<img src="/2.jpg">\n<h2>Oil</h2>', ['its 2 pictures stand one below the other']]);
    // Boxes in boxes that are all called like one: what is in them is looked at once.
    const at = performance.now(), deep = '<div class="gallery"><p>a</p><img src="/a.jpg">'.repeat(400) + Array.from({ length: 4000 }, (_, n) => pic(n)).join('') + '</div>'.repeat(400);
    expect(clean(deep).match(/<img /g)).toHaveLength(4400);
    expect(performance.now() - at).toBeLessThan(6000);
    // In a frame around the text that is called like one, each keeps its own place.
    expect(clean(`<div class="single-gallery"><p>Air.</p><div class="gallery">${pic(1)}${pic(2)}</div><p>Oil.</p></div>`)).toBe(`<p>Air.</p>\n<div class="kz-gallery tight">\n${two}\n</div>\n<p>Oil.</p>`);
  });
  it('gives HTML that a text shows its straight quotation marks back, and leaves those of a sentence', () => {
    expect(clean('<p>Write &lt;div id=”name” class=‘wide’ title="A ”b”"&gt; as “the frame”.</p>')).toBe('<p>Write &lt;div id="name" class=\'wide\' title="A ”b”"&gt; as “the frame”.</p>');
    for (const html of ['<p>If a &lt; b, then id=”name” is “wrong”.</p>', '<p>&lt;b and c=”d</p>', '<p>&lt;the name=”x” y&gt; “so”</p>'.replace('the name', 'the, name')]) expect(clean(html)).toBe(html);
  });
  it('puts a space at the edge of a link outside of it, and leaves those in it', () => {
    expect(clean('<p>Take<a href="/glue/"> the <b>glue </b></a>and<a href="/pump/"> pump</a>.</p>')).toBe('<p>Take <a href="/glue/">the <strong>glue</strong></a> and <a href="/pump/">pump</a>.</p>');
  });
});
