// What a preview has in place of a frame, like a video or a map of another website. In a preview such a page runs without the storage of the browser
// (PREVIEW_SANDBOX in http/site-files.ts), and most stay black then, as if they were broken. The published page has the frame itself.
import { onPage as t } from '../i18n/index.js';
import { escAttr, escHtml } from './util.js';

/** Its look, for the stylesheet of the page. The size is the one that the tag of the frame has, and gives way to every rule as that does. */
export const FRAME_CSS = ':where(kz-frame){display:block;overflow:hidden;width:var(--kz-frame-width,300px);height:var(--kz-frame-height,150px);border-radius:inherit}'
  + 'kz-frame>span{box-sizing:border-box;display:grid;place-content:safe center;justify-items:center;height:100%;padding:.75rem 1.25rem;border:1px solid var(--kz-border);border-radius:inherit;background:var(--kz-surface-alt);color:var(--kz-muted);font-size:var(--kz-fs-s);line-height:1.4;text-align:center}'
  + 'kz-frame b{color:var(--kz-ink)}kz-frame a{padding:.6rem;color:var(--kz-accent-text)}';
/** A stylesheet in which the rules for frames hold for what stands in their place, with the same weight. A class or a file can have that name too. */
export const cssForFrames = (css: string): string => css.replace(/iframe(?![\w-])/gi, (name, at: number) => (/(?:[\w.#-]|[^*]\/)$/.test(css.slice(Math.max(0, at - 2), at)) ? name : ':is(iframe,kz-frame)'));

/**
 * `attrs`: those in the tag of the frame. `alone`: the address that shows it by itself, for a preview that is no frame itself; the link opens it in the same
 * tab, because a new one would have the limits of the preview too. '' for a frame without a page.
 */
export function frameNote(attrs: Record<string, string>, locale: string, alone?: string): string {
  const src = (attrs.src ?? '').trim(), host = /^(?:https?:)?\/\/(?:www\.)?([^/?#]+)/i.exec(src)?.[1];
  if (!host && !src.startsWith('/')) return '';
  const size = ['width', 'height'].map((name) => { const [, n, unit] = /^\s*(\d+(?:\.\d+)?)(%?)/.exec(attrs[name] ?? '') ?? []; return n ? `--kz-frame-${name}:${n}${unit || 'px'};` : ''; });
  const tag = Object.entries({ ...attrs, style: size.join('') + (attrs.style ?? '') }).map(([name, value]) => ` ${name}="${escAttr(value)}"`);
  return `<kz-frame${tag.join('')}><span>${attrs.title ? `<b>${escHtml(attrs.title)}</b>` : ''}<span>${escHtml(t(locale, 'frame', { host: host ?? src }))}</span>${alone ? `<a href="${escAttr(alone)}">${escHtml(t(locale, 'frame_open'))}</a>` : ''}</span></kz-frame>`;
}
