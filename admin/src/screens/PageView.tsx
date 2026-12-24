// The page beside the fields: as it will look, with a frame around the section under the pointer. A click opens the section, and the field of the
// text that was clicked. What is typed shows at once. "As visitors see it" is the page with its scripts, in a frame that nothing can reach.
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { openPreview, previewUrl } from '../lib/api';
import type { TextGroup } from '../lib/sectionText';
import { useSite } from '../lib/session';
import { CUT, dress, fieldAt, loadFaces, locate, show, stillCss, stillPage, WINDOWS, type StillPage, type Window } from '../lib/still';
import { useT } from '../i18n';
import { ErrorBox, Icon, Loading, useLoad } from '../ui/kit';

export interface Shown { id: string; name: string; groups: TextGroup[] }
interface Spot { id: string; top: number; height: number }
interface Box { x: number; y: number; w: number; h: number }
type Places = Map<string, ReturnType<typeof locate>>;
const EMPTY = '<!doctype html><html><head><title></title></head><body></body></html>';

interface Props {
  path: string;
  /** Another number: the page was changed, read it again. */
  version: number;
  sections: Shown[];
  /** The section that is open, and the one that the list points to. */
  open?: string; hint?: string;
  /** The field that has the focus, as "section key". */
  field?: { id: string; key: string };
  /** What is typed and not saved, by section and field. */
  typed: Record<string, Record<string, string>>;
  onOpen: (id: string, key?: string) => void;
  /** On a phone the page has its full height, and scrolls with the screen. */
  full?: boolean;
}

export function PageView({ path, version, sections, open, hint, field, typed, onOpen, full }: Props) {
  const t = useT();
  const site = useSite();
  const [win, setWin] = useState<Window>(() => (window.innerWidth < 700 ? 'phone' : 'wide'));
  const [visitor, setVisitor] = useState(false);
  const page = useLoad(async () => {
    type Answer = { html?: string };
    const all = await site.call<Answer>('preview.render', { path, full: true });
    if (!all.html || !all.html.includes('</style>')) return null; // too big to be read in one answer
    const main = all.html.endsWith(CUT) ? (await site.call<Answer>('preview.render', { path })).html : undefined;
    return main?.endsWith(CUT) ? null : stillPage(all.html, site.slug, main);
  }, [site.slug, path, version]);
  const still = page.data !== null && !visitor;
  return (
    <div className={'pv look' + (full ? ' full' : '')}>
      <div className="row pv-bar">
        <div className="seg" role="group" aria-label={t('view.size')}>
          {(['wide', 'phone'] as const).map((x) => <button key={x} type="button" className={win === x ? 'on' : ''} aria-pressed={win === x} onClick={() => setWin(x)}><Icon name={x === 'wide' ? 'monitor' : 'phone'} size={16} /><span className="vh-phone">{t('view.' + x)}</span></button>)}
        </div>
        <button type="button" className={'btn sm' + (visitor ? ' pri' : '')} aria-pressed={visitor} title={t('view.visitorHint')} onClick={() => setVisitor((x) => !x)}><Icon name="eye" size={16} />{t('view.visitor')}</button>
        <span className="grow" />
        <a className="icon-btn" href={previewUrl(path, site.slug, visitor ? 'visitor' : undefined)} target="_blank" rel="noopener noreferrer" title={t('view.tab')} aria-label={t('view.tab')} onClick={() => void openPreview(site.slug)}><Icon name="ext" size={17} /></a>
      </div>
      {page.error ? <div className="box-b"><ErrorBox error={page.error} onRetry={page.reload} /></div>
        : !still ? <Running path={path} version={version} win={win} as={visitor ? 'visitor' : undefined} />
          : <Still key={win} {...{ sections, open, hint, field, typed, onOpen, full, win }} page={page.data ?? undefined} />}
    </div>
  );
}

