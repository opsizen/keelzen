// Shared UI: icons, buttons, cards, toasts, confirm and modal dialogs, empty/loading states, data loading hook.
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ApiError, errText, isSignedOut } from '../lib/api';
import { focused, inPlace } from '../lib/focus';
import { formOf, told, wordsFor } from '../lib/refused';
import { useT } from '../i18n';

const P: Record<string, string> = {
  home: 'M3 11l9-7 9 7M5 9.5V20h14V9.5',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  page: 'M6 3h9l4 4v14H6zM14 3v5h5',
  palette: 'M12 3a9 9 0 000 18c1 0 1.5-.8 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 004-4c0-4.7-4-8.5-9-8.5zM7.5 11h.01M10 7h.01M15 7.5h.01',
  image: 'M3 5h18v14H3zM9 11a2 2 0 100-4 2 2 0 000 4M21 16l-5-5-10 8',
  menu: 'M4 6h16M4 12h16M4 18h16',
  link: 'M10 14a4 4 0 006 .5l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6-.5l-3 3a4 4 0 006 6l1-1',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14M20 20l-3.5-3.5',
  box: 'M20 7l-8-4-8 4 8 4zM4 7v10l8 4 8-4V7M12 11v10',
  inbox: 'M3 13h5l1 3h6l1-3h5M5 5h14l2 8v6H3v-6z',
  rocket: 'M5 15c-1 2-1 4-1 4s2 0 4-1M9 15l-3-3c1-5 5-9 12-9 0 7-4 11-9 12zM15 9h.01',
  bot: 'M12 3v3M5 8h14v11H5zM9 13h.01M15 13h.01M9 16h6M2 12v3M22 12v3',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  globe: 'M12 21a9 9 0 100-18 9 9 0 000 18M3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9S9.5 5.5 12 3',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12l4 4 10-10',
  warn: 'M12 3l9 16H3zM12 10v4M12 17h.01',
  info: 'M12 21a9 9 0 100-18 9 9 0 000 18M12 8h.01M12 11v5',
  x: 'M6 6l12 12M18 6L6 18',
  up: 'M12 19V5M5 12l7-7 7 7',
  down: 'M12 5v14M5 12l7 7 7-7',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  upload: 'M12 16V4M6 10l6-6 6 6M4 20h16',
  play: 'M8 5l11 7-11 7z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6',
  code: 'M8 8l-4 4 4 4M16 8l4 4-4 4M13 5l-2 14',
  key: 'M14 10a4 4 0 11-8 0 4 4 0 018 0zM13 12l8 8M17 16l-2 2',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18M12 7v5l3 2',
  back: 'M15 18l-6-6 6-6',
  ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  edit: 'M4 20h4L19 9l-4-4L4 16z',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3',
  news: 'M4 5h13v14H6a2 2 0 01-2-2zM17 9h3v8a2 2 0 01-2 2M7 9h7M7 13h7M7 16h4',
  bullets: 'M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01',
  numbers: 'M10 6h11M10 12h11M10 18h11M3 5l1.500-1V9M3 15.500c0-2 3-2 3 0 0 1-3 2-3 3.500h3',
  quote: 'M10 7H5v6h4c0 2-1 3-3 4M20 7h-5v6h4c0 2-1 3-3 4',
  sites: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h.01M7 17h.01',
  phone: 'M7 3h10v18H7zM11 18h2',
  store: 'M5 11v9h14v-9M3 9l2-5h14l2 5a3 3 0 01-6 0 3 3 0 01-6 0 3 3 0 01-6 0M10 20v-5h4v5',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4',
  people: 'M9 11a4 4 0 100-8 4 4 0 000 8M2 21v-1a6 6 0 016-6h2a6 6 0 016 6v1M16 3.500a4 4 0 010 7M22 21v-1a6 6 0 00-4-5.600',
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ic">
      <path d={P[name] ?? P.info} />
    </svg>
  );
}

/** The icon of Keelzen, the same file as the favicon. The name stands next to it or in the label of the link around it. */
export const Logo = () => <img className="logo" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={28} height={28} />;

