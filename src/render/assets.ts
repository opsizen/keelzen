// Platform assets served under /_kz/: the tiny progressive-enhancement script (deferred, never render-blocking).
// Pages work without it: forms post and redirect back to #kz-sent-<form> (CSS :target shows the success text); the menu is a <details> element.
// Forms: fetch submit with inline field errors (text goes into reserved slots, so nothing moves), and booking limits —
// date min/max and the time slots of the chosen day, computed in the business time zone (data-kz-booking).
// Wide tables (.kz-table-wrap): the box is a stop of the Tab key only while there is something to scroll; without JS it always is one.
// Videos and motion: motion-js.ts.
// Sub-items of the header: they open without it; it tells screen readers whether they are open and lets Escape close them.
// Tabs (<kz-tabs>): switching a tab keeps the scroll position and marks the chip aria-current; the CSS works without it.
import { sha256Hex } from '../core/sha256.js';
import { MOTION_JS, VIDEO_JS } from './motion-js.js';
import { SEARCH_JS } from './search-js.js';


export const SITE_JS = `(()=>{
const now=Date.now();
for(const el of document.querySelectorAll('[data-until]')){if(Date.parse(el.dataset.until)<=now)el.hidden=true}
const zf={};
const zoned=(ms,tz)=>{const f=zf[tz]||(zf[tz]=new Intl.DateTimeFormat('en-US',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));const p={};for(const x of f.formatToParts(new Date(ms)))p[x.type]=x.value;return{date:p.year+'-'+p.month+'-'+p.day,min:(+p.hour%24)*60+ +p.minute}};
const addDays=(d,n)=>{const t=new Date(d+'T00:00:00Z');t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10)};
const dow=d=>new Date(d+'T00:00:00Z').getUTCDay();
const mins=s=>{const a=s.split(':');return +a[0]*60+ +a[1]};
function booking(f){
let c;try{c=JSON.parse(f.dataset.kzBooking||'')}catch{return()=>{}}
const date=f.querySelector('input[type=date]'),time=f.querySelector('select[data-kz-slots]');
const run=()=>{
const n=Date.now(),today=zoned(n,c.tz).date,first=zoned(n+(c.lead||0)*60000,c.tz);
if(date){date.min=first.date;if(c.days)date.max=addDays(today,c.days);
const v=date.value;date.setCustomValidity(v&&c.hours.length&&!c.hours.some(h=>h[0]===dow(v))?c.closed:'')}
if(time){const v=date&&date.value;const rows=v?c.hours.filter(h=>h[0]===dow(v)):c.hours;let any=false;
for(const o of time.options){if(!o.value)continue;const t=mins(o.value);
const ok=rows.some(h=>t>=mins(h[1])&&t<mins(h[2]))&&!(v&&v<first.date)&&!(v===first.date&&t<first.min);
o.disabled=!ok;o.hidden=!ok;if(ok)any=true}
const s=time.options[time.selectedIndex];if(s&&s.disabled)time.value='';
time.options[0].textContent=v&&!any?c.none:(time.dataset.ph||(time.dataset.ph=time.options[0].textContent))}
};
if(date)date.addEventListener('change',run);run();return run;
}
const errSlot=(f,k)=>{for(const e of f.querySelectorAll('[data-err-for]'))if(e.dataset.errFor===k)return e};
const ctl=(f,k)=>{const e=f.elements.namedItem(k);return e&&!e.tagName&&e.length?e[0]:e};
for(const f of document.querySelectorAll('form[data-kz-form]')){
const refresh=f.dataset.kzBooking?booking(f):()=>{};
const msg=f.querySelector('.kz-form-msg[data-ok]'),btn=f.querySelector('button[type=submit]');
const say=(cls,text)=>{if(msg){msg.className='kz-form-msg'+(cls?' '+cls:'');msg.textContent=text||''}};
const clear=k=>{const e=errSlot(f,k);if(e)e.textContent='';const c=ctl(f,k);if(c&&c.removeAttribute)c.removeAttribute('aria-invalid')};
f.addEventListener('input',e=>{if(e.target&&e.target.name)clear(e.target.name)});
f.addEventListener('submit',async e=>{
e.preventDefault();
for(const g of f.querySelectorAll('fieldset[data-kz-required]')){if(!g.querySelector('input:checked')){const k=g.querySelector('input').name,s=errSlot(f,k);if(s)s.textContent=msg?msg.dataset.fix:'';const c=ctl(f,k);if(c){c.setAttribute('aria-invalid','true');c.focus()}return}}
for(const s of f.querySelectorAll('[data-err-for]'))clear(s.dataset.errFor);
say('',msg&&msg.dataset.sending);if(btn)btn.disabled=true;f.setAttribute('aria-busy','true');
try{
const r=await fetch(f.action,{method:'POST',headers:{'Accept':'application/json'},body:new URLSearchParams(new FormData(f))});
const j=await r.json().catch(()=>({}));
if(r.ok&&j.ok){f.reset();refresh();say('ok',msg&&msg.dataset.ok)}
else{const fe=(j.error&&j.error.fields)||{};let first=null;
for(const k in fe){const s=errSlot(f,k);if(s){s.textContent=fe[k];s.title=fe[k]}const c=ctl(f,k);if(c&&c.setAttribute){c.setAttribute('aria-invalid','true');first=first||c}}
say('err',(j.error&&j.error.message)||(msg&&msg.dataset.err));if(first)first.focus()}
}catch{say('err',msg&&msg.dataset.err)}
if(btn)btn.disabled=false;f.removeAttribute('aria-busy');
});
}
document.addEventListener('click',(e)=>{const a=e.target.closest&&e.target.closest('.kzh-menu a[href]');if(a){const d=a.closest('details');if(d)d.open=false}});
const subs=[...document.querySelectorAll('.kzh-nav>.kzh-sub')].map(li=>{
const a=li.firstElementChild,ul=a.nextElementSibling;
let over=li.matches(':hover'),inside=li.matches(':focus-within'),shut=false;
const draw=()=>{ul.style.display=shut?'none':'';a.setAttribute('aria-expanded',String(!shut&&(over||inside)))};
const on=(n,f)=>li.addEventListener(n,e=>{f(e);draw()});
on('mouseenter',()=>{over=true;shut=false});
on('mouseleave',()=>{over=false;if(!inside)shut=false});
on('focusin',()=>{if(!inside){inside=true;shut=false}});
on('focusout',e=>{if(!li.contains(e.relatedTarget)){inside=false;if(!over)shut=false}});
on('keydown',e=>{if(e.target===a&&!a.hasAttribute('href')&&(e.key==='Enter'||e.key===' ')){e.preventDefault();shut=!shut}});
draw();
return()=>{if(shut||!(over||inside))return;if(ul.contains(document.activeElement))a.focus();shut=true;draw()};
});
if(subs.length)document.addEventListener('keydown',e=>{if(e.key==='Escape')for(const close of subs)close()});
const boxes=[...document.querySelectorAll('.kz-table-wrap')];
const fit=new ResizeObserver(()=>{for(const b of boxes)if(b.scrollWidth>b.clientWidth)b.tabIndex=0;else b.removeAttribute('tabindex')});
for(const b of boxes)for(const x of [b,...b.children])fit.observe(x);
const tabs=[...document.querySelectorAll('[data-kz-tabs]')];
const syncTabs=()=>{const h=decodeURIComponent(location.hash.slice(1));for(const t of tabs){const chips=[...t.querySelectorAll('.kz-tab')];let on=chips.find(a=>a.getAttribute('href')==='#'+h);if(!on)on=chips.find(a=>a.dataset.kzTab===(t.dataset.kzDefault==='all'?'all':'1'));for(const a of chips){if(a===on)a.setAttribute('aria-current','true');else a.removeAttribute('aria-current')}}};
for(const t of tabs)t.addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('.kz-tab');if(!a)return;e.preventDefault();const x=scrollX,y=scrollY;location.replace(a.getAttribute('href'));scrollTo(x,y);syncTabs()});
if(tabs.length){addEventListener('hashchange',syncTabs);syncTabs()}
})();
${VIDEO_JS}${MOTION_JS}`;

