// Live draft preview in a sandboxed iframe (/_kz/preview/*) at a real 1440 or 390 px viewport, scaled to fit the panel. The switch
// "As a visitor" leaves out what is still a draft. The frame runs the scripts of the site, so it has an origin of its own: without
// allow-same-origin nothing in it reaches this window, or the access key in the storage of the browser.
import { useEffect, useRef, useState } from 'react';
import { openPreview, previewUrl } from '../lib/api';
import { useT } from '../i18n';
import { Said } from '../lib/refused';
import { ErrorBox, Icon, useLoad } from './kit';
import { LivePage, useStillPage } from './LivePage';

/** A frame cannot say who asks, so before it loads the server gives this browser the preview cookie of the site; the access key never goes into its address. */
export function useWayIn(site: string, version: number) {
  const t = useT();
  return useLoad(async () => { if (!(await openPreview(site))) throw new Said(t('view.failed')); return site; }, [site, version]);
}

/** The page of an entry with what is typed in it, as the server makes it, so that it has the look and the lists of the site; without its scripts. */
function Typed({ path, version, entry, width }: { path: string; version: number; entry: Record<string, unknown>; width: number }) {
  const t = useT();
  const page = useStillPage(path, version, undefined, entry);
  return <>{page.waits && <p className="pv-says" role="status">{t('preview.waits')}</p>}<LivePage fill page={page} width={width} title={t('preview.title')} /></>;
}

/** `typed`: the entry of the page, with its id and what is not saved yet as for entries.update. "As a visitor" shows what is saved. */
export function Preview({ site, path, version, anchor, typed }: { site: string; path: string; version: number; anchor?: string; typed?: Record<string, unknown> }) {
  const t = useT();
  const [width, setWidth] = useState<1440 | 390>(() => (window.innerWidth < 700 ? 390 : 1440));
  const [visitor, setVisitor] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(1);
  const way = useWayIn(site, version);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(Math.min(1, el.clientWidth / width));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  // Size and scale through the CSSOM (allowed by the admin CSP, unlike style attributes in markup).
  useEffect(() => {
    if (box.current) box.current.style.height = `${760}px`;
    const f = frame.current;
    if (!f) return;
    f.style.width = `${width}px`;
    f.style.height = `${Math.round(760 / scale)}px`;
    f.style.transform = `scale(${scale})`;
  }, [width, scale, version, visitor, way.error]);
  const src = previewUrl(path, site, visitor ? 'visitor' : undefined) + `&v=${version}` + (anchor ? `#${anchor}` : '');
  return (
    <div>
      <div className="row pv-bar">
        <div className="seg" role="group" aria-label={t('preview.width')}>
          <button type="button" className={width === 1440 ? 'on' : ''} aria-pressed={width === 1440} onClick={() => setWidth(1440)}><Icon name="monitor" size={15} />1440</button>
          <button type="button" className={width === 390 ? 'on' : ''} aria-pressed={width === 390} onClick={() => setWidth(390)}><Icon name="phone" size={15} />390</button>
        </div>
        <div className="seg"><button type="button" className={visitor ? 'on' : ''} aria-pressed={visitor} title={t('preview.visitorHint')} onClick={() => setVisitor(!visitor)}><Icon name="eye" size={15} />{t('preview.visitor')}</button></div>
        <span className="sub mono grow ellipsis">{path}</span>
        <a className="btn sm ghost" href={src} target="_blank" rel="noopener noreferrer" aria-label={t('preview.open')}><Icon name="ext" size={15} /></a>
      </div>
      <div className="preview-box" ref={box}>
        {visitor && typed && Object.keys(typed).length > 1 && <p className="pv-says">{t('list.after')}</p>}
        {typed && !visitor ? <Typed path={path} version={version} entry={typed} width={width} /> : way.error ? <div className="box-b"><ErrorBox error={way.error} onRetry={way.reload} /></div> : <iframe ref={frame} key={`${version}${visitor}`} title={t('preview.title')} src={way.data === site ? src : 'about:blank'} sandbox="allow-scripts" loading="lazy" referrerPolicy="no-referrer" />}
      </div>
    </div>
  );
}