export const Foot = () => <footer className="foot">Keelzen · made by <a href="https://opsizen.com" target="_blank" rel="noopener noreferrer">Opsizen</a></footer>;

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'pri' | 'ghost' | 'bad' | 'default'; icon?: string; small?: boolean; busy?: boolean };
/** `bad` takes something away. Its red is close to that of the main button `pri`, so it also has an outline and always an icon. */
export function Btn({ kind = 'default', icon = kind === 'bad' ? 'warn' : undefined, small, busy, children, className, ...rest }: BtnProps) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} className={['btn', kind !== 'default' ? kind : '', small ? 'sm' : '', className ?? ''].filter(Boolean).join(' ')}>
      {busy ? <span className="spin" aria-hidden="true" /> : icon ? <Icon name={icon} size={small ? 15 : 17} /> : null}
      {children}
    </button>
  );
}

export function Card({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={'card ' + (className ?? '')}>
      {(title || actions) && <header className="card-h">{title && <h2>{title}</h2>}{actions && <div className="row">{actions}</div>}</header>}
      <div className={pad ? 'card-b' : ''}>{children}</div>
    </section>
  );
}

export function PageHead({ title, sub, actions, back }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: string }) {
  const t = useT();
  return (
    <div className="page-h">
      <div>
        {back && <a className="back" href={back}><Icon name="back" size={15} />{t('common.back')}</a>}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="row wrap">{actions}</div>}
    </div>
  );
}

export const Tag = ({ kind = 'mute', children }: { kind?: 'ok' | 'warn' | 'bad' | 'info' | 'mute'; children: ReactNode }) => <span className={'tag ' + kind}>{children}</span>;

