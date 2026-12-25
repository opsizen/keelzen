// The page of an entry beside its editor, at a real 1440 or 390 px viewport, scaled to fit the panel: with what is typed in it, as a still page
// (LivePage.tsx), and with the switch "As a visitor" what is saved, live from /_kz/preview/* and without what is still a draft. That frame runs
// the scripts of the site, so it has an origin of its own: without allow-same-origin nothing in it reaches this window, or the access key in the
// storage of the browser.
import { useEffect, useReducer, useRef, useState } from 'react';
import { shownPath } from '../lib/address';
import { openPreview, previewUrl } from '../lib/api';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import { Said } from '../lib/refused';
import { ErrorBox, Icon, useLoad } from './kit';
import { LivePage, useStillPage } from './LivePage';

/** A frame cannot say who asks, so before it loads the server gives this browser the preview cookie of the site; the access key never goes into its address. */
export function useWayIn(site: string, version: number | string) {
  const t = useT();
  return useLoad(async () => { if (!(await openPreview(site))) throw new Said(t('view.failed')); return site; }, [site, version]);
}

/** `typed`: the entry of the page, with its id and what is not saved yet as for entries.update. */
export function Preview({ site, path, version, typed }: { site: string; path: string; version: number; typed: Record<string, unknown> }) {
  const t = useT();
  const { info } = useSite();
  const [width, setWidth] = useState<1440 | 390>(() => (window.innerWidth < 700 ? 390 : 1440));
  const [visitor, setVisitor] = useState(false);
  const page = useStillPage(path, version, undefined, typed), way = useWayIn(site, `${version} ${page.cut}`);
  // Without a connection the browser puts a page of its own into the frame of a visitor and leaves it there, so that frame is made anew when the connection is back.
  const [back, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (page.cut) return again;
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [page.cut]);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current!;
    const fit = () => setAt({ w: el.clientWidth, h: el.clientHeight });
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = Math.min(1, at.w / width) || 1;
  const src = previewUrl(path, site, visitor ? 'visitor' : undefined) + `&v=${version}`;
  const says = visitor && !page.cut ? Object.keys(typed).length > 1 && t('list.after') : page.waits;
  return (
    <div>
      <div className="row wrap pv-bar">
        <div className="seg" role="group" aria-label={t('preview.width')}>
          <button type="button" className={width === 1440 ? 'on' : ''} aria-pressed={width === 1440} onClick={() => setWidth(1440)}><Icon name="monitor" size={15} />1440</button>
          <button type="button" className={width === 390 ? 'on' : ''} aria-pressed={width === 390} onClick={() => setWidth(390)}><Icon name="phone" size={15} />390</button>
        </div>
        <div className="seg"><button type="button" className={visitor ? 'on' : ''} aria-pressed={visitor} title={t('preview.visitorHint')} onClick={() => setVisitor(!visitor)}><Icon name="eye" size={15} />{t('preview.visitor')}</button></div>
        <span className="sub mono grow ellipsis">{shownPath(info, path)}</span>
        <a className="btn sm ghost" href={src} target="_blank" rel="noopener noreferrer" aria-label={t('preview.open')}><Icon name="ext" size={15} /></a>
      </div>
      <div className="pv-in">
        {says && <p className="pv-says" role="status">{says}</p>}
        <div className="preview-box" ref={box}>
          {!visitor ? <LivePage fill page={page} width={width} title={t('preview.title')} />
            : way.error && !way.loading && !page.cut ? <div className="box-b"><ErrorBox error={way.error} onRetry={way.reload} /></div>
              : <iframe key={`${version} ${back}`} title={t('preview.title')} src={way.data === site ? src : 'about:blank'} sandbox="allow-scripts" loading="lazy" referrerPolicy="no-referrer" style={{ width, height: Math.round(at.h / scale), transform: `scale(${scale})` }} />}
        </div>
      </div>
    </div>
  );
}
