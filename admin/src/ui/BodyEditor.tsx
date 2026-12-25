// Editor for a rich text field (lazy chunk): Tiptap with a toolbar, and the HTML view. A text that Tiptap cannot give back as it
// was opens in the HTML view, with the reason.
import { lazy, Suspense, useEffect, useReducer, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Editor } from '@tiptap/core';
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow, deleteTable, toggleHeaderRow } from '@tiptap/pm/tables';
import { returnCursor, useTyped } from '../lib/editing';
import { cleanHref } from '../lib/sectionText';
import { filmIn, filmOf, insertTable, pictureAt, toggleCaption, type Change } from '../lib/richNodes';
import { cleanPaste, editorHtml, extensions, survives } from '../lib/richText';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import { FormModal } from './FormModal';
import { Btn, Field, Icon, Loading } from './kit';
import { LinkInput, useSitePaths } from './LinkInput';
import { MediaPicker } from './Pictures';
import './BodyEditor.css';

const CodeEditor = lazy(() => import('./CodeEditor'));

export default function BodyEditor({ value, onChange, label, locale, readOnly }: { value: string; onChange: (html: string) => void; label: string; locale: string; readOnly?: boolean }) {
  const t = useT();
  const [check, setCheck] = useState(() => survives(value));
  const [html, setHtml] = useState(!check.ok);
  const toText = () => {
    const r = survives(value);
    setCheck(r);
    setHtml(!r.ok);
  };
  return (
    <div className="stack rich-box">
      <div className="seg" role="group" aria-label={label}>
        <button type="button" className={html ? '' : 'on'} aria-pressed={!html} onClick={toText}>{t('body.visual')}</button>
        <button type="button" className={html ? 'on' : ''} aria-pressed={html} onClick={() => setHtml(true)}>{t('sections.html')}</button>
      </div>
      {html && !check.ok && (
        <div className="note warn" role="status">
          <Icon name="info" /><span>{check.lost.length ? t('body.htmlOnly', { what: check.lost.slice(0, 6) }) : t('body.htmlOnlyOrder')}</span>
        </div>
      )}
      {html
        ? <Suspense fallback={<Loading />}><div className="rich-code"><CodeEditor value={value} onChange={onChange} label={`${label} (HTML)`} readOnly={readOnly} /></div></Suspense>
        : <RichText value={value} onChange={onChange} label={label} locale={locale} readOnly={readOnly} />}
    </div>
  );
}

