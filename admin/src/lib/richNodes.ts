// What a text has beside what Tiptap brings: pictures with a link or a caption, films, tables, raised and lowered letters. Each goes out as it came in, and as an
// import and the guide for agents write it.
import { Extension, Mark, Node, type Attributes, type ChainedCommands, type Extensions, type NodeViewRenderer } from '@tiptap/core';
import { Image } from '@tiptap/extension-image';
import type { DOMOutputSpec, Node as Content } from '@tiptap/pm/model';
import { NodeSelection, Plugin, TextSelection, type EditorState } from '@tiptap/pm/state';
import { addRowAfter, goToNextCell, tableEditing } from '@tiptap/pm/tables';
import { siteMedia } from '../../../src/core/media';
import { filmHtml, playerHtml, videoOf } from '../../../src/core/player';

export type Change = (c: ChainedCommands) => ChainedCommands;
/** For the editor on the screen: the pictures are those of `site`, also on the host of another one, and `caption` stands where one can be written. */
export interface Screen { site: string; caption: string }

export const fragmentOf = (html: string): DocumentFragment => {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return tpl.content;
};

// ---------- pictures ----------

/** The picture and the link around it in <img>, <a><img></a> and <figure>…<figcaption></figure>. */
function pictureIn(el: Element): { img?: Element; a?: Element } {
  const at = el.localName === 'figure' ? el.firstElementChild : el;
  if (at?.localName === 'img') return { img: at };
  const img = at?.localName === 'a' && at.children.length === 1 && !at.textContent!.trim() ? at.firstElementChild! : undefined;
  return img?.localName === 'img' ? { img, a: at! } : {};
}
const PICTURE: Attributes = Object.fromEntries(([['src', 'img'], ['alt', 'img'], ['title', 'img'], ['width', 'img'], ['height', 'img'], ['href', 'a'], ['rel', 'a']] as const)
  .map(([name, of]) => [name, { default: null, parseHTML: (el: HTMLElement) => pictureIn(el)[of]?.getAttribute(name) ?? null }]));
const picture = ({ href, rel, ...img }: Record<string, unknown>): DOMOutputSpec => (href ? ['a', { href, rel }, ['img', img]] : ['img', img]);

const pictureView = ({ site, caption }: Screen): NodeViewRenderer => ({ node }) => {
  const img = document.createElement('img');
  for (const name of ['src', 'alt', 'title', 'width', 'height']) { const value = node.attrs[name]; if (value != null) img.setAttribute(name, name === 'src' ? siteMedia(value, site) : value); }
  if (node.type.name === 'image') return { dom: img };
  const dom = document.createElement('figure'), contentDOM = document.createElement('figcaption');
  contentDOM.dataset.hint = caption;
  dom.append(img, contentDOM);
  return { dom, contentDOM };
};

/** The picture that is selected, or in whose caption somebody writes. */
export function pictureAt({ selection }: EditorState): { node: Content; at: number } | undefined {
  if (selection instanceof NodeSelection && /^(?:image|figure)$/.test(selection.node.type.name)) return { node: selection.node, at: selection.from };
  const { $from } = selection;
  return $from.parent.type.name === 'figure' ? { node: $from.parent, at: $from.before() } : undefined;
}
/** Gives this picture a caption to type, or takes it away. */
export const toggleCaption: Change = (c) => c.command(({ state, tr, dispatch }) => {
  const here = pictureAt(state), { image, figure } = state.schema.nodes;
  if (here && dispatch) {
    const next = here.node.type === image ? figure! : image!;
    tr.replaceWith(here.at, here.at + here.node.nodeSize, next.create(here.node.attrs));
    tr.setSelection(next === figure ? TextSelection.create(tr.doc, here.at + 1) : NodeSelection.create(tr.doc, here.at));
  }
  return !!here;
});

