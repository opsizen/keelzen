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

/** Content-hashed URL of SITE_JS (cached for a year, immutable); the old fixed URL still answers for pages cached earlier. */
export const SITE_JS_PATH = `/_kz/js/site.${sha256Hex(SITE_JS).slice(0, 12)}.js`;
export const LEGACY_SITE_JS_PATH = '/_kz/site.js';
