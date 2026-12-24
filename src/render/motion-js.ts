// The parts of site.js (assets.ts) for <kz-video> and for the data-kz-* attributes of core/motion.ts. Each stands alone: an error in one part of
// the script leaves the others at work.

/**
 * Loops: the <video> waits in a <template>. After the page has loaded, and when its place comes near the screen, it goes on top of the
 * poster; it plays only while it is on the screen. A file that breaks off, as when the graphics card cannot decode it, makes room for
 * the next one, and the last one for the poster. So does one without a picture five seconds after it should play, as long as another is
 * there: WebKit takes some WebM files, shows nothing of them and reports no error. With reduced motion or Save-Data it never leaves the template.
 * The button stands beside the content when the video is the ground of a section, where the content would lie on top of it.
 */
export const VIDEO_JS = `(()=>{
const boxes=document.querySelectorAll('[data-kz-video]');if(!boxes.length)return;
const calm=matchMedia('(prefers-reduced-motion:reduce),(prefers-reduced-data:reduce)');
const load=box=>{
const v=box.querySelector('template').content.firstElementChild.cloneNode(true),b=box.querySelector('.kz-video-btn'),name=b.getAttribute('aria-label');
let off=false,here=false,wait;
const go=()=>{clearTimeout(wait);if(off||!here||calm.matches)v.pause();else{v.play().catch(e=>{if(e.name==='NotAllowedError')say(true)});wait=setTimeout(()=>{if(v.readyState<2&&v.children[1])next()},5e3)}};
const next=()=>{for(const s of [...v.children])if(s.src===v.currentSrc)s.remove();if(v.firstElementChild){v.load();go()}else{v.remove();b.remove()}};
const say=x=>{off=x;b.toggleAttribute('data-off',off);b.setAttribute('aria-label',off?b.dataset.play:name);b.hidden=false};
for(const s of v.querySelectorAll('[media]'))if(!matchMedia(s.media).matches)s.remove();
v.muted=true;
v.addEventListener('playing',()=>{v.setAttribute('data-on','');b.hidden=false});
v.addEventListener('error',()=>{v.removeAttribute('data-on');next()});
b.addEventListener('click',e=>{e.preventDefault();say(!off);go()});
const g=box.closest('.kz-cover-bg');if(g)g.parentNode.append(b);
box.append(v);v.load();
new IntersectionObserver(es=>{here=es[es.length-1].isIntersecting;go()}).observe(box);
calm.addEventListener('change',go)};
const start=()=>{if(calm.matches||(navigator.connection||{}).saveData)return;
const io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){io.unobserve(e.target);load(e.target)}},{rootMargin:'50%'});
for(const b of boxes)io.observe(b)};
if(document.readyState==='complete')start();else addEventListener('load',start);
})();
`;

/**
 * Entrances (data-kz-in): an element enters when its upper edge is a little inside the screen, those of a group that come together
 * one after the other. At the end of the page nothing waits, because what stands there cannot come further up. Scenes (data-kz-pin): marks the current
 * step, and brings a step on the screen when a link or the Tab key leads into it. Whether a scene fits is measured with its steps in their place, not
 * where they wait for their turn; one that runs like the rest of the page becomes a scene again only below the screen, because the page then
 * grows by several windows. Browsers without scroll timelines: --kz-t.
 * All of it measures the window as view() does, without the scroll-padding (`pad`) that the page keeps for its header.
 */
export const MOTION_JS = `(()=>{
const $=s=>[...document.querySelectorAll(s)],root=document.documentElement;
let ins=$('[data-kz-in]:not(.kz-seen)');
const pins=$('[data-kz-pin]'),moves=CSS.supports('animation-timeline:view()')?[]:$('[data-kz-scroll],[data-kz-pin]');
if(!ins.length&&!pins.length&&!moves.length)return;
root.classList.add('kz-js');
const clamp=x=>Math.max(0,Math.min(1,x));
const show=(el,enter,turns)=>{io.unobserve(el);ins=ins.filter(x=>x!==el);
if(!enter||el.matches(':target,:target *,section:has(:target) *'))return el.removeAttribute('data-kz-in');
if(el.style.getPropertyValue('--kz-i')){const i=turns.get(el.parentNode)||0;turns.set(el.parentNode,i+1);el.style.setProperty('--kz-i',Math.min(i,8))}
el.classList.add('kz-seen')};
const io=new IntersectionObserver(es=>{const turns=new Map();for(const e of es)if(e.isIntersecting||e.boundingClientRect.top<=0)show(e.target,e.isIntersecting,turns)},{rootMargin:'0px 0px -8%'});
if(performance.now()>3e3)for(const el of ins)el.removeAttribute('data-kz-in');else for(const el of ins)io.observe(el);
const scenes=pins.map(el=>({el,box:el.firstElementChild,steps:[...el.querySelectorAll('[data-kz-step]')]}));
let at=[],wait=0,pad=0;
const tick=()=>{wait=0;const y=scrollY,h=innerHeight;
moves.forEach((el,i)=>el.style.setProperty('--kz-t',clamp((y-at[i][0])/at[i][1])));
for(const {el,held,steps} of scenes){const r=el.getBoundingClientRect(),n=steps.length,i=Math.min(n-1,Math.floor(clamp((pad-r.top)/(r.height-h+pad))*n));steps.forEach((s,k)=>s.classList.toggle('kz-active',!held||k===i))}
if(ins.length&&y+h>=root.scrollHeight-4){const turns=new Map();for(const el of ins)if(el.getBoundingClientRect().top<h)show(el,true,turns)}};
const measure=()=>{pad=parseFloat(getComputedStyle(root).scrollPaddingTop)||0;const h=innerHeight,v=h-pad;
for(const s of scenes){const c=s.el.classList,pos=()=>s.held=!!s.box&&getComputedStyle(s.box).position==='sticky',rest=v=>s.steps.forEach(x=>x.style.translate=v);
if(c.contains('kz-flow')&&s.el.getBoundingClientRect().top<h)continue;
c.remove('kz-flow');rest('none');if(pos()&&s.box.scrollHeight>s.box.clientHeight+1){c.add('kz-flow');pos()}rest('')}
for(const el of moves)el.style.animation='none';
at=moves.map(el=>{const r=el.getBoundingClientRect(),y=r.top+scrollY,H=r.height,k=el.dataset.kzScroll;
return'kzPin'in el.dataset?[y-pad,H-v||1]:k==='fade-out'?[y-pad+Math.max(0,H-v),.9*Math.min(H,v)]:[y-h,(k==='scale'?.4:1)*(H+v)]});
for(const el of moves)el.style.animation='';
tick()};
const reach=t=>{for(const {el,held,steps} of scenes){const i=steps.findIndex(s=>s.contains(t));if(i>=0&&held&&!steps[i].classList.contains('kz-active'))scrollTo(0,el.getBoundingClientRect().top+scrollY-pad+(i+.5)/steps.length*(el.offsetHeight-innerHeight+pad))}};
const target=()=>{const t=document.querySelector(':target');if(t)reach(t)};
measure();target();
new ResizeObserver(measure).observe(document.body);
addEventListener('scroll',()=>{wait=wait||requestAnimationFrame(tick)},{passive:true});
addEventListener('load',target);addEventListener('hashchange',target);
document.addEventListener('focusin',e=>reach(e.target));
})();
`;