/** The width of an element, for the scale of the page in it. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current!;
    const fit = () => setW(el.clientWidth);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function Running({ path, version, win, as }: { path: string; version: number; win: Window; as?: 'visitor' }) {
  const t = useT();
  const { slug } = useSite();
  const box = useRef<HTMLDivElement>(null);
  const [w, h] = WINDOWS[win];
  const scale = Math.min(1, useWidth(box) / w);
  const [ready, setReady] = useState(false);
  useEffect(() => { let on = true; void openPreview(slug).then(() => { if (on) setReady(true); }); return () => { on = false; }; }, [slug, version]);
  const height = Math.max(h, (box.current?.clientHeight ?? 0) / (scale || 1));
  return <div ref={box} className="pv-box">{ready && scale > 0 && <div className="pv-page" style={{ width: w * scale, height: height * scale }}><iframe key={`${version}${win}`} title={t('view.title')} src={previewUrl(path, slug, as)} sandbox="allow-scripts" referrerPolicy="no-referrer" style={{ width: w, height, transform: `scale(${scale})` }} /></div>}</div>;
}

function Still({ page, sections, open, hint, field, typed, onOpen, full, win }: Omit<Props, 'path' | 'version'> & { page?: StillPage; win: Window }) {
  const t = useT();
  const { slug } = useSite();
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [size] = useState(WINDOWS[win]);
  const scale = Math.min(1, useWidth(box) / size[0]);
  const [doc, setDoc] = useState<Document>();
  const [height, setHeight] = useState<number>(size[1]);
  const [spots, setSpots] = useState<Spot[]>([]);
  const [places, setPlaces] = useState<Places>(new Map());
  const [, drawn] = useReducer((n: number) => n + 1, 0);
  const [near, setNear] = useState<{ id: string; key: string }>();
  const list = useRef(sections);
  list.current = sections;
  const rootOf = (d: Document, id: string) => d.querySelector(`[data-kz-section="${CSS.escape(id)}"]`);
  const measure = useCallback((d: Document) => {
    setHeight(Math.max(200, Math.ceil(d.body.getBoundingClientRect().height)));
    setSpots(list.current.flatMap(({ id }) => { const r = rootOf(d, id)?.getBoundingClientRect(); return r && r.height > 0 ? [{ id, top: r.top, height: r.height }] : []; }));
  }, []);
  // The next version goes into the same document: no white moment, and the page stays where it is scrolled to.
  useLayoutEffect(() => {
    if (!doc || !page) return;
    const w = doc.defaultView as (globalThis.Window & typeof globalThis) | null;
    if (!w) return;
    const sheet = new w.CSSStyleSheet();
    sheet.replaceSync(stillCss(page.css, size));
    doc.adoptedStyleSheets = [sheet];
    doc.documentElement.lang = page.lang;
    doc.body.className = page.body.className;
    doc.body.replaceChildren(...[...page.body.childNodes].map((n) => doc.importNode(n, true)));
    dress(doc.body);
    loadFaces(doc, page.faces, slug, doc.body.textContent ?? '');
    setPlaces(new Map(list.current.flatMap(({ id, groups }) => { const el = rootOf(doc, id); return el ? [[id, locate(el, groups)] as const] : []; })));
    measure(doc);
    const ro = new ResizeObserver(() => measure(doc));
    ro.observe(doc.body);
    return () => ro.disconnect();
  }, [doc, page, size, measure, slug]);
  // The sections may come after the page.
  const known = sections.map((s) => s.id + s.groups.length).join();
  useEffect(() => {
    if (!doc || !page) return;
    setPlaces((was) => (sections.every((s) => (was.get(s.id)?.size ?? 0) > 0 || !s.groups.length) ? was : new Map(sections.flatMap(({ id, groups }) => { const el = rootOf(doc, id); return el ? [[id, locate(el, groups)] as const] : []; }))));
    measure(doc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known, doc, page]);
  useEffect(() => {
    if (!doc) return;
    let other = false;
    for (const { id, groups } of sections) for (const f of groups.flatMap((g) => g.fields)) { const at = places.get(id)?.get(f.key); if (at && show(at, typed[id]?.[f.key] ?? f.value, slug)) other = true; }
    if (other) drawn(); // the mark around the field goes with its text
  }, [typed, places, sections, doc, slug]);

  const boxOf = (at?: { id: string; key: string }): Box | undefined => {
    const n = at && places.get(at.id)?.get(at.key);
    if (!n || !n.isConnected) return undefined;
    const range = n.ownerDocument.createRange();
    if (n.nodeType === 3) range.selectNodeContents(n); else range.selectNode(n);
    const r = range.getBoundingClientRect();
    return r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : undefined;
  };
  /** Scroll so that a place is seen; not at all while it is. */
  const reveal = useCallback((top: number, bottom: number) => {
    const el = box.current;
    if (!el || full) return;
    if (top >= el.scrollTop && Math.min(bottom, top + 120) <= el.scrollTop + el.clientHeight) return;
    el.scrollTo({ top: Math.max(0, top - 24), behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  }, [full]);
  const target = hint ?? open;
  const spot = spots.find((s) => s.id === target);
  useEffect(() => { if (spot) reveal(spot.top * scale, (spot.top + spot.height) * scale); }, [target, spot?.top, scale > 0, reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const b = boxOf(field); if (b) reveal(b.y * scale, (b.y + b.h) * scale); }, [field?.id, field?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const under = (id: string, e: React.MouseEvent): string | undefined => {
    const r = frame.current!.getBoundingClientRect();
    const hit = doc?.elementFromPoint((e.clientX - r.left) / scale, (e.clientY - r.top) / scale);
    return hit ? fieldAt(hit, places.get(id) ?? new Map()) : undefined;
  };
  const mark = boxOf(near ?? field);
  const names = useMemo(() => new Map(sections.map((s) => [s.id, s.name])), [sections]);
  return (
    <div ref={box} className="pv-box">
      {!page && <Loading />}
      <div className="pv-page" hidden={!page} style={{ width: size[0] * scale, height: height * scale }}>
        <div inert><iframe ref={frame} title={t('view.title')} srcDoc={EMPTY} sandbox="allow-same-origin" onLoad={(e) => setDoc(e.currentTarget.contentDocument ?? undefined)} style={{ width: size[0], height, transform: `scale(${scale})` }} /></div>
        {/* For the pointer only: by keyboard and for screen readers the list beside it opens the same sections. */}
        <div className="pv-over" aria-hidden="true">
          {spots.map((s) => (
            <button key={s.id} type="button" tabIndex={-1} data-section={s.id} className={'pv-s' + (s.id === open ? ' on' : '') + (s.id === hint ? ' hint' : '')} style={{ top: s.top * scale, height: s.height * scale }}
              onMouseMove={(e) => { const key = under(s.id, e); if (near?.key !== key || near?.id !== s.id) setNear(key ? { id: s.id, key } : undefined); }} onMouseLeave={() => setNear(undefined)}
              onClick={(e) => onOpen(s.id, under(s.id, e))}><span className="pv-n">{names.get(s.id)}</span></button>
          ))}
          {mark && <span className="pv-m" style={{ top: mark.y * scale - 4, insetInlineStart: mark.x * scale - 5, width: mark.w * scale + 10, height: mark.h * scale + 8 }} />}
        </div>
      </div>
    </div>
  );
}
