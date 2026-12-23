// HTML in CodeMirror 6 (lazy chunk).
import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { html } from '@codemirror/lang-html';
import { bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language';

const THEME = EditorView.theme({
  '&': { fontSize: '13px', minHeight: '420px', backgroundColor: 'var(--surface)', color: 'var(--ink)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'ui-monospace, "Cascadia Code", "SF Mono", Consolas, monospace', lineHeight: '1.55', minHeight: '420px' },
  '.cm-gutters': { backgroundColor: 'var(--surface-2)', color: 'var(--muted)', borderRight: '1px solid var(--line)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--ink) 5%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--ink) 9%, transparent)' },
  '.cm-cursor': { borderLeftColor: 'var(--ink)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--info) 24%, transparent)' },
});

export default function CodeEditor({ value, onChange, label, readOnly }: { value: string; onChange: (v: string) => void; label: string; readOnly?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  // CodeMirror counts every line break as "\n". An untouched text goes back exactly as it came.
  const came = useRef({ value, doc: '' });
  useEffect(() => {
    const state = EditorState.create({
      doc: came.current.value,
      extensions: [
        lineNumbers(), highlightActiveLine(), drawSelection(), history(), indentOnInput(), bracketMatching(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }), html(), EditorView.lineWrapping,
        EditorState.readOnly.of(!!readOnly),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          const doc = u.state.doc.toString();
          change.current(doc === came.current.doc ? came.current.value : doc);
        }),
        EditorView.contentAttributes.of({ 'aria-label': label }),
        // The cursor comes back together with the focus. CodeMirror waits a moment for it, and a key pressed until then is lost.
        EditorView.domEventHandlers({ focus: (_, v) => { v.focus(); return false; } }),
        THEME,
      ],
    });
    came.current.doc = state.doc.toString();
    // CodeMirror injects its styles at runtime. In a shadow root they go into a constructed stylesheet, which the strict
    // admin CSP (style-src 'self', no inline styles) allows; on the document they would be a blocked <style> tag.
    const shadow = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: 'open' });
    shadow.replaceChildren();
    const mount = document.createElement('div');
    shadow.appendChild(mount);
    const v = new EditorView({ state, parent: mount, root: shadow });
    view.current = v;
    return () => { v.destroy(); view.current = null; };
  }, [label, readOnly]);
  // A value that did not come from typing (revert, a newer version) replaces the text.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc.toString();
    if (value === doc || (value === came.current.value && doc === came.current.doc)) return;
    came.current = { value, doc: v.state.toText(value).toString() };
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);
  return <div className="cm-host" ref={host} />;
}
