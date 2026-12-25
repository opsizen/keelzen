// Shared UI: icons, buttons, cards, toasts, confirm and modal dialogs, empty/loading states, data loading hook.
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { isSignedOut } from '../lib/api';
import { focused, inPlace } from '../lib/focus';
import { langName } from '../lib/langs';
import { detailsOf, remarksOf, told, type Remarked } from '../lib/refused';
import { onWrite } from '../lib/session';
import { LANGS, useI18n, useT } from '../i18n';
import { Say } from './Say';

export { fieldErrors } from '../lib/refused';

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
  table: 'M3 5h18v14H3zM3 10h18M9.500 5v14M15 10v9',
  film: 'M3 5h18v14H3zM10 9l5 3-5 3z',
  sites: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h.01M7 17h.01',
  phone: 'M7 3h10v18H7zM11 18h2',
  store: 'M5 11v9h14v-9M3 9l2-5h14l2 5a3 3 0 01-6 0 3 3 0 01-6 0 3 3 0 01-6 0M10 20v-5h4v5',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 8h.01',
  form: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3',
  turn: 'M4 18V9a4 4 0 014-4h8M12 1l4 4-4 4M20 11v9',
  history: 'M3 12a9 9 0 109-9 9 9 0 00-7.500 4M3 3v5h5M12 7v5l3 2',
  updown: 'M8 9l4-4 4 4M8 15l4 4 4-4',
  chev: 'M9 6l6 6-6 6',
  fold: 'M6 9l6 6 6-6',
  dots: 'M6 12a1 1 0 11-2 0 1 1 0 012 0zM13 12a1 1 0 11-2 0 1 1 0 012 0zM20 12a1 1 0 11-2 0 1 1 0 012 0z',
  sun: 'M12 16a4 4 0 100-8 4 4 0 000 8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M19 5l-1.500 1.500M6.500 17.500L5 19',
  moon: 'M20 14.500A8.500 8.500 0 119.500 4a7 7 0 0010.500 10.500z',
  call: 'M5 3h4l2 5-2.500 1.500a12 12 0 006 6L16 13l5 2v4a2 2 0 01-2 2A16 16 0 013 5a2 2 0 012-2z',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  calendar: 'M4 5h16v15H4zM4 10h16M8 2.500V6M16 2.500V6',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5M9 19.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5',
  people: 'M9 11a4 4 0 100-8 4 4 0 000 8M2 21v-1a6 6 0 016-6h2a6 6 0 016 6v1M16 3.500a4 4 0 010 7M22 21v-1a6 6 0 00-4-5.600',
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ic">
      <path d={P[name] ?? P.info} />
    </svg>
  );
}

/** The sign to drag a line by. */
export const Grip = () => <svg width="10" height="18" viewBox="0 0 10 18" fill="currentColor" aria-hidden="true">{[3, 9, 15].flatMap((y) => [2, 8].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.5" />))}</svg>;

/** The icon of Keelzen, the same file as the favicon. The name stands next to it or in the label of the link around it. */
export const Logo = () => <img className="logo" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={28} height={28} />;

/** Who makes it, small, at the foot of the menu and of the sign-in. */
export const Foot = ({ version }: { version?: string }) => (
  <footer className="foot"><Logo /><span><a href="https://keelzen.opsizen.com" target="_blank" rel="noopener noreferrer">Keelzen{version && ` ${version}`}</a> · <Say k="shell.madeBy" v={{ name: <a href="https://opsizen.com" target="_blank" rel="noopener noreferrer">Opsizen</a> }} /></span></footer>
);

/** The language of the admin; each one is written in its own name, so that whoever opened the wrong one finds the way back. */
export function LangSelect() {
  const { t, lang, setLang } = useI18n();
  return <select className="inp" aria-label={t('common.uiLanguage')} value={lang} onChange={(e) => setLang(e.target.value)}>{LANGS.map((l) => <option key={l.id} value={l.id} lang={l.tag ?? l.id}>{l.name}</option>)}</select>;
}

/** On or off, at once. The label is the text beside it, or `label` where the head of a column says it. */
export const Switch = ({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label?: string; disabled?: boolean }) => <input type="checkbox" role="switch" aria-label={label} checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />;

/** What is typed but not saved, at the lower edge of the screen. It is there only while there is something to save. `drop`: what the button says that takes back only a part of it. */
export function Saver({ text, busy, drop, onDrop, onSave }: { text: string; busy?: boolean; drop?: string; onDrop?: () => void; onSave: () => void }) {
  const t = useT();
  return <div className="saver" role="status"><span className="grow">{text}</span><span className="row">{onDrop && <Btn disabled={busy} onClick={onDrop}>{drop ?? t('list.drop')}</Btn>}<Btn kind="pri" busy={busy} onClick={onSave}>{t('common.save')}</Btn></span></div>;
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'pri' | 'live' | 'ghost' | 'bad' | 'default'; icon?: string; small?: boolean; busy?: boolean };
/** `pri`: the main thing to do on a screen, in ink. `live`: what takes changes to the live site, in the red of the brand, and nothing else. `bad` takes
 *  something away; its red is close to that of `live`, so it has an outline and always an icon. */
export function Btn({ kind = 'default', icon = kind === 'bad' ? 'warn' : undefined, small, busy, children, className, ...rest }: BtnProps) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} className={['btn', kind !== 'default' ? kind : '', small ? 'sm' : '', className ?? ''].filter(Boolean).join(' ')}>
      {busy ? <span className="spin" aria-hidden="true" /> : icon ? <Icon name={icon} size={small ? 15 : 17} /> : null}
      {children}
    </button>
  );
}

