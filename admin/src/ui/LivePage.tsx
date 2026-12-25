// A page of the site as it will look, also with what is typed and not saved yet. SitePicture (parts.tsx) shows the draft as the server has it, in a
// frame that nothing here can reach into. This one takes the HTML of the page from the server (lib/still.ts) and puts it into a frame of this
// window, so that a new colour, font, menu or line shows at once. No script runs in it: the frame has no allow-scripts, and the scripts are
// taken out. Its styles are constructed stylesheets, which the content policy of the admin allows.
import { useEffect, useReducer, useRef, useState } from 'react';
import { ApiError, isCutOff, isSignedOut } from '../lib/api';
import { partsCss } from '../lib/chrome';
import type { Face } from '../lib/look';
import { Said } from '../lib/refused';
import { dress, loadFaces, ownCss, pageHtml, stillPage, type StillPage } from '../lib/still';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import { ErrorBox, Icon } from './kit';
import './LivePage.css';

/** A page of the draft for a frame without scripts; `as`: what visitors get of it with the next publish, or what they have now. `version` reads it again. `entry`: what is typed in one
    of its entries and not saved, as for entries.update; while that cannot be shown, the page stays as it is, and `waits` says why; `cut`: because the connection is lost. */
export function useStillPage(path: string, version: number | string = 0, as?: 'visitor' | 'live', entry?: Record<string, unknown>) {
  const t = useT();
  const { call, slug } = useSite();
  const of = [slug, path, as].join(' ');
  const [again, reload] = useReducer((n: number) => n + 1, 0), [, draw] = useReducer((n: number) => n + 1, 0);
  const asked = useRef(0), now = useRef(of);
  now.current = of;
  /** The newest page and the newest refusal, each with the number of its question: on a slow line the answer to an older question is still newer than what is there. */
  const came = useRef<{ of: string; nr: number; page: StillPage }>(undefined), refused = useRef<{ of: string; nr: number; error: unknown }>(undefined);
  useEffect(() => {
    const nr = ++asked.current, there = () => came.current?.of === of;
    const read = async (typed?: Record<string, unknown>) => {
      const html = await pageHtml(call, path, as, typed);
      if (!html?.includes('<body')) throw new Said(t('view.failed')); // a frame without a page would be white and say nothing
      return stillPage(html, slug);
    };
    const show = (page: StillPage, nr: number) => { if (now.current === of && !(there() && nr <= came.current!.nr)) { came.current = { of, nr, page }; draw(); } };
    void read(entry).then((page) => show(page, nr), async (error) => {
      // What somebody types can be half done, like an address without its end. With nothing to stand still, the page comes as it is saved.
      if (entry && !there() && error instanceof ApiError && !isSignedOut(error) && !isCutOff(error)) await read({ id: entry.id }).then((page) => show(page, 0), () => undefined);
      if (now.current !== of || nr < (refused.current?.nr ?? 0) || (isSignedOut(error) && came.current)) return;
      refused.current = { of, nr, error };
      draw();
    });
  }, [of, version, JSON.stringify(entry), again]); // eslint-disable-line react-hooks/exhaustive-deps
  const nr = refused.current?.nr ?? 0, error = refused.current?.of === of && nr >= (came.current?.nr ?? 0) ? refused.current.error : undefined, cut = isCutOff(error);
  // The browser tells when its own line is back; when only the server was away, nobody does.
  useEffect(() => {
    if (!cut) return;
    const timer = setTimeout(reload, 5000);
    window.addEventListener('online', reload);
    return () => { clearTimeout(timer); window.removeEventListener('online', reload); };
  }, [cut, nr]);
  const waits = entry && (cut || came.current?.of === of) && error instanceof ApiError ? t(cut ? 'preview.offline' : 'preview.waits') : undefined;
  return { data: error && !waits ? undefined : came.current?.page, error: waits ? undefined : error, waits, cut, reload };
}

const EMPTY = '<!doctype html><html><head></head><body></body></html>';
/** Nothing in the picture can be pressed; the wheel and a finger still scroll it. */
const STILL = 'body{pointer-events:none}:is(.kz-dock,.kz-toc-go){display:none!important}body.has-dock{padding-bottom:0!important}';
/** The page, and the open menu of a phone, which hangs over it. */
const heightOf = (doc: Document) => {
  const nav = doc.querySelector('.kzh-menu[open]>nav');
  return Math.floor(Math.max(doc.body.getBoundingClientRect().height, nav ? nav.getBoundingClientRect().top + nav.scrollHeight + 28 : 0));
};
export interface LivePageProps {
  /** From useStillPage. */
  page: { data?: StillPage; error?: unknown; reload: () => void };
  /** Width of the window that the page believes to be in. */
  width: number;
  title: string;
  /** Rules that go after those of the page: the new look, or what of the page to show. */
  css?: string;
  faces?: Face[];
  /** The stylesheet of the site as the page has it, and the one to show in its place. */
  own?: [was: string, now: string];
  /** Writes what is not saved yet into the head and the foot, which come fresh each time (lib/chrome.ts). Keep it with useCallback. */
  edit?: (doc: Document) => void;
  /** As high as its place, and it scrolls; `most`: no higher than its place, and less when the page ends before. Else as high as the page. */
  fill?: boolean | 'most';
  /** Called when the page has its place, with whether something sticks out at the side. */
  onWide?: (wide: boolean) => void;
}