export function Empty({ icon = 'info', title, children, action }: { icon?: string; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <b>{title}</b>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Loading() {
  const t = useT();
  return <div className="loading" role="status" aria-live="polite"><span className="spin" />{t('common.loading')}</div>;
}

/** `labels`: what the screen calls the fields that the server names. */
export function ErrorBox({ error, onRetry, labels }: { error: unknown; onRetry?: () => void; labels?: Record<string, string> }) {
  const t = useT();
  const words = error instanceof ApiError && wordsFor(error, t) ? told(error, t, labels) : undefined;
  const issues = error instanceof ApiError ? error.issues : [];
  return (
    <div className="alert bad" role="alert">
      <Icon name="warn" />
      <div className="grow">
        <b>{words ?? (error instanceof ApiError ? error.message : errText(error))}</b>
        {!words && error instanceof ApiError && error.fix && <p className="fix">{t('common.fix')}: {error.fix}</p>}
        {issues.length > 0 && (
          <ul className="issues">
            {issues.slice(0, 12).map((x, i) => <li key={i}>{x.field || x.where ? <code>{x.field || x.where}</code> : null} {x.message}{x.fix ? <span className="fix"> — {x.fix}</span> : null}</li>)}
          </ul>
        )}
      </div>
      {onRetry && <Btn small onClick={onRetry}>{t('common.retry')}</Btn>}
    </div>
  );
}

/** Load data with an async function; re-runs when deps change. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: unknown; loading: boolean; reload: () => void; set: (v: T) => void } {
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [n, setN] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    // When the key ran out, the sign-in opens over the screen (App.tsx), which must not go away with what somebody typed in it.
    fnRef.current().then((data) => live && setState({ data, loading: false }), (error) => live && setState((s) => (s.data !== undefined && isSignedOut(error) ? { data: s.data, loading: false } : { error, loading: false })));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data: state.data, error: state.error, loading: state.loading, reload: useCallback(() => setN((x) => x + 1), []), set: useCallback((v: T) => setState({ data: v, loading: false }), []) };
}

// ---- toasts ----
interface Toast { id: number; text: string; kind: 'ok' | 'bad' | 'info' }
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [list, setList] = useState<Toast[]>([]);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => { const all = timers.current; return () => all.forEach(clearTimeout); }, []);
  const push = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setList((l) => [...l.slice(-3), { id, text, kind }]);
    const timer = setTimeout(() => { timers.current.delete(timer); setList((l) => l.filter((x) => x.id !== id)); }, kind === 'bad' ? 9000 : 4000);
    timers.current.add(timer);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {list.map((x) => (
          <div key={x.id} className={'toast ' + x.kind}>
            <Icon name={x.kind === 'bad' ? 'warn' : x.kind === 'info' ? 'info' : 'check'} />
            <span className="grow">{x.text}</span>
            <button type="button" className="x" aria-label={t('common.close')} onClick={() => setList((l) => l.filter((y) => y.id !== x.id))}><Icon name="x" size={14} /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Run an action with a toast on success and on failure. Returns the result or undefined. */
export function useAction() {
  const toast = useToast();
  const t = useT();
  return useCallback(async <T,>(fn: () => Promise<T>, okText?: string): Promise<T | undefined> => {
    try {
      const r = await fn();
      if (okText !== '') toast(okText ?? t('common.saved'), 'ok');
      return r;
    } catch (e) {
      toast(told(e, t), 'bad');
      return undefined;
    }
  }, [toast, t]);
}

// ---- dialogs ----
/**
 * Opens a <dialog> in the same step that puts it on the page. In a plain effect a busy machine leaves it there closed for a while:
 * nobody sees it, and keys and clicks still go to the page behind it. Esc calls `onClose`; only the owner takes the dialog away.
 * Returns whether it is open: a closed dialog takes no focus, so an autoFocus element must not come before that.
 */
export function useOpenDialog(ref: RefObject<HTMLDialogElement | null>, onClose: () => void): boolean {
  const [open, setOpen] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const d = ref.current!;
    const show = () => { try { d.showModal(); } catch { d.setAttribute('open', ''); } };
    // The events of a dialog or a file field further in are not for this one. React hands them on to every dialog around them.
    const cancel = (e: Event) => { if (e.target === d && e.cancelable) { e.preventDefault(); close.current(); } };
    // A browser may close a dialog without asking when Esc comes twice. It comes back, and the owner decides here too.
    const closed = (e: Event) => { if (e.target === d) { show(); close.current(); } };
    const before = focused();
    show();
    setOpen(true);
    d.addEventListener('cancel', cancel);
    d.addEventListener('close', closed);
    return () => {
      d.removeEventListener('cancel', cancel);
      d.removeEventListener('close', closed);
      inPlace(before, () => {
        d.close(); // gives the focus back to where it was before
        // But not the cursor: that stays in the dialog and is gone with it, and with it all that somebody types next. A text field
        // puts its cursor back when it gets the focus anew.
        const at = focused();
        if (at instanceof HTMLElement && at !== document.body) { at.blur(); at.focus({ preventScroll: true }); }
      });
    };
  }, [ref]);
  return open;
}

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = useOpenDialog(ref, onClose);
  return (
    <dialog ref={ref} className={'modal' + (wide ? ' wide' : '')} aria-labelledby={id}>
      <header className="modal-h"><h2 id={id}>{title}</h2><button type="button" className="x" aria-label={t('common.close')} onClick={onClose}><Icon name="x" /></button></header>
      {open && <div className="modal-b">{children}</div>}
      {open && footer && <footer className="modal-f">{footer}</footer>}
    </dialog>
  );
}

/** `danger`: something gets lost, stored or only typed. The title then names it, so the question reads differently from an ordinary one, and
 *  the focus is on Cancel: Enter, pressed without reading, loses nothing. */