function RichText({ value, onChange, label, locale, readOnly }: { value: string; onChange: (html: string) => void; label: string; locale: string; readOnly?: boolean }) {
  const t = useT();
  const { slug } = useSite();
  const host = useRef<HTMLDivElement>(null);
  const [ed, setEd] = useState<Editor | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [dialog, setDialog] = useState<'link' | 'picture' | 'alt' | 'film' | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const start = useRef(value);
  useEffect(() => {
    let untouched = '';
    const editor = new Editor({
      element: host.current!,
      // The admin CSP allows no style tags; the rules are in styles.css.
      injectCSS: false,
      extensions: extensions({ site: slug, caption: t('body.captionHint') }),
      content: start.current,
      editable: !readOnly,
      editorProps: { transformPastedHTML: cleanPaste, attributes: { 'aria-label': label, 'aria-multiline': 'true', lang: locale } },
      // An untouched text goes back exactly as it came.
      onUpdate: ({ editor: e }) => { const now = editorHtml(e); change.current(now === untouched ? start.current : now); },
      onTransaction: redraw,
    });
    untouched = editorHtml(editor);
    setEd(editor);
    const stop = returnCursor(host.current!, editor.view.dom, () => editor.view.focus());
    return () => { stop(); editor.destroy(); setEd(null); };
  }, [label, locale, readOnly, slug, t]);
  /**
   * Every change by a button or a dialog goes through here. The dialog is closed and the text has the focus before the next key
   * arrives; `focus()` of Tiptap waits for the next frame, and on a busy computer what somebody types until then is lost.
   */
  const edit = (change: Change) => {
    if (!ed) return;
    const away = !ed.view.hasFocus();
    flushSync(() => setDialog(null));
    ed.view.focus();
    change(away ? ed.chain().scrollIntoView() : ed.chain()).run();
  };
  const run = (change: Change) => () => edit(change);
  const tool = (name: string, on: boolean, act: () => void, face: React.ReactNode) => (
    // The press must not take the focus, or the selection in the text is gone.
    <button key={name} type="button" className={'mid tool' + (on ? ' on' : '')} aria-pressed={on} aria-label={t('body.' + name)} title={t('body.' + name)} onMouseDown={(e) => e.preventDefault()} onClick={act}>{face}</button>
  );
  const is = (name: string, attrs?: Record<string, unknown>) => !!ed && ed.isActive(name, attrs);
  /** What can be done with the picture, the film or the table where the cursor is. */
  const more = (name: string, act: () => void, on?: boolean) => <Btn key={name} small aria-pressed={on} className={on ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={act}>{t(name)}</Btn>;
  const inTable = (step: typeof addRowAfter) => run((c) => c.command(({ state, dispatch }) => step(state, dispatch)));
  const picture = ed && pictureAt(ed.state);
  return (
    <>
      <div className="rich">
        {!readOnly && (
          <div className="row wrap tools" role="toolbar" aria-label={t('body.toolbar')}>
            {tool('h2', is('heading', { level: 2 }), run((c) => c.toggleHeading({ level: 2 })), <b>{t('body.h2')}</b>)}
            {tool('h3', is('heading', { level: 3 }), run((c) => c.toggleHeading({ level: 3 })), t('body.h3'))}
            {tool('bold', is('bold'), run((c) => c.toggleBold()), <b>B</b>)}
            {tool('italic', is('italic'), run((c) => c.toggleItalic()), <i>I</i>)}
            {tool('bullets', is('bulletList'), run((c) => c.toggleBulletList()), <Icon name="bullets" size={17} />)}
            {tool('numbers', is('orderedList'), run((c) => c.toggleOrderedList()), <Icon name="numbers" size={17} />)}
            {tool('quote', is('blockquote'), run((c) => c.toggleBlockquote()), <Icon name="quote" size={17} />)}
            {tool('link', is('link') || !!picture?.node.attrs.href, () => setDialog('link'), <Icon name="link" size={17} />)}
            {tool('picture', false, () => setDialog('picture'), <Icon name="image" size={17} />)}
            {tool('film', is('film'), () => setDialog('film'), <Icon name="film" size={17} />)}
            {tool('table', is('table'), is('table') ? () => ed?.view.focus() : run(insertTable), <Icon name="table" size={17} />)}
            <div className="row undo">
              {tool('undo', false, run((c) => c.undo()), <Icon name="undo" size={17} />)}
              {tool('redo', false, run((c) => c.redo()), <Icon name="redo" size={17} />)}
            </div>
            {picture && <div className="row wrap here">
              {more('pic.alt', () => setDialog('alt'))}
              {more('body.caption', run(toggleCaption), picture.node.type.name === 'figure')}
            </div>}
            {is('table') && <div className="row wrap here">
              {more('body.rowAdd', inTable(addRowAfter))}
              {more('body.columnAdd', inTable(addColumnAfter))}
              {more('body.headRow', inTable(toggleHeaderRow))}
              {more('body.rowDelete', inTable(deleteRow))}
              {more('body.columnDelete', inTable(deleteColumn))}
              {more('body.tableDelete', inTable(deleteTable))}
            </div>}
          </div>
        )}
        <div ref={host} />
      </div>
      {ed && dialog === 'link' && <LinkDialog ed={ed} edit={edit} onClose={() => setDialog(null)} />}
      {ed && dialog === 'picture' && <MediaPicker askAlt locale={locale} onClose={() => setDialog(null)} onPick={(p) => edit((c) => c.setImage({ src: p.src, ...(p.alt ? { alt: p.alt } : {}) }))} />}
      {ed && dialog === 'alt' && <AltDialog ed={ed} edit={edit} onClose={() => setDialog(null)} />}
      {ed && dialog === 'film' && <FilmDialog ed={ed} edit={edit} onClose={() => setDialog(null)} />}
    </>
  );
}

function LinkDialog({ ed, edit, onClose }: { ed: Editor; edit: (change: Change) => void; onClose: () => void }) {
  const t = useT();
  const paths = useSitePaths();
  // In a caption the link is that of the words; of a picture, when the whole of it is selected.
  const words = !(ed.state.selection as { node?: unknown }).node, pic = words ? undefined : pictureAt(ed.state)?.node;
  const was = String((pic ? pic.attrs.href : ed.isActive('link') && ed.getAttributes('link').href) || ''), on = pic ? !!was : ed.isActive('link');
  // Without a selection there is no text to put the link on: ask for it.
  const needsText = !on && !pic && ed.state.selection.empty;
  const { form: { href, text }, set, dirty } = useTyped({ href: was, text: '' });
  const lead = (to: string | null): Change => (c) => (pic ? c.updateAttributes(pic.type.name, { href: to }) : to ? c.extendMarkRange('link').setLink({ href: to }) : c.extendMarkRange('link').unsetLink());
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const to = cleanHref(href);
    edit(needsText ? (c) => c.insertContent({ type: 'text', text: text.trim() || to, marks: [{ type: 'link', attrs: { href: to } }] }) : lead(to));
  };
  return createPortal(
    <FormModal dirty={dirty} title={t('body.link')} onClose={onClose} footer={<>
      {on && <Btn onClick={() => edit(lead(null))}>{t('body.unlink')}</Btn>}
      <Btn kind="pri" type="submit" form="link-form">{t('common.ok')}</Btn>
    </>}>
      <form id="link-form" className="form" onSubmit={save}>
        {needsText && <Field label={t('body.linkText')}><input className="inp" autoFocus value={text} onChange={(e) => set({ text: e.target.value })} /></Field>}
        <Field label={t('text.href')} hint={t('text.hrefHint')}><LinkInput required autoFocus={!needsText} paths={paths} value={href} onChange={(x) => set({ href: x })} /></Field>
      </form>
    </FormModal>, document.body);
}

