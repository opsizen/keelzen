// How a page looks in the results of a search engine.
import { domainOf } from '../lib/address';
import { cut, TEXT_MAX, TITLE_MAX } from '../lib/seo';
import { useSite } from '../lib/session';
import './Serp.css';

export function Serp({ path, title, text }: { path: string; title: string; text: string }) {
  const site = useSite();
  const at = [domainOf(site.info) ?? location.host, ...path.split('/').filter(Boolean)].join(' › ');
  return <div className="found"><small>{at}</small><b>{cut(title, TITLE_MAX)}</b><p>{cut(text, TEXT_MAX)}</p></div>;
}
