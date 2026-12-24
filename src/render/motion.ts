// Prepares the elements that a page moves with data-kz-* attributes (core/motion.ts has the CSS). It works on the finished content of
// the page, so it does not matter whether an element stands in a section, a component or the card of a list.
import { childEls, getAttr, parse } from '../core/html/ops.js';
import { IN_KINDS, SCROLL_KINDS } from '../core/motion.js';
import { escAttr } from '../core/util.js';
import type { RenderCtx } from './expand.js';

type Node = any;
type Plan = Map<Node, { attrs: Record<string, string>; style: string[]; cls: string[] }>;
const ATTR = /^data-kz-(?:in|in-children|delay|scroll|pin|step)$/;
const MAX_DELAY = 5000;
/** Later parts of a long group enter together with this one: nobody should wait for the end of a row. */
const MAX_TURN = 8;
/** The lines of a drawing. */
const LINES = new Set(['path', 'line', 'polyline', 'polygon', 'circle', 'ellipse', 'rect']);

/** The motion attributes of a render tag go to the element that takes its place. */
export function carryMotion(el: Node, html: string): string {
  if (!String(el.tagName).startsWith('kz-')) return html;
  const own = (el.attrs ?? []).filter((a: { name: string }) => ATTR.test(a.name)).map((a: { name: string; value: string }) => ` ${a.name}="${escAttr(a.value)}"`).join('');
  return own ? html.replace(/^<[a-z][\w-]*/i, (tag) => tag + own) : html;
}

/** "300", "300ms" or "0.3s" in milliseconds; undefined when it is no time. */
function delayOf(value: string): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(ms|s)?\s*$/.exec(value);
  return m ? Math.round(Number(m[1]) * (m[2] === 's' ? 1000 : 1)) : undefined;
}