/**
 * On pages with the contents of a text (.kz-toc): marks the part being read, the last heading that went past the bar at the top, and keeps it in view
 * where the contents scroll; before the first heading they stand at their beginning. The links work without it. Beside the text the contents stand
 * open; it opens them where the CSS cannot. With the button that leads to them (.kz-toc-go): shows it while the text is read and its contents are out
 * of sight, and opens them in the sheet behind it, at the part being read. The sheet closes on a choice, whose heading then has the focus, and on a
 * touch beside it.
 */
const TOC_JS = `for(const nav of document.querySelectorAll('nav.kz-toc')){
const at=a=>document.getElementById(a.getAttribute('href').slice(1)),fold=nav.querySelector('details'),box=nav.querySelector('ol'),links=[...nav.querySelectorAll('a')],parts=links.map(at);
if(!CSS.supports('selector(::details-content)')&&getComputedStyle(nav).position==='sticky')fold.open=true;
const go=nav.id&&document.querySelector('.kz-toc-go'),sheet=go&&go.nextElementSibling,text=parts[parts.length-1]?.parentElement||nav;
let on,wait,copy;
const mark=()=>{wait=0;
if(go)go.toggleAttribute('data-on',nav.getBoundingClientRect().bottom<0&&text.getBoundingClientRect().bottom>innerHeight/2);
const page=document.documentElement,end=scrollY+innerHeight>=page.scrollHeight-2,line=end?innerHeight:(parseFloat(getComputedStyle(page).scrollPaddingTop)||0)+32;
const a=links[parts.findLastIndex(x=>x&&x.getBoundingClientRect().top<=line)];
if(a===on)return;
if(on)on.removeAttribute('aria-current');
on=a;if(!a){box.scrollTop=0;return}
a.setAttribute('aria-current','true');
const r=a.getBoundingClientRect(),b=box.getBoundingClientRect();
if(r.top<b.top||r.bottom>b.bottom-20)box.scrollTop+=r.top-b.top-b.height/2;
};
for(const e of ['scroll','resize'])addEventListener(e,()=>{wait=wait||requestAnimationFrame(mark)},{passive:true});
mark();
if(!sheet||!sheet.showModal)continue;
go.addEventListener('click',e=>{e.preventDefault();
if(!copy)sheet.append(copy=box.cloneNode(true));
const all=[...copy.querySelectorAll('a')],here=links.indexOf(on);
all.forEach((a,i)=>{if(i===here)a.setAttribute('aria-current','true');else a.removeAttribute('aria-current')});
sheet.showModal();
if(!matchMedia('(prefers-reduced-motion:reduce)').matches)sheet.animate({translate:['0 3rem','0 0'],opacity:[0,1]},{duration:180,easing:'ease-out'});
const a=all[Math.max(here,0)];
a.scrollIntoView({block:'center'});a.focus({preventScroll:true});
});
sheet.addEventListener('click',e=>{const a=e.target.closest('a');
if(a||e.target===sheet)sheet.close();
if(a&&at(a))at(a).tabIndex=-1;
});
}`;