const pictures = (screen?: Screen): Extensions => [
  Image.extend({
    addAttributes: () => PICTURE,
    // Before the link, which is known by the same tag and would go without the picture.
    parseHTML: () => [{ tag: 'a[href]', priority: 60, getAttrs: (el) => (pictureIn(el).img ? null : false) }, { tag: 'img[src]:not([src^="data:"])' }],
    renderHTML: ({ HTMLAttributes }) => picture(HTMLAttributes),
    ...(screen ? { addNodeView: () => pictureView(screen) } : {}),
  }),
  Node.create({
    name: 'figure', group: 'block', content: 'inline*', isolating: true, draggable: true,
    addAttributes: () => PICTURE,
    parseHTML: () => [{ tag: 'figure', contentElement: 'figcaption', getAttrs: (el) => (el.children.length === 2 && el.lastElementChild!.localName === 'figcaption' && pictureIn(el).img ? null : false) }],
    renderHTML: ({ HTMLAttributes }) => ['figure', picture(HTMLAttributes), ['figcaption', 0]],
    ...(screen ? { addNodeView: () => pictureView(screen) } : {}),
    addKeyboardShortcuts: () => ({
      // On from the caption with a new paragraph, not with the same picture a second time.
      Enter: ({ editor }) => editor.commands.command(({ state, tr, dispatch }) => {
        const { $from } = state.selection;
        if ($from.parent.type.name !== 'figure') return false;
        if (dispatch) tr.insert($from.after(), state.schema.nodes.paragraph!.create()).setSelection(TextSelection.create(tr.doc, $from.after() + 1)).scrollIntoView();
        return true;
      }),
      Backspace: ({ editor }) => { const { parent } = editor.state.selection.$from; return parent.type.name === 'figure' && !parent.content.size && editor.state.selection.empty && toggleCaption(editor.chain()).run(); },
    }),
    // A click on the picture takes the whole of it, to delete it or to drag it away.
    addProseMirrorPlugins: () => [new Plugin({ props: { handleClickOn: (view, _pos, node, at, event) => {
      if (node.type.name !== 'figure' || (event.target as Element).localName !== 'img') return false;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)));
      return true;
    } } })],
  }),
  // Several beside each other, as an import writes them.
  Node.create({
    name: 'gallery', group: 'block', content: '(image | figure)+',
    addAttributes: () => ({ class: { default: null } }),
    parseHTML: () => [{ tag: 'div.kz-gallery' }],
    renderHTML: ({ HTMLAttributes }) => ['div', HTMLAttributes, 0],
  }),
];

// ---------- films ----------

/** A film as somebody typed it into the dialog → its markup; undefined when it is none that a website can play. */
export function filmOf(address: string, title: string): string | undefined {
  const player = videoOf(address.trim());
  if (player) return playerHtml(player, title);
  return /^(?:\/(?!\/)|https?:\/\/)\S+\.(?:mp4|webm)$/i.test(address.trim()) ? filmHtml(address.trim(), title) : undefined;
}
/** The address and the title of a film in a text. */
export function filmIn(html: string): { address: string; title: string } {
  const el = fragmentOf(html).firstElementChild, film = el?.querySelector('iframe') ?? el;
  return { address: ['src', 'mp4', 'webm'].map((k) => film?.getAttribute(k)).find(Boolean) ?? '', title: film?.getAttribute('title') ?? '' };
}
/** It is kept as it is: the frame of a film on another website, alone or in its box, and the platform's own player. */
const film = Node.create({
  name: 'film', group: 'block', atom: true, draggable: true,
  addAttributes: () => ({ html: { default: '', rendered: false, parseHTML: (el: HTMLElement) => el.outerHTML } }),
  parseHTML: () => [{ tag: 'div.kz-media', getAttrs: (el) => (el.children.length === 1 && el.firstElementChild!.localName === 'iframe' && !el.textContent!.trim() ? null : false) }, { tag: 'iframe' }, { tag: 'kz-video' }],
  renderHTML: ({ node }) => fragmentOf(node.attrs.html).firstElementChild!,
  addNodeView: () => ({ node }) => {
    const dom = document.createElement('div'), { address, title } = filmIn(node.attrs.html);
    dom.className = 'film';
    for (const [tag, text] of [['b', title], ['span', address.replace(/^https?:\/\/(?:www\.)?/, '')]] as const) if (text) { const el = document.createElement(tag); el.textContent = text; dom.append(el); }
    return { dom };
  },
});

// ---------- tables ----------

