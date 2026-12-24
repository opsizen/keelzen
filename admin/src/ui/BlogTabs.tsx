// The parts of a blog, on top of each of them: articles, categories, authors.
import { siteHref } from '../lib/router';
import { useSite } from '../lib/session';
import { useT } from '../i18n';
import type { ItemType } from '../screens/shared';

export function BlogTabs({ on }: { on: string }) {
  const t = useT();
  const { slug, types = [] } = useSite();
  const parts = types.filter((x) => x.kind).sort((a, b) => (a.kind === 'article' ? 0 : 1) - (b.kind === 'article' ? 0 : 1));
  // The types that blog.setup makes have their names in the language of the person; two of a kind have the names that somebody gave them.
  const name = (x: ItemType) => (parts.filter((y) => y.kind === x.kind).length > 1 ? x.name : t('blog.tab.' + x.kind));
  if (parts.length < 2) return null;
  return <nav className="tabs" aria-label={t('nav.blog')}>{parts.map((x) => <a key={x.id} className={x.id === on ? 'on' : ''} aria-current={x.id === on ? 'page' : undefined} href={x.kind === 'article' ? siteHref(slug, 'blog') + `?type=${x.id}` : siteHref(slug, 'items', x.id)}>{name(x)}</a>)}</nav>;
}