/** So many times larger than a page shows it the file of a picture has to be. */
export const LARGER = 1.3;
/** A picture that stands smaller than this both ways is a sign in a line or a list. */
const SIGN = 80;
/**
 * On pages with pictures that open large (data-large, zoom.ts): shows the file in the window for it (.kz-large), whole and clear of the button that
 * closes it, but never smaller than the page does: a picture that is taller than the window scrolls. A click on it, or Enter, shows every pixel, once
 * more the whole of it. Closes with its button, Escape and a click beside the picture. The one of the page stands in its place until the file is there.
 * The picture itself is the button, as long as its file is clearly larger than it stands there: asked once for each width of the window, so that a
 * design that draws what opens (.kz-zoom, the class of its <picture>) in another size cannot make it change for ever. Of two pictures, one of them for
 * phones, the one that is shown opens. A link that the text puts around a picture opens what it leads to; when that is the same picture, in another
 * format too, it is a link only where the file shows more. The name is the alt text, or the caption, or the number of the picture and the heading above
 * it. The empty listener is for Safari on a phone, which sends a click only to what listens to it.
 */
const ZOOM_JS = `(()=>{
const box=document.querySelector('.kz-large');
if(!box||!box.showModal)return;
const hold=box.lastElementChild,name=box.getAttribute('aria-label'),heads=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6')],all=new Map();
const words=x=>x?x.textContent.replace(/\\s+/g,' ').trim():'',from=x=>x.srcset||x.src,file=u=>new URL(u,location).pathname,bare=u=>file(u).replace(/\\.\\w+$/,'');
for(const img of new Set([...document.querySelectorAll('[data-large]')].map(x=>x.tagName==='IMG'?x:(x.tagName==='A'?x:x.parentNode).querySelector('img')))){
if(!img)continue;
const a=img.closest('a[data-large]'),el=a||img,to=a&&a.href,pic=img.closest('picture'),own=x=>el.getAttribute(x),n=all.size+1;
const fig=img.closest('figure'),caption=words(fig&&fig.querySelector('figcaption')),place=caption||words(heads.findLast(x=>x.compareDocumentPosition(img)&4));
const label=img.alt||[a,img].some(x=>x&&['aria-label','aria-labelledby','title'].some(y=>x.getAttribute(y)))?own('aria-label')
:caption&&fig.querySelectorAll('img').length<2?caption:place?box.dataset.name.replace(/\\{(n|name)\\}/g,(_,x)=>x==='n'?n:place):hold.getAttribute('aria-label')+' '+n;
const states=[['aria-label',label,own('aria-label')],...a?[['href',own('href'),null]]:[['role','button'],['tabindex','0'],['aria-haspopup','dialog']].map(([x,v])=>[x,v,own(x)])];
const shown=()=>pic&&[...pic.children].find(x=>x.media&&!x.type&&matchMedia(x.media).matches)||img;
const it={img,pic,to,shown,on:false,size:()=>(a||shown()).dataset.large,title:img.alt||place||name};
all.set(el,it);
let at;
new ResizeObserver(([{contentRect:r}])=>{
if(!r.width||at===innerWidth)return;
at=innerWidth;
const s=shown(),[w,h]=(it.size()||'0 0').split(' '),more=Math.max(w/r.width,h/r.height)>=${LARGER};
const same=a&&(file(to)===file(from(s))||bare(to)===bare(from(s))&&it.size()===s.getAttribute('width')+' '+s.getAttribute('height'));
it.on=a?more||!same:more&&Math.max(r.width,r.height)>=${SIGN};
(a||pic||img).classList.toggle('kz-zoom',it.on);
for(const [x,yes,no] of states){const v=it.on?yes:no;if(v===null)el.removeAttribute(x);else el.setAttribute(x,v)}
}).observe(img);
if(a)continue;
img.addEventListener('click',()=>{});
img.addEventListener('keydown',e=>{if(it.on&&!e.repeat&&(e.key==='Enter'||e.key===' ')){e.preventDefault();img.click()}});
}
let img,w,h,least,full;
const draw=()=>{
const gap=innerWidth<768?0:48,fit=(x,y)=>Math.min(1,(innerWidth-x)/w,(innerHeight-y)/h),whole=Math.max(fit(gap,128),fit(128,gap)),k=full?1:w*whole<least?Math.min(1,(innerWidth-gap)/w):whole;
img.style.width=img.sizes=w*k+'px';
hold.disabled=!full&&k>.9;hold.setAttribute('aria-pressed',String(full));
};
document.addEventListener('click',e=>{
const it=e.target.closest&&all.get(e.target.closest('a[data-large]')||e.target);
if(!it||!it.on||!it.size()||e.defaultPrevented||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
e.preventDefault();
const {img:small,pic,to}=it,s=it.shown();
[w,h]=it.size().split(' ').map(Number);
least=small.getBoundingClientRect().width;full=false;
img=new Image(w,h);img.alt=small.alt;
img.style.background='0 0/100% 100% url("'+small.currentSrc+'")';
img.onload=()=>{img.style.background=''};
draw();
const own=pic&&[...pic.children].find(x=>x.type==='image/webp'&&x.media===(s.media||''));
if(own&&(!to||file(to)===file(from(s))))img.srcset=own.srcset;
img.src=to||from(s);
hold.replaceChildren(img);
box.setAttribute('aria-label',it.title);
box.showModal();
box.scrollTo(0,0);
});
hold.addEventListener('click',e=>{
const r=img.getBoundingClientRect(),[x,y]=e.detail?[e.clientX,e.clientY]:[innerWidth/2,innerHeight/2],px=(x-r.left)/r.width,py=(y-r.top)/r.height;
full=!full;draw();
box.scrollTo(px*img.offsetWidth-x,py*img.offsetHeight-y);
});
box.addEventListener('click',e=>{if(e.target===box)box.close()});
box.addEventListener('close',()=>hold.replaceChildren());
addEventListener('resize',()=>{if(box.open)draw()});
})();`;

/** Content-hashed URLs (cached for a year, immutable); the old fixed URL of SITE_JS still answers for pages cached earlier. */
const jsPath = (name: string, js: string) => `/_kz/js/${name}.${sha256Hex(js).slice(0, 12)}.js`;
export const SITE_JS_PATH = jsPath('site', SITE_JS), TOC_JS_PATH = jsPath('toc', TOC_JS), ZOOM_JS_PATH = jsPath('zoom', ZOOM_JS), SEARCH_JS_PATH = jsPath('search', SEARCH_JS);
export const LEGACY_SITE_JS_PATH = '/_kz/site.js';
/** Every script by its address. */
export const PLATFORM_JS: Record<string, string> = { [SITE_JS_PATH]: SITE_JS, [TOC_JS_PATH]: TOC_JS, [ZOOM_JS_PATH]: ZOOM_JS, [SEARCH_JS_PATH]: SEARCH_JS, [LEGACY_SITE_JS_PATH]: SITE_JS };
