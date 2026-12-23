// Editor for a rich text field (lazy chunk): Tiptap with a toolbar, and the HTML view. A text that Tiptap cannot give back as it
// was opens in the HTML view, with the reason.
import { lazy, Suspense, useEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Editor } from '@tiptap/core';
import { useTyped } from '../lib/editing';
import { cleanHref } from '../lib/sectionText';
import { cleanPaste, editorExtensions, editorHtml, survives } from '../lib/richText';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import { FormModal } from './FormModal';
import { Btn, Field, Icon, Loading } from './kit';
import { LinkInput, useSitePaths } from './LinkInput';
import { MediaPicker } from './Pictures';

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
    <div className="rich-box">
      <div className="seg" role="group" aria-label={label}>
        <button type="button" className={html ? '' : 'on'} aria-pressed={!html} onClick={toText}>{t('body.visual')}</button>
        <button type="button" className={html ? 'on' : ''} aria-pressed={html} onClick={() => setHtml(true)}>{t('sections.html')}</button>
      </div>
      {html && !check.ok && (
        <div className="alert warn" role="status">
          <Icon name="info" /><span>{check.lost.length ? t('body.htmlOnly', { what: check.lost.slice(0, 6).join(', ') }) : t('body.htmlOnlyOrder')}</span>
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
  const [dialog, setDialog] = useState<'link' | 'picture' | 'alt' | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const start = useRef(value);
  useEffect(() => {
    let untouched = '';
    const editor = new Editor({
      element: host.current!,
      // The admin CSP allows no style tags; the rules are in styles.css.
      injectCSS: false,
      extensions: editorExtensions(slug),
      content: start.current,
      editable: !readOnly,
      editorProps: { transformPastedHTML: cleanPaste, attributes: { 'aria-label': label, 'aria-multiline': 'true', lang: locale } },
      // An untouched text goes back exactly as it came.
      onUpdate: ({ editor: e }) => { const now = editorHtml(e); change.current(now === untouched ? start.current : now); },
      onTransaction: redraw,
    });
    untouched = editorHtml(editor);
    setEd(editor);
    return () => { editor.destroy(); setEd(null); };
  }, [label, locale, readOnly, slug]);
  const run = (fn: (c: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => () => { if (ed) fn(ed.chain().focus()).run(); };
  const tool = (name: string, on: boolean, act: () => void, face: React.ReactNode) => (
    // The press must not take the focus, or the selection in the text is gone.
    <button key={name} type="button" className={'tool' + (on ? ' on' : '')} aria-pressed={on} aria-label={t('body.' + name)} title={t('body.' + name)} onMouseDown={(e) => e.preventDefault()} onClick={act}>{face}</button>
  );
  const is = (name: string, attrs?: Record<string, unknown>) => !!ed && ed.isActive(name, attrs);
  return (
    <>
      <div className="rich">
        {!readOnly && (
          <div className="tools" role="toolbar" aria-label={t('body.toolbar')}>
            {tool('h2', is('heading', { level: 2 }), run((c) => c.toggleHeading({ level: 2 })), <b>H2</b>)}
            {tool('h3', is('heading', { level: 3 }), run((c) => c.toggleHeading({ level: 3 })), <b>H3</b>)}
            {tool('bold', is('bold'), run((c) => c.toggleBold()), <b>B</b>)}
            {tool('italic', is('italic'), run((c) => c.toggleItalic()), <i>I</i>)}
            {tool('bullets', is('bulletList'), run((c) => c.toggleBulletList()), <Icon name="bullets" size={17} />)}
            {tool('numbers', is('orderedList'), run((c) => c.toggleOrderedList()), <Icon name="numbers" size={17} />)}
            {tool('quote', is('blockquote'), run((c) => c.toggleBlockquote()), <Icon name="quote" size={17} />)}
            {tool('link', is('link'), () => setDialog('link'), <Icon name="link" size={17} />)}
            {tool('picture', false, () => setDialog('picture'), <Icon name="image" size={17} />)}
            {is('image') && <Btn small onMouseDown={(e) => e.preventDefault()} onClick={() => setDialog('alt')}>{t('pic.alt')}</Btn>}
            <span className="grow" />
            {tool('undo', false, run((c) => c.undo()), <Icon name="undo" size={17} />)}
            {tool('redo', false, run((c) => c.redo()), <Icon name="redo" size={17} />)}
          </div>
        )}
        <div ref={host} />
      </div>
      {ed && dialog === 'link' && <LinkDialog ed={ed} onClose={() => setDialog(null)} />}
      {ed && dialog === 'picture' && <MediaPicker askAlt locale={locale} onClose={() => setDialog(null)} onPick={(p) => { setDialog(null); ed.chain().focus().setImage({ src: p.src, ...(p.alt ? { alt: p.alt } : {}) }).run(); }} />}
      {ed && dialog === 'alt' && <AltDialog ed={ed} onClose={() => setDialog(null)} />}
    </>
  );
}

function LinkDialog({ ed, onClose }: { ed: Editor; onClose: () => void }) {
  const t = useT();
  const paths = useSitePaths();
  const on = ed.isActive('link');
  // Without a selection there is no text to put the link on: ask for it.
  const needsText = !on && ed.state.selection.empty;
  const { form: { href, text }, set, dirty } = useTyped({ href: String((on && ed.getAttributes('link').href) || ''), text: '' });
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const to = cleanHref(href);
    if (needsText) ed.chain().focus().insertContent({ type: 'text', text: text.trim() || to, marks: [{ type: 'link', attrs: { href: to } }] }).run();
    else ed.chain().focus().extendMarkRange('link').setLink({ href: to }).run();
    onClose();
  };
  return createPortal(
    <FormModal dirty={dirty} title={t('body.link')} onClose={onClose} footer={<>
      {on && <Btn onClick={() => { ed.chain().focus().extendMarkRange('link').unsetLink().run(); onClose(); }}>{t('body.unlink')}</Btn>}
      <Btn kind="pri" type="submit" form="link-form">{t('common.ok')}</Btn>
    </>}>
      <form id="link-form" className="form" onSubmit={save}>
        {needsText && <Field label={t('body.linkText')}><input className="inp" autoFocus value={text} onChange={(e) => set({ text: e.target.value })} /></Field>}
        <Field label={t('text.href')} hint={t('text.hrefHint')}><LinkInput required autoFocus={!needsText} paths={paths} value={href} onChange={(x) => set({ href: x })} /></Field>
      </form>
    </FormModal>, document.body);
}

function AltDialog({ ed, onClose }: { ed: Editor; onClose: () => void }) {
  const t = useT();
  const { form: { alt }, set, dirty } = useTyped({ alt: String(ed.getAttributes('image').alt ?? '') });
  return createPortal(
    <FormModal dirty={dirty} title={t('pic.alt')} onClose={onClose} footer={<Btn kind="pri" type="submit" form="alt-form">{t('common.ok')}</Btn>}>
      <form id="alt-form" onSubmit={(e) => { e.preventDefault(); ed.chain().focus().updateAttributes('image', { alt: alt.trim() || null }).run(); onClose(); }}>
        <Field label={t('pic.alt')} hint={t('pic.altHint')}><input className="inp" autoFocus maxLength={300} value={alt} onChange={(e) => set({ alt: e.target.value })} /></Field>
      </form>
    </FormModal>, document.body);
}
