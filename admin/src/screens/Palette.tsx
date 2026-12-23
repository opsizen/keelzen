// Command palette (Ctrl+K): jump to screens, pages and sections of the current site. Arrow keys + Enter, Esc closes.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { go, href, siteHref } from '../lib/router';
import { useT } from '../i18n';
import { Icon } from '../ui/kit';
import { navItems } from '../lib/nav';
import type { ItemType, PageSummary } from './shared';

interface Item { key: string; label: string; hint: string; icon: string; to: string }

export default function Palette({ site, types, onClose }: { site?: string; types?: ItemType[]; onClose: () => void }) {
  const t = useT();
  const s = useSession();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { try { d.showModal(); } catch { d.setAttribute('open', ''); } }
    input.current?.focus();
    if (site && s.can('pages.list')) api.call<{ pages: PageSummary[] }>('pages.list', {}, site).then((r) => setPages(r.pages), () => undefined);
  }, [site, s]);
  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    if (!s.me.site && s.can('site.list')) out.push({ key: 'sites', label: t('nav.sites'), hint: t('palette.screen'), icon: 'sites', to: href('sites') });
    if (site) {
      for (const n of navItems(s.can, types)) out.push({ key: 'nav:' + n.id, label: t('nav.' + (n.id || 'dashboard')), hint: t('palette.screen'), icon: n.icon, to: siteHref(site, n.id) });
      for (const p of pages) {
        out.push({ key: 'page:' + p.id, label: p.title, hint: `${p.locale.toUpperCase()} · ${p.path ?? p.id}`, icon: 'page', to: siteHref(site, 'pages', p.id) });
        for (const sid of p.sections) out.push({ key: `sec:${p.id}:${sid}`, label: sid, hint: `${t('palette.section')} · ${p.title}`, icon: 'code', to: siteHref(site, 'pages', p.id, 'sections', sid) });
      }
    }
    const needle = q.trim().toLowerCase();
    return needle ? out.filter((x) => (x.label + ' ' + x.hint).toLowerCase().includes(needle)).slice(0, 50) : out.slice(0, 50);
  }, [q, pages, site, types, s, t]);
  useEffect(() => setSel(0), [q]);
  const pick = (it?: Item) => { if (it) { go(it.to); onClose(); } };
  return (
    <dialog ref={ref} className="modal palette" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-label={t('palette.open')}>
      <div className="pal-in">
        <Icon name="search" />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('palette.placeholder')} aria-label={t('palette.placeholder')} role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={items[sel] ? 'pal-' + sel : undefined}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((x) => Math.min(items.length - 1, x + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); pick(items[sel]); }
          }} />
        <kbd>Esc</kbd>
      </div>
      <ul id="pal-list" role="listbox" className="pal-list">
        {items.length === 0 && <li className="sub pad">{t('palette.none')}</li>}
        {items.map((it, i) => (
          <li key={it.key} id={'pal-' + i} role="option" aria-selected={i === sel} className={i === sel ? 'on' : ''} onMouseEnter={() => setSel(i)} onClick={() => pick(it)}>
            <Icon name={it.icon} size={16} /><span className="grow ellipsis">{it.label}</span><span className="sub ellipsis">{it.hint}</span>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