interface Question { danger?: boolean; ok?: string }
interface ConfirmReq extends Question { id: number; owner: string; text: string; resolve: (v: boolean) => void }
const ConfirmCtx = createContext<{ ask(owner: string, text: string, o?: Question): Promise<boolean>; drop(owner: string): void }>({ ask: async () => false, drop: () => {} });
export function ConfirmProvider({ children }: { children: ReactNode }) {
  /** The open questions, each over the one before: a new one, like that of the browser's Back button, must not take away the answer to another. */
  const [reqs, setReqs] = useState<ConfirmReq[]>([]);
  const open = useRef(reqs);
  const count = useRef(0);
  const t = useT();
  const ctx = useMemo(() => {
    const show = (next: ConfirmReq[]) => { open.current = next; setReqs(next); };
    const answer = (which: (r: ConfirmReq) => boolean, v: boolean) => {
      const done = open.current.filter(which);
      if (!done.length) return;
      show(open.current.filter((r) => !done.includes(r)));
      for (const r of done) r.resolve(v);
    };
    return {
      answer,
      ask: (owner: string, text: string, o: Question = {}) => new Promise<boolean>((resolve) => show([...open.current, { id: ++count.current, owner, text, ...o, resolve }])),
      drop: (owner: string) => answer((r) => r.owner === owner, false),
    };
  }, []);
  return (
    <ConfirmCtx.Provider value={ctx}>
      {children}
      {reqs.map((req) => {
        const close = (v: boolean) => ctx.answer((r) => r === req, v);
        return <Modal key={req.id} title={req.danger ? t('common.confirmDanger', { action: req.ok ?? t('common.ok') }) : t('common.confirm')} onClose={() => close(false)} footer={<><Btn autoFocus={!!req.danger} onClick={() => close(false)}>{t('common.cancel')}</Btn><Btn kind={req.danger ? 'bad' : 'pri'} autoFocus={!req.danger} onClick={() => close(true)}>{req.ok ?? t('common.ok')}</Btn></>}>
          <p>{req.text}</p>
        </Modal>;
      })}
    </ConfirmCtx.Provider>
  );
}
/** Asks in a dialog; false: cancelled, or the screen that asked is gone. */
export function useConfirm(): (text: string, o?: Question) => Promise<boolean> {
  const { ask, drop } = useContext(ConfirmCtx);
  const owner = useId();
  useEffect(() => () => drop(owner), [drop, owner]);
  return useCallback((text, o) => ask(owner, text, o), [ask, owner]);
}

export function Field({ label, hint, error, children, wide }: { label: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLLabelElement>(null);
  // Said to screen readers at the control itself, whichever component draws it.
  useLayoutEffect(() => {
    const control = box.current?.querySelector('input,select,textarea');
    if (error) control?.setAttribute('aria-invalid', 'true'); else control?.removeAttribute('aria-invalid');
  }, [error]);
  return (
    <label ref={box} className={'field' + (wide ? ' wide' : '') + (error ? ' has-err' : '')}>
      <span className="lbl">{label}</span>
      {children}
      {error ? <span className="err">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </label>
  );
}

/** A password, with a button that shows it: no second field where the same must be typed again. */
export function PasswordField({ label, hint, error, value, onChange, autoFocus, autoComplete, invalid = !!error }: { label: string; hint?: string; error?: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; autoComplete: 'current-password' | 'new-password'; invalid?: boolean }) {
  const t = useT();
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className={'field' + (error ? ' has-err' : '')}>
      <label className="lbl" htmlFor={id}>{label}</label>
      <span className="secret">
        <input id={id} className="inp" type={shown ? 'text' : 'password'} name="password" autoComplete={autoComplete} autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={200} required autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={error || hint ? id + 'h' : undefined} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" aria-pressed={shown} aria-controls={id} onClick={() => setShown((x) => !x)}>{t(shown ? 'auth.hide' : 'auth.show')}</button>
      </span>
      {error ? <span id={id + 'h'} className="err" role="alert">{error}</span> : hint ? <span id={id + 'h'} className="hint">{hint}</span> : null}
    </div>
  );
}

/** Like Field, for content that is more than one control: a <label> would press the first button in it. */
export function FieldGroup({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <div className={'field' + (error ? ' has-err' : '')} role="group" aria-label={label}>
      <span className="lbl">{label}</span>
      {children}
      {error ? <span className="err">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function CopyBtn({ text, label }: { text: string; label?: string }) {
  const t = useT();
  const toast = useToast();
  return <Btn small icon="copy" onClick={() => navigator.clipboard?.writeText(text).then(() => toast(t('common.copied')), () => toast(t('common.copyFailed'), 'bad'))}>{label ?? t('common.copy')}</Btn>;
}

/** Field-level errors from an ApiError, by the name that the server gives the field: words for a person, else its message and fix. */
export function fieldErrors(e: unknown, t: ReturnType<typeof useT>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!(e instanceof ApiError)) return out;
  for (const x of e.issues) if (x.field && !out[x.field]) out[x.field] = formOf(x.field, t) ?? x.message;
  const words = wordsFor(e, t);
  if (e.field && (words || !out[e.field])) out[e.field] = words ?? errText(e);
  return out;
}
