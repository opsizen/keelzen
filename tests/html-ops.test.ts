import { describe, expect, it } from 'vitest';
import { applyOp, applyOps, outline, type Op } from '../src/core/html/ops.js';

// Unusual markup: unquoted attributes, single quotes, extra spaces, comments, entities, unclosed tags, self-closing tags, UPPER case.
const WEIRD = `<section data-kz-section="s1"   class=kz-section id='a b'>
  <!-- a comment   kept as is -->
  <DIV class="kz-container"  data-x = "1" >
    <h2 class='fs-2xl'>Prices &amp; café   &nbsp;<b>best</b></h2>
    <p>Line one<br>line two &lt;3 &copy; 2026
    <ul>
      <li>One
      <li class=on>Two</li>
    </ul>
    <a href=/contact/>Contact</a>
    <img src="/media/a.jpg" alt='A "nice" photo' width=10 height=10 />
    <table><tr><td>cell</td></tr></table>
  </DIV>
</section>
`;

/** Diff by common prefix/suffix: the middle part that differs. */
function midDiff(a: string, b: string) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return { before: a.slice(i, a.length - j), after: b.slice(i, b.length - j) };
}

describe('path operations keep untouched markup byte for byte', () => {
  it('outline counts paths correctly', () => {
    const o = outline(WEIRD);
    expect(o.find((n) => n.path === '0.0')?.tag).toBe('h2');
    expect(o.find((n) => n.path === '0.2.1')?.class).toBe('on');
    expect(o.find((n) => n.path === '0.3')?.attrs?.href).toBe('/contact/');
  });

  it('setText changes only the text of that node (escaped)', () => {
    const out = applyOp(WEIRD, { op: 'setText', path: '0.2.1', text: 'Two <new> & more' });
    expect(out).toBe(WEIRD.replace('<li class=on>Two</li>', '<li class=on>Two &lt;new&gt; &amp; more</li>'));
  });

  it('setText with node replaces one piece of text and keeps the tags and spaces around it', () => {
    const set = (path: string, node: number, text: string, html = WEIRD) => applyOp(html, { op: 'setText', path, node, text });
    expect(set('0.0', 0, 'Rates & tea')).toBe(WEIRD.replace('Prices &amp; café   &nbsp;<b>', 'Rates &amp; tea<b>'));
    expect(set('0.1', 1, 'line 2')).toBe(WEIRD.replace('line two &lt;3 &copy; 2026\n', 'line 2\n'));
    expect(set('0.0.0', 0, 'top')).toBe(WEIRD.replace('<b>best</b>', '<b>top</b>'));
    const crlf = WEIRD.replace(/\n/g, '\r\n');
    expect(set('0.2.0', 0, 'Uno', crlf)).toBe(crlf.replace('<li>One\r\n', '<li>Uno\r\n'));
    expect(() => set('0.0', 1, 'x')).toThrowError(/no number 1/);
  });

  it('setText on an <li> without a closing tag', () => {
    const out = applyOp(WEIRD, { op: 'setText', path: '0.2.0', text: 'One new' });
    expect(out).toBe(WEIRD.replace('<li>One\n      <li class=on>', '<li>One new<li class=on>'));
  });

  it('setAttr replaces an unquoted attribute; the rest is unchanged', () => {
    const out = applyOp(WEIRD, { op: 'setAttr', path: '0.3', name: 'href', value: '/quote/?a=1&b="2"' });
    expect(out).toBe(WEIRD.replace('href=/contact/', 'href="/quote/?a=1&amp;b=&quot;2&quot;"'));
  });

  it('setAttr adds attributes after unquoted values and on self-closing tags', () => {
    const a = applyOp(WEIRD, { op: 'setAttr', path: '0.3', name: 'rel', value: 'nofollow' });
    expect(a).toContain('<a href=/contact/ rel="nofollow">Contact</a>');
    expect(midDiff(WEIRD, a).before).toBe('');
    const b = applyOp(WEIRD, { op: 'setAttr', path: '0.4', name: 'loading', value: 'lazy' });
    expect(b).toContain('width=10 height=10 loading="lazy"/>');
    const c = applyOp(WEIRD, { op: 'setAttr', path: '0.2.1', name: 'id', value: 'x' });
    expect(c).toContain('<li class=on id="x">Two</li>');
  });

  it('removeAttr and setClass', () => {
    const a = applyOp(WEIRD, { op: 'removeAttr', path: '0', name: 'data-x' });
    expect(a).toContain('<DIV class="kz-container" >');
    const b = applyOp(WEIRD, { op: 'setClass', path: '0.0', add: ['c-accent'], remove: ['nope'] });
    expect(b).toBe(WEIRD.replace(`class='fs-2xl'`, 'class="fs-2xl c-accent"'));
  });

  it('insertHTML in four positions keeps indentation', () => {
    const before = applyOp(WEIRD, { op: 'insertHTML', path: '0.0', position: 'before', html: '<p class="kz-eyebrow">New</p>' });
    expect(before).toContain(`    <p class="kz-eyebrow">New</p>\n    <h2 class='fs-2xl'>`);
    const after = applyOp(WEIRD, { op: 'insertHTML', path: '0.3', position: 'after', html: '<hr>' });
    expect(after).toContain('<a href=/contact/>Contact</a>\n    <hr>\n    <img');
    const prepend = applyOp(WEIRD, { op: 'insertHTML', path: '0.2', position: 'prepend', html: '<li>Zero</li>' });
    expect(prepend).toContain('<ul><li>Zero</li>\n      <li>One');
    const append = applyOp(WEIRD, { op: 'insertHTML', path: '0.2', position: 'append', html: '<li>Three</li>' });
    expect(append).toContain('<li class=on>Two</li>\n    <li>Three</li></ul>');
    for (const out of [before, after, prepend, append]) expect(midDiff(WEIRD, out).before).toBe('');
  });

  it('remove deletes the whole line of the element and nothing else', () => {
    const out = applyOp(WEIRD, { op: 'remove', path: '0.3' });
    expect(out).toBe(WEIRD.replace('    <a href=/contact/>Contact</a>\n', ''));
  });

  it('duplicate and move', () => {
    const dup = applyOp(WEIRD, { op: 'duplicate', path: '0.3' });
    expect(dup).toBe(WEIRD.replace('    <a href=/contact/>Contact</a>\n', '    <a href=/contact/>Contact</a>\n    <a href=/contact/>Contact</a>\n'));
    const mv = applyOp(WEIRD, { op: 'move', path: '0.3', to: '0.0', position: 'before' });
    expect(mv).toBe(WEIRD.replace('    <a href=/contact/>Contact</a>\n', '').replace(`    <h2 class='fs-2xl'>`, `    <a href=/contact/>Contact</a>\n    <h2 class='fs-2xl'>`));
    const mv2 = applyOp(WEIRD, { op: 'move', path: '0.0', to: '0.3', position: 'after' });
    expect(mv2).toContain(`<a href=/contact/>Contact</a>\n    <h2 class='fs-2xl'>Prices &amp; café   &nbsp;<b>best</b></h2>\n    <img`);
    expect(mv2.match(/<h2/g)?.length).toBe(1);
  });

  it('replaceHTML replaces exactly one node', () => {
    const out = applyOp(WEIRD, { op: 'replaceHTML', path: '0.0', html: '<h2>New</h2>' });
    expect(midDiff(WEIRD, out).before).toContain(`class='fs-2xl'`);
    expect(out).toContain('<!-- a comment   kept as is -->');
    expect(out).toContain('line two &lt;3 &copy; 2026');
  });

  it('CRLF: offsets still match the source', () => {
    const crlf = WEIRD.replace(/\n/g, '\r\n');
    const out = applyOp(crlf, { op: 'setText', path: '0.2.1', text: 'X' });
    expect(out).toBe(crlf.replace('<li class=on>Two</li>', '<li class=on>X</li>'));
    const ins = applyOp(crlf, { op: 'insertHTML', path: '0.3', position: 'after', html: '<hr>' });
    expect(ins).toContain('Contact</a>\r\n    <hr>\r\n');
  });

  it('implicit elements (tbody) are refused with a fix; their children stay editable', () => {
    expect(() => applyOp(WEIRD, { op: 'setAttr', path: '0.5.0', name: 'class', value: 'x' })).toThrowError(/added by the HTML parser/);
    const out = applyOp(WEIRD, { op: 'setText', path: '0.5.0.0.0', text: 'new cell' });
    expect(out).toBe(WEIRD.replace('<td>cell</td>', '<td>new cell</td>'));
  });

  it('refuses: void text, style=, on*, section id change, bad paths, outside the root', () => {
    const bad: Op[] = [
      { op: 'setText', path: '0.4', text: 'x' },
      { op: 'setAttr', path: '0.0', name: 'style', value: 'color:red' },
      { op: 'setAttr', path: '0.0', name: 'onclick', value: 'x()' },
      { op: 'setAttr', path: '', name: 'data-kz-section', value: 'other' },
      { op: 'remove', path: '0.9' },
      { op: 'remove', path: '' },
      { op: 'insertHTML', path: '', position: 'after', html: '<p>x</p>' },
      { op: 'move', path: '0', to: '0.2', position: 'append' },
    ];
    for (const op of bad) {
      let err: any;
      try {
        applyOp(WEIRD, op);
      } catch (e) {
        err = e;
      }
      expect(err?.code, JSON.stringify(op)).toBeTruthy();
      expect(err.fix.length).toBeGreaterThan(10);
    }
  });

  it('applyOps: in order, checks the root, one failure rejects all', () => {
    const out = applyOps(WEIRD, [{ op: 'setText', path: '0.0', text: 'A' }, { op: 'remove', path: '0.1' }, { op: 'setClass', path: '0.1', add: ['kz-list-check'] }], 's1');
    expect(out).toContain(`<h2 class='fs-2xl'>A</h2>`);
    expect(out).toContain('<ul class="kz-list-check">');
    expect(() => applyOps(WEIRD, [{ op: 'setText', path: '0.0', text: 'A' }, { op: 'remove', path: '7' }], 's1')).toThrowError(/Operation #1/);
    expect(() => applyOps(WEIRD, [{ op: 'replaceHTML', path: '', html: '<div>broken root</div>' }], 's1')).toThrowError(/root/);
  });
});