/** A box with a head. `pad={false}`: for a table or rows, which go to its edges. */
export function Card({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={['box', className].filter(Boolean).join(' ')}>
      {(title || actions) && <header className="box-h">{title && <h2>{title}</h2>}{actions && <div className="row wrap">{actions}</div>}</header>}
      {pad ? <div className="box-b">{children}</div> : children}
    </section>
  );
}

/** What the frame puts under the head of a screen: the languages of the content, on screens that show one of several. */
export const UnderHead = createContext<ReactNode>(null);
/** From a screen that keeps what is typed in every language: those in which something is not saved. Nobody is asked there before another one. */
export const UnsavedIn = createContext<string[] | undefined>(undefined);

export function PageHead({ title, sub, actions, back, unsavedIn }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: string; unsavedIn?: string[] }) {
  const t = useT();
  return (
    <div className="page-h">
      <div>
        {back && <a className="back" href={back}><Icon name="back" size={15} />{t('common.back')}</a>}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="row wrap">{actions}</div>}
      <UnsavedIn.Provider value={unsavedIn}>{useContext(UnderHead)}</UnsavedIn.Provider>
    </div>
  );
}

/** A short mark. Good and bad have a sign too, for those who do not see the colour. */
export const Tag = ({ kind = 'mute', children }: { kind?: 'ok' | 'warn' | 'bad' | 'info' | 'mute' | 'waits'; children: ReactNode }) => <span className={'tag ' + kind}>{kind === 'ok' ? <Icon name="check" size={13} /> : (kind === 'warn' || kind === 'bad') && <Icon name="warn" size={13} />}{children}</span>;

