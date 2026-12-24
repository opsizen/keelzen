// Motion that a page declares with data-kz-* attributes: the values, the tokens behind them and the CSS. Only pages that use an
// attribute get its CSS (motionCss). render/motion.ts prepares the elements, render/motion-js.ts has the part of site.js.
//
// Nothing is ever hidden for good:
// - Every rule that moves or hides stands in STAGE: a screen, a running script, no wish for reduced motion. Print, readers
//   without JavaScript and old browsers get the finished page.
// - What waits for its entrance is held at opacity 0 by an animation of three seconds (kz-wait), not by a declaration. site.js stops
//   that clock and lets each element enter when it is seen; when site.js never comes, the time runs out and everything is there.
// - The first section enters by CSS alone, at the first paint, so that the start of a page does not wait for a script.
// - Around the target of a link (:target) nothing waits: who jumps to a place finds its content.

export const IN_KINDS = ['up', 'down', 'left', 'right', 'fade', 'scale', 'blur', 'draw'] as const;
export const SCROLL_KINDS = ['parallax', 'fade-out', 'scale', 'progress'] as const;

/** Defaults of tokens.motion: short, small, and at rest without a bounce. ms, px, a CSS easing, ms between the parts of a group. */
export const MOTION = { duration: 600, distance: 20, ease: 'cubic-bezier(.2,.65,.3,1)', stagger: 70 };
export type Motion = typeof MOTION;
/** Easings that a stylesheet can take: a word or a curve, nothing that would end the rule. */
export const EASE = /^(?:linear|ease|ease-in|ease-out|ease-in-out|cubic-bezier\(\s*[\d.]+\s*,\s*-?[\d.]+\s*,\s*[\d.]+\s*,\s*-?[\d.]+\s*\))$/;

export function motionVars(m: Partial<Motion> | undefined): string[] {
  const { duration, distance, ease, stagger } = { ...MOTION, ...m };
  return [`--kz-motion-duration:${duration}ms`, `--kz-motion-distance:${distance / 16}rem`, `--kz-motion-ease:${ease}`, `--kz-motion-stagger:${stagger}ms`];
}

const STAGE = '@media screen and (scripting:enabled) and (prefers-reduced-motion:no-preference)';
/** Boxes of the platform that cut off what sticks out. With overflow:hidden they would be the scroller that view() measures. */
const FRAMES = '.kz-media,.kz-cover-bg,.kz-avatar,.kz-gallery>*';
const NEAR = '[data-kz-in]:is(:target,:target *,section:has(:target) *)';

const frame = (from: string) => `from{${from}}`;
const D = 'var(--kz-motion-distance)';
const IN_FRAMES: Record<(typeof IN_KINDS)[number], string> = {
  up: frame(`opacity:0;translate:0 ${D}`), down: frame(`opacity:0;translate:0 calc(${D}*-1)`),
  left: frame(`opacity:0;translate:${D} 0`), right: frame(`opacity:0;translate:calc(${D}*-1) 0`),
  fade: frame('opacity:0'), scale: frame('opacity:0;scale:.95'), blur: frame('opacity:0;filter:blur(.75rem)'),
  draw: `${frame('stroke-dasharray:1;stroke-dashoffset:1;fill-opacity:0')}55%{fill-opacity:0}to{stroke-dasharray:1;stroke-dashoffset:0}`,
};
/** The keyframes have only a beginning, so an element comes to rest as the site's own CSS has it, and :hover works afterwards. */
const inCss = (kinds: string[]) => {
  const enter = (name: string, factor = '') => `${name} calc(var(--kz-motion-duration)${factor}) var(--kz-motion-ease) calc(var(--kz-d) + var(--kz-i)*var(--kz-motion-stagger)) backwards`;
  return `@keyframes kz-wait{from,to{opacity:0}}${['fade', ...kinds.filter((k) => k !== 'fade')].map((k) => `@keyframes kz-${k}{${IN_FRAMES[k as 'up']}}`).join('')}
${STAGE}{@supports selector(:has(*)){
[data-kz-in]{animation:kz-wait 3s}
[data-kz-in]:not([style*="--kz-d"]){--kz-d:0ms}[data-kz-in]:not([style*="--kz-i"]){--kz-i:0}
.kz-js [data-kz-in]{animation-play-state:paused}
${kinds.map((k) => (k === 'draw'
    ? `[data-kz-in=draw].kz-seen{animation:${enter('kz-fade')}}[data-kz-in=draw].kz-seen [pathLength="1"]{animation:${enter('kz-draw', '*2.4')}}`
    : `[data-kz-in=${k}].kz-seen{animation:${enter('kz-' + k)}}`)).join('\n')}
${NEAR},${NEAR} [pathLength]{animation:none}
}}`;
};