export function motionHtml(ctx: RenderCtx, html: string): string {
  if (!/\sdata-kz-(?:in|scroll|pin)\b/.test(html)) return html;
  const root = parse(html);
  const plan: Plan = new Map();
  const change = (el: Node) => plan.get(el) ?? plan.set(el, { attrs: {}, style: [], cls: [] }).get(el)!;
  const warn = (code: string, message: string) => { ctx.warnings.push({ code, message }); };
  const known = (el: Node, attr: string, kinds: readonly string[], empty?: string): string | undefined => {
    const v = getAttr(el, attr);
    if (v === undefined) return undefined;
    const kind = v.trim() || empty;
    if (kind && kinds.includes(kind)) return kind;
    warn('motion_unknown', `${attr}="${v}" on <${el.tagName}> is not known: ${kinds.join(', ')}.`);
    return undefined;
  };
  const first = childEls(root).find((x: Node) => x.tagName === 'section');

  const enter = (el: Node, kind: string, delay: number, turn: number | undefined, inFirst: boolean) => {
    const c = change(el);
    c.attrs['data-kz-in'] = kind;
    if (delay) c.style.push(`--kz-d:${delay}ms`);
    if (turn !== undefined) c.style.push(`--kz-i:${Math.min(turn, MAX_TURN)}`);
    if (inFirst) c.cls.push('kz-seen');
    if (kind !== 'draw') return;
    const lines = (n: Node) => {
      for (const x of childEls(n)) {
        // A dashed line would lose its dashes, and one with a length of its own is not one long.
        if (LINES.has(x.tagName) && !(x.attrs ?? []).some((a: { name: string }) => /^(?:pathlength|stroke-dasharray)$/i.test(a.name))) change(x).attrs.pathLength = '1';
        else lines(x);
      }
    };
    lines({ childNodes: [el] });
  };

  const scene = (el: Node) => {
    const steps: Node[] = [];
    const collect = (n: Node) => {
      for (const x of childEls(n)) {
        if (getAttr(x, 'data-kz-step') !== undefined) steps.push(x);
        else if (getAttr(x, 'data-kz-pin') === undefined) collect(x);
      }
    };
    collect(el);
    if (childEls(el).length !== 1) warn('motion_pin', `The scene <${el.tagName} data-kz-pin> has ${childEls(el).length} children: it needs exactly one, which stays on the screen.`);
    if (steps.length === 1 || new Set(steps.map((s) => s.parentNode)).size > 1) warn('motion_pin', `The scene <${el.tagName} data-kz-pin> needs two or more steps (data-kz-step) that are children of one element.`);
    change(el).style.push(`--kz-n:${steps.length || 2}`);
    steps.forEach((s, i) => {
      const c = change(s);
      c.style.push(`--kz-s:${i}`, ...(i === 0 ? ['--kz-a:9'] : []), ...(i === steps.length - 1 ? ['--kz-z:9'] : []));
      c.cls.push('kz-active'); // all of them, until site.js knows which one it is
    });
  };

  const visit = (n: Node, inFirst: boolean) => {
    for (const el of childEls(n)) {
      const inside = inFirst || el === first;
      const group = getAttr(el, 'data-kz-in-children');
      const own = known(el, 'data-kz-in', IN_KINDS, 'up');
      const scroll = known(el, 'data-kz-scroll', SCROLL_KINDS);
      const wait = getAttr(el, 'data-kz-delay');
      const asked = wait === undefined ? 0 : delayOf(wait);
      if (asked === undefined || asked > MAX_DELAY) warn('motion_unknown', `data-kz-delay="${wait}" on <${el.tagName}> is no time from 0 to ${MAX_DELAY} milliseconds, like "200".`);
      const delay = Math.min(asked ?? 0, MAX_DELAY);
      if (group !== undefined) {
        // The kind stands in either attribute. The group itself stays where it is, only its parts move.
        const kind = (group.trim() ? known(el, 'data-kz-in-children', IN_KINDS) : own) ?? 'up';
        if (own) change(el).attrs['data-kz-in'] = '';
        let parts = childEls(el);
        while (parts.length === 1 && childEls(parts[0]).length > 1 && getAttr(parts[0], 'data-kz-in') === undefined) parts = childEls(parts[0]); // the box of a list
        parts.filter((x: Node) => x.tagName !== 'template' && getAttr(x, 'data-kz-in') === undefined && getAttr(x, 'data-kz-scroll') === undefined)
          .forEach((x: Node, i: number) => enter(x, kind, delay, i, inside));
      } else if (own && scroll) {
        warn('motion_twice', `<${el.tagName}> has data-kz-in and data-kz-scroll: only the second one works.`);
        change(el).attrs['data-kz-in'] = '';
      } else if (own) enter(el, own, delay, undefined, inside);
      if (getAttr(el, 'data-kz-pin') !== undefined) scene(el);
      visit(el, inside);
    }
  };
  visit(root, false);
  return applyPlan(html, plan);
}

/** Write the changed attributes into the source and leave every other byte alone. An attribute with the value "" is taken out. */
function applyPlan(html: string, plan: Plan): string {
  const edits: { start: number; end: number; text: string }[] = [];
  for (const [el, { attrs, style, cls }] of plan) {
    const loc = el.sourceCodeLocation;
    if (!loc) continue;
    const all = { ...attrs };
    const has = (name: string) => getAttr(el, name)?.trim();
    if (style.length) all.style = [has('style')?.replace(/;+$/, ''), ...style].filter(Boolean).join(';');
    if (cls.length) all.class = [has('class'), ...cls].filter(Boolean).join(' ');
    const tag = loc.startTag ?? loc;
    const at = tag.startOffset + 1 + String(el.tagName).length;
    for (const [name, value] of Object.entries(all)) {
      const old = tag.attrs?.[name] ?? loc.attrs?.[name];
      const text = value === '' ? '' : `${name}="${escAttr(value)}"`;
      if (old) edits.push({ start: old.startOffset, end: old.endOffset, text });
      else if (text) edits.push({ start: at, end: at, text: ' ' + text });
    }
  }
  let out = '';
  let pos = 0;
  for (const e of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
    out += html.slice(pos, e.start) + e.text;
    pos = e.end;
  }
  return out + html.slice(pos);
}