export function Empty({ icon = 'info', title, children, action }: { icon?: string; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="nothing">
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

/** What the server said itself, in its English for agents: for whoever helps, out of the way of everybody else. */
export function Support({ text, onOpen }: { text: string; onOpen?: () => void }) {
  const t = useT();
  return <details className="support" onToggle={(e) => e.currentTarget.open && onOpen?.()}><summary>{t('refused.details')}</summary><p lang="en">{text}</p></details>;
}

/** `labels`: what the screen calls the fields that the server names. */
export function ErrorBox({ error, onRetry, labels }: { error: unknown; onRetry?: () => void; labels?: Record<string, string> }) {
  const t = useT();
  const details = detailsOf(error, t);
  return (
    <div className="note bad" role="alert">
      <Icon name="warn" />
      <div className="grow"><b>{told(error, t, labels)}</b>{details && <Support text={details} />}</div>
      {onRetry && <Btn small onClick={onRetry}>{t('common.retry')}</Btn>}
    </div>
  );
}

/** What `refused` found that belongs to no field of the form. */
export const Refused = ({ errs }: { errs?: Record<string, string> }) => (errs?.form ? <div className="note bad" role="alert" tabIndex={-1}><Icon name="warn" /><div>{errs.form}{errs.details && <Support text={errs.details} />}</div></div> : null);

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
/** `act`: how often somebody had pressed something when it came. `held`: somebody reads its details. */
interface Toast { id: number; text: string; kind: 'ok' | 'bad' | 'info'; details?: string; act: number; held?: boolean }
const ToastCtx = createContext<(text: string, kind?: Toast['kind'], details?: string) => void>(() => {});
/** The open dialogs, each over the one before. What stands outside the last one lies behind it, so the toasts go into it. */
const DialogsCtx = createContext<(change: (open: HTMLElement[]) => HTMLElement[]) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [list, setList] = useState<Toast[]>([]);
  const [dialogs, setDialogs] = useState<HTMLElement[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  useEffect(() => { const all = timers.current; return () => all.forEach(clearTimeout); }, []);
  const stop = useCallback((id: number) => { clearTimeout(timers.current.get(id)); timers.current.delete(id); }, []);
  /** Whoever opened the details reads as long as they like. */
  const hold = (id: number) => { stop(id); setList((l) => l.map((x) => (x.id === id ? { ...x, held: true } : x))); };
  const acts = useRef(0);
  useEffect(() => {
    const act = () => { acts.current++; }, kinds = ['pointerdown', 'click', 'keydown'];
    // Something was saved: what went wrong before somebody tried again is over. Errors of the same go, like of one file of many, stay.
    const off = onWrite(() => setList((l) => l.filter(stands(acts.current))));
    for (const k of kinds) window.addEventListener(k, act, true);
    return () => { off(); for (const k of kinds) window.removeEventListener(k, act, true); };
  }, []);
  const push = useCallback((text: string, kind: Toast['kind'] = 'ok', details?: string) => {
    const id = Date.now() + Math.random(), act = acts.current;
    // Said twice, like by two parts of one save, it stands there once.
    setList((l) => [...l.filter((x) => x.text !== text && stands(act)(x)).slice(-3), { id, text, kind, details, act }]);
    timers.current.set(id, setTimeout(() => { stop(id); setList((l) => l.filter((x) => x.id !== id)); }, kind === 'bad' ? 9000 : 4000));
  }, [stop]);
  const top = dialogs.at(-1), box = useRef<HTMLDivElement>(null);
  useFloor(box, list.length > 0, top);
  const toasts = (
    <div ref={box} className="toasts" role="status" aria-live="polite">
      {list.map((x) => (
        <div key={x.id} className={'toast ' + x.kind}>
          <Icon name={x.kind === 'bad' ? 'warn' : x.kind === 'info' ? 'info' : 'check'} />
          <div className="grow">{x.text}{x.details && <Support text={x.details} onOpen={() => hold(x.id)} />}</div>
          <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={() => { stop(x.id); setList((l) => l.filter((y) => y.id !== x.id)); }}><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  );
  return (
    <ToastCtx.Provider value={push}>
      <DialogsCtx.Provider value={setDialogs}>{children}</DialogsCtx.Provider>
      {top ? createPortal(toasts, top) : toasts}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
/** An error goes when somebody did something after it and heard of the result, unless they read its details. */
const stands = (act: number) => (x: Toast) => x.kind !== 'bad' || !!x.held || x.act >= act;

/**
 * Where the messages stand, on every screen, panel and dialog: at the lower edge of what can be seen, which a keyboard on the glass moves up, and
 * above the buttons that are there, and the field that a refused save marked. Never over the head of a dialog: when there is no room below it, they
 * stand above it. `top`: the open dialog.
 */
function useFloor(ref: RefObject<HTMLElement | null>, on: boolean, top?: HTMLElement) {
  useLayoutEffect(() => {
    if (!on) return;
    const el = ref.current!, v = window.visualViewport, GAP = 12;
    const place = () => {
      const me = el.getBoundingClientRect(), start = v?.offsetTop ?? 0;
      const near = (of: string) => [...(top ?? document).querySelectorAll(of)].map((x) => x.getBoundingClientRect()).filter((r) => r.height > 0 && r.left < me.right && r.right > me.left);
      let floor = start + (v?.height ?? innerHeight) - GAP;
      const hits = (r: DOMRect) => r.top < floor && r.bottom > floor - me.height;
      for (const r of near('.dock,.saver,.panel-f,.modal-f').sort((a, b) => b.bottom - a.bottom)) if (hits(r)) floor = r.top - GAP;
      for (const r of near('.has-err:focus-within,[aria-invalid=true]:focus')) if (hits(r) && r.top > start + 2 * GAP + me.height) floor = r.top - GAP;
      if (top) for (const r of near('.panel-h,.modal-h')) if (hits(r)) floor = Math.max(r.top - GAP, start + GAP + me.height);
      const by = me.bottom - floor;
      if (Math.abs(by) > 0.5) el.style.bottom = `${parseFloat(getComputedStyle(el).bottom || '0') + by}px`;
    };
    place();
    const seen = new MutationObserver(place);
    seen.observe(document.body, { childList: true, subtree: true });
    const kinds = ['resize', 'scroll', 'animationend', 'focusin'];
    for (const k of kinds) { window.addEventListener(k, place, true); v?.addEventListener(k, place); }
    return () => { seen.disconnect(); for (const k of kinds) { window.removeEventListener(k, place, true); v?.removeEventListener(k, place); } };
  }, [ref, on, top]);
}

/** Tells of a refusal in a toast. `text`: when the screen has words of its own for it. */
export function useRefusal() {
  const toast = useToast();
  const t = useT();
  return useCallback((e: unknown, text = told(e, t)) => toast(text, 'bad', detailsOf(e, t)), [toast, t]);
}

/** Tells what a command wants to be known besides that it is done. */
export function useRemarks() {
  const toast = useToast();
  const { t, lang } = useI18n();
  return useCallback((r: Remarked) => { for (const x of remarksOf(r, t, (l) => langName(l, lang))) toast(x.text, 'info', x.details); }, [toast, t, lang]);
}

/** Run an action with a toast on success and on failure. Returns the result or undefined. */
export function useAction() {
  const toast = useToast();
  const refusal = useRefusal();
  const t = useT();
  return useCallback(async <T,>(fn: () => Promise<T>, okText?: string): Promise<T | undefined> => {
    try {
      const r = await fn();
      if (okText !== '') toast(okText ?? t('common.saved'), 'ok');
      return r;
    } catch (e) {
      refusal(e);
      return undefined;
    }
  }, [toast, refusal, t]);
}

// ---- dialogs ----
/**
 * Opens a <dialog> in the same step that puts it on the page. In a plain effect a busy machine leaves it there closed for a while:
 * nobody sees it, and keys and clicks still go to the page behind it. Esc calls `onClose`; only the owner takes the dialog away.
 * Returns whether it is open: a closed dialog takes no focus, so an autoFocus element must not come before that.
 */
export function useOpenDialog(ref: RefObject<HTMLDialogElement | null>, onClose: () => void): boolean {
  const [open, setOpen] = useState(false);
  const setDialogs = useContext(DialogsCtx);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const d = ref.current!;
    const show = () => { try { d.showModal(); } catch { d.setAttribute('open', ''); } };
    // The events of a dialog or a file field further in are not for this one. React hands them on to every dialog around them.
    const cancel = (e: Event) => { if (e.target === d && e.cancelable) { e.preventDefault(); close.current(); } };
    // A browser may close a dialog without asking when Esc comes twice. It comes back, and the owner decides here too.
    const closed = (e: Event) => { if (e.target === d && !d.open) { show(); close.current(); } };
    const before = focused();
    show();
    setOpen(true);
    setDialogs((all) => [...all, d]);
    d.addEventListener('cancel', cancel);
    d.addEventListener('close', closed);
    return () => {
      d.removeEventListener('cancel', cancel);
      d.removeEventListener('close', closed);
      setDialogs((all) => all.filter((x) => x !== d));
      inPlace(before, () => {
        d.close(); // gives the focus back to where it was before
        // But not the cursor: that stays in the dialog and is gone with it, and with it all that somebody types next. A text field
        // puts its cursor back when it gets the focus anew.
        const at = focused();
        if (at instanceof HTMLElement && at !== document.body) { at.blur(); at.focus({ preventScroll: true }); }
      });
    };
  }, [ref, setDialogs]);
  return open;
}

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = useOpenDialog(ref, onClose);
  return (
    <dialog ref={ref} className={'modal' + (wide ? ' wide' : '')} aria-labelledby={id}>
      <header className="modal-h"><h2 id={id}>{title}</h2><button type="button" className="icon-btn" aria-label={t('common.close')} onClick={onClose}><Icon name="x" /></button></header>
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
        return <Modal key={req.id} title={(req.danger && req.ok) || t('common.confirm')} onClose={() => close(false)} footer={<><Btn autoFocus={!!req.danger} onClick={() => close(false)}>{t('common.cancel')}</Btn><Btn kind={req.danger ? 'bad' : 'pri'} autoFocus={!req.danger} onClick={() => close(true)}>{req.ok ?? t('common.ok')}</Btn></>}>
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