function AltDialog({ ed, edit, onClose }: { ed: Editor; edit: (change: Change) => void; onClose: () => void }) {
  const t = useT();
  const { node } = pictureAt(ed.state)!;
  const { form: { alt }, set, dirty } = useTyped({ alt: String(node.attrs.alt ?? '') });
  return createPortal(
    <FormModal dirty={dirty} title={t('pic.alt')} onClose={onClose} footer={<Btn kind="pri" type="submit" form="alt-form">{t('common.ok')}</Btn>}>
      <form id="alt-form" onSubmit={(e) => { e.preventDefault(); edit((c) => c.updateAttributes(node.type.name, { alt: alt.trim() || null })); }}>
        <Field label={t('pic.alt')} hint={t('pic.altHint')}><input className="inp" autoFocus maxLength={300} value={alt} onChange={(e) => set({ alt: e.target.value })} /></Field>
      </form>
    </FormModal>, document.body);
}

/** A film of YouTube or Vimeo by its link, or a file of this website. The one that is selected can be changed. */
function FilmDialog({ ed, edit, onClose }: { ed: Editor; edit: (change: Change) => void; onClose: () => void }) {
  const t = useT();
  const { form: { address, title }, set, dirty } = useTyped(filmIn(ed.isActive('film') ? String(ed.getAttributes('film').html) : ''));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const html = filmOf(address, title.trim());
    if (html) edit((c) => c.insertContent({ type: 'film', attrs: { html } })); else setErrs({ address: t('body.filmWrong') });
  };
  return createPortal(
    <FormModal dirty={dirty} title={t('body.film')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form="film-form">{t('common.ok')}</Btn>}>
      <form id="film-form" className="form" onSubmit={save}>
        <Field label={t('body.filmLink')} hint={t('body.filmHint')} error={errs.address}><input className="inp" required autoFocus value={address} onChange={(e) => { setErrs({}); set({ address: e.target.value }); }} /></Field>
        <Field label={t('body.filmTitle')}><input className="inp" required maxLength={200} value={title} onChange={(e) => set({ title: e.target.value })} /></Field>
      </form>
    </FormModal>, document.body);
}
