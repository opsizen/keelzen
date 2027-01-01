// Address of a link, with the pages of the site as suggestions, and with a product the page where buyers get their downloads again.
import { useId } from 'react';
import { downloadLinks, readDownloads } from '../lib/downloads';
import { useSite } from '../lib/session';
import type { PageSummary } from '../screens/shared';
import { useLoad } from './kit';

export interface SitePath { path: string; title: string }

export function useSitePaths(): SitePath[] {
  const site = useSite();
  return useLoad(async () => {
    const [{ pages }, downloads] = await Promise.all([site.call<{ pages: PageSummary[] }>('pages.list'), readDownloads(site)]);
    const all = pages.flatMap((p): SitePath[] => (p.path && !p.notFound ? [{ path: p.path, title: p.title }] : []));
    return [...all, ...downloadLinks(site.info, downloads, (path) => all.some((x) => x.path === path))];
  }, [site.slug, !!site.info?.products]).data ?? [];
}

export function LinkInput({ value, onChange, paths, ...rest }: { value: string; onChange: (v: string) => void; paths: SitePath[] } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  const id = useId();
  return (
    <>
      <input {...rest} className="inp mono" list={id} value={value} placeholder="/contact, https://…" onChange={(e) => onChange(e.target.value)} />
      <datalist id={id}>{paths.map((p) => <option key={p.path} value={p.path}>{p.title}</option>)}</datalist>
    </>
  );
}