/** --kz-p is 1 wherever nothing moves it: a drawing that depends on it is then finished. */
const PROGRESS = '@property --kz-p{syntax:"<number>";inherits:true;initial-value:1}@keyframes kz-progress{from{--kz-p:0}to{--kz-p:1}}';
/** --kz-step-p: the same for one step of a scene, from the moment it takes its turn until the next one does. */
const STEP_PROGRESS = '@property --kz-step-p{syntax:"<number>";inherits:true;initial-value:1}';
/** Browsers without scroll timelines: the same animations stand still, and site.js moves them by their delay (--kz-t from 0 to 1). */
const timeline = (sel: string) => `@supports (animation-timeline:view()){${sel}{animation:1ms linear both;animation-timeline:view()}}
@supports not (animation-timeline:view()){.kz-js ${sel}{animation:1s linear calc(var(--kz-t,0)*-1s) both paused}}`;
const SCROLL: Record<(typeof SCROLL_KINDS)[number], { name: string; frames: string; range: string }> = {
  // In a frame the picture hangs back behind the page, and is a little bigger so that no edge shows. Free elements run ahead of it.
  parallax: { name: 'kz-parallax', frames: '@keyframes kz-parallax{from{translate:0 var(--kz-shift,2rem)}to{translate:0 calc(var(--kz-shift,2rem)*-1)}}', range: 'cover' },
  'fade-out': { name: 'kz-fade-out', frames: '@keyframes kz-fade-out{to{opacity:0}}', range: 'exit 0% exit 90%' },
  scale: { name: 'kz-grow', frames: '@keyframes kz-grow{from{scale:.9}}', range: 'entry 0% cover 40%' },
  progress: { name: 'kz-progress', frames: '', range: 'cover' },
};
const scrollCss = (kinds: string[]) => `${kinds.includes('progress') ? PROGRESS : ''}${kinds.map((k) => SCROLL[k as 'scale'].frames).join('')}
:is(${FRAMES}):has([data-kz-scroll]){overflow:clip}
${STAGE}{
${timeline('[data-kz-scroll]')}
${kinds.map((k) => `[data-kz-scroll=${k}][data-kz-scroll]{animation-name:${SCROLL[k as 'scale'].name};animation-range:${SCROLL[k as 'scale'].range}}`).join('\n')}
${kinds.includes('parallax') ? `:is(${FRAMES}) [data-kz-scroll=parallax]{scale:1.14;--kz-shift:-6%}` : ''}
}`;

/**
 * A scene: as long as its steps, while the one child stays on the screen below the header. Its steps lie in one place and take turns
 * by --kz-p: the old one goes first, then the new one comes, so two texts never stand on each other. In a window that is too low, or
 * when the scene does not fit (kz-flow, set by site.js), everything stands one below the other, as it does without motion, and
 * --kz-step-p is 1 in every step.
 */
const HELD = '[data-kz-pin]:not(.kz-flow)';
const PIN_CSS = `${STEP_PROGRESS}
:where([data-kz-pin]) :where(:has(>[data-kz-step])){display:grid;gap:var(--kz-sp-l)}
@media screen and (min-height:30rem) and (scripting:enabled) and (prefers-reduced-motion:no-preference){@supports selector(:has(*)){
${timeline(HELD)}
${HELD}[data-kz-pin]{animation-name:kz-progress;animation-range:contain;height:calc(100svh + var(--kz-n)*var(--kz-step,65svh));padding-block:0}
:where(${HELD})>*{position:sticky;top:4.5rem;height:calc(100svh - 4.5rem);align-content:safe center}
:where(${HELD}) [data-kz-step]{--kz-x:calc(var(--kz-p)*var(--kz-n) - var(--kz-s));--kz-step-p:clamp(0,var(--kz-x),1);--kz-come:clamp(0,var(--kz-x)*10 + var(--kz-a,0),1);--kz-stay:clamp(0,(1 - var(--kz-x))*10 + var(--kz-z,0),1);grid-area:1/1;opacity:min(var(--kz-come),var(--kz-stay));translate:0 calc((var(--kz-stay) - var(--kz-come))*1.25rem)}
.kz-js :where(${HELD}) [data-kz-step]:not(.kz-active){pointer-events:none}
}}`;

const PAGES = `@media (prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}
::view-transition-old(root),::view-transition-new(root){animation-duration:.35s}
.kzh{view-transition-name:kz-header}`;

const used = (html: string, attr: string, kinds: readonly string[]) => kinds.filter((k) => html.includes(` ${attr}="${k}"`));
const memo = new Map<string, string>();
/** The CSS for the motion in the finished HTML of a page, in front of the site's own; "" for most pages. */
export function motionCss(html: string | undefined, pageTransitions: boolean): string {
  const ins = used(html ?? '', 'data-kz-in', IN_KINDS);
  const scrolls = used(html ?? '', 'data-kz-scroll', SCROLL_KINDS);
  const pin = / data-kz-pin[\s=>]/.test(html ?? '');
  const key = [ins, scrolls, pin, pageTransitions].join('|');
  let css = memo.get(key);
  if (css === undefined) {
    const parts = [ins.length ? inCss(ins) : '', scrolls.length ? scrollCss(scrolls) : '', pin ? (scrolls.includes('progress') ? '' : PROGRESS + '\n') + PIN_CSS : ''].filter(Boolean);
    // An element on its way in from the side must not make the page wider.
    if (parts.length) parts.push('main{overflow-x:clip}');
    if (pageTransitions) parts.push(PAGES);
    css = parts.map((p) => '\n' + p).join('');
    memo.set(key, css);
  }
  return css;
}