const ROLES: Record<string, string> = { table: 'table', tableRow: 'row', tableCell: 'cell', tableHeader: 'header_cell' };
const span = (name: string) => ({ default: 1, parseHTML: (el: HTMLElement) => Number(el.getAttribute(name)) || 1, renderHTML: (a: Record<string, unknown>) => (a[name] === 1 ? {} : { [name]: a[name] }) });
const cell = (name: string, tag: string) => Node.create({
  name, content: 'block+', isolating: true,
  // `colwidth` belongs to the commands for tables; here a table is as wide as its words.
  addAttributes: () => ({ colspan: span('colspan'), rowspan: span('rowspan'), scope: { default: null }, colwidth: { default: null, rendered: false, parseHTML: () => null } }),
  parseHTML: () => [{ tag }],
  renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
});
type Step = Parameters<ChainedCommands['command']>[0];
const next: Step = ({ state, dispatch }) => goToNextCell(1)(state, dispatch);
const back: Step = ({ state, dispatch }) => goToNextCell(-1)(state, dispatch);
const tables: Extensions = [
  Node.create({
    name: 'table', group: 'block', content: 'tableRow+', isolating: true,
    parseHTML: () => [{ tag: 'table' }],
    renderHTML: () => ['table', ['tbody', 0]],
    extendNodeSchema: (x: { name: string }) => (ROLES[x.name] ? { tableRole: ROLES[x.name] } : {}),
    addProseMirrorPlugins: () => [tableEditing()],
    addKeyboardShortcuts: () => ({
      Tab: ({ editor }) => editor.commands.command(next) || (editor.isActive('table') && editor.chain().command(({ state, dispatch }) => addRowAfter(state, dispatch)).command(next).run()),
      'Shift-Tab': ({ editor }) => editor.commands.command(back),
    }),
  }),
  Node.create({ name: 'tableRow', content: '(tableCell | tableHeader)*', parseHTML: () => [{ tag: 'tr' }], renderHTML: () => ['tr', 0] }),
  cell('tableHeader', 'th'), cell('tableCell', 'td'),
];
/** A new table, with the names of its columns above two rows. */
export const insertTable: Change = (c) => c.command(({ state, tr, dispatch }) => {
  const { table, tableRow, tableHeader, tableCell } = state.schema.nodes;
  if (dispatch) {
    const at = tr.selection.from, row = (of: typeof table) => tableRow!.create(null, [0, 1, 2].map(() => of!.createAndFill()!));
    tr.replaceSelectionWith(table!.create(null, [row(tableHeader), row(tableCell), row(tableCell)])).setSelection(TextSelection.near(tr.doc.resolve(at + 1))).scrollIntoView();
  }
  return true;
});

/** Letters above and below the line, like in m² and H₂O. */
const letters = (['sup', 'sub'] as const).map((tag) => Mark.create({ name: tag, parseHTML: () => [{ tag }], renderHTML: () => [tag, 0] }));

/** The name that links to a heading have. Of two with the same one, as after a split or a paste, the first keeps it. */
const places = Extension.create({
  name: 'places',
  addGlobalAttributes: () => [{ types: ['heading'], attributes: { id: { default: null } } }],
  addProseMirrorPlugins: () => [new Plugin({ appendTransaction: (all, _before, { doc, tr }) => {
    const taken = new Set<string>();
    if (all.some((x) => x.docChanged)) doc.descendants(({ attrs: { id } }, at) => { if (id && taken.has(id)) tr.setNodeAttribute(at, 'id', null); else if (id) taken.add(id); });
    return tr.docChanged ? tr : null;
  } })],
});

export const richParts = (screen?: Screen): Extensions => [...pictures(screen), film, ...tables, ...letters, places];

/** What only a finished text has: the rows with the names of the columns in a head, and no caption where none was written. */
export function finish(root: DocumentFragment): void {
  for (const body of root.querySelectorAll('table > tbody')) {
    const rows = [...body.children], n = rows.findIndex((r) => [...r.children].some((c) => c.localName !== 'th'));
    if (n < 1) continue;
    const head = document.createElement('thead');
    head.append(...rows.slice(0, n));
    body.before(head);
  }
  for (const x of root.querySelectorAll('figure > figcaption')) if (!x.childNodes.length) x.parentElement!.replaceWith(x.previousElementSibling!);
}