export function LivePage({ page, width, title, css = '', faces, own, edit, fill, onWide }: LivePageProps) {
  const t = useT();
  const { slug } = useSite();
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<Document | null>(null);
  const [at, setAt] = useState({ w: 0, h: 0 });
  const [tall, setTall] = useState(0);
  const [shown, setShown] = useState(0);
  const sheets = useRef<{ page?: CSSStyleSheet; more?: CSSStyleSheet; text?: string }>({});
  const fresh = useRef<Element[]>([]);
  const wide = useRef(onWide);
  wide.current = onWide;
  useEffect(() => {
    const el = box.current!;
    const fit = () => setAt({ w: el.clientWidth, h: el.clientHeight });
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const view = doc?.defaultView as (Window & typeof globalThis) | null | undefined;
    const p = page.data;
    if (!doc?.body || !view?.CSSStyleSheet || !p) return;
    const body = doc.importNode(p.body, true);
    dress(body);
    body.setAttribute('inert', '');
    doc.documentElement.lang = p.lang;
    const make = (text: string) => { const s = new view.CSSStyleSheet(); s.replaceSync(text); return s; };
    sheets.current = { text: p.css, page: make(p.css), more: sheets.current.more ?? make('') };
    // First the rules for parts that the page may not have had until now: its own come after them and win.
    doc.adoptedStyleSheets = [make(partsCss()), sheets.current.page!, sheets.current.more!];
    doc.body.replaceWith(body);
    fresh.current = [...body.querySelectorAll('.kzh,.kzf,.kz-announce')].map((x) => x.cloneNode(true) as Element);
    loadFaces(doc, p.faces, slug, body.textContent ?? '');
    const ro = new view.ResizeObserver(() => { setTall(heightOf(doc)); wide.current?.(doc.documentElement.scrollWidth > view.innerWidth + 1); });
    ro.observe(body);
    const nav = body.querySelector('.kzh-in');
    if (nav) ro.observe(nav);
    setShown((n) => n + 1);
    return () => ro.disconnect();
  }, [doc, page.data, slug]);
  useEffect(() => { if (shown) sheets.current.more?.replaceSync(STILL + css); }, [css, shown]);
  const [was, now] = own ?? ['', ''];
  useEffect(() => {
    const { text, page } = sheets.current;
    if (!shown || text === undefined || was === now) return;
    const [a, b] = [was, now].map((x) => ownCss(x, slug)) as [string, string];
    page?.replaceSync(a && text.includes(a) ? text.replace(a, () => b) : `${text}\n${b}`);
    return () => page?.replaceSync(text);
  }, [was, now, shown, slug]);
  useEffect(() => { if (shown && doc && faces?.length) loadFaces(doc, faces, slug, doc.body.textContent ?? ''); }, [doc, faces, shown, slug]);
  useEffect(() => {
    if (!shown || !doc) return;
    doc.querySelectorAll('.kz-announce').forEach((x) => x.remove());
    for (const f of fresh.current) {
      const copy = f.cloneNode(true) as Element;
      if (f.matches('.kz-announce')) doc.querySelector('.kzh')?.before(copy);
      else doc.querySelector(f.matches('.kzh') ? '.kzh' : '.kzf')?.replaceWith(copy);
    }
    edit?.(doc);
    setTall(heightOf(doc));
    wide.current?.(doc.documentElement.scrollWidth > (doc.defaultView?.innerWidth ?? 0) + 1);
  }, [doc, edit, shown]);
  const scale = at.w / width;
  const room = fill ? at.h / (scale || 1) : tall || 400;
  const high = fill === true ? undefined : Math.floor((tall || 400) * scale) || 160;
  return (
    <div ref={box} className={'live-page' + (fill === true ? ' fill' : '') + (shown ? ' on' : '')} style={page.error ? undefined : { height: high }}>
      {page.error ? <ErrorBox error={page.error} onRetry={page.reload} /> : null}
      <iframe hidden={!!page.error} ref={frame} title={title} tabIndex={fill ? 0 : -1} srcDoc={EMPTY} sandbox="allow-same-origin" onLoad={() => setDoc(frame.current?.contentDocument ?? null)} style={{ width, height: Math.ceil(room), transform: `scale(${scale || 1})` }} />
      {!shown && !page.error && <span className="mid live-page-w" role="status"><Icon name="globe" size={22} /><span className="vh">{t('common.loading')}</span></span>}
    </div>
  );
}
