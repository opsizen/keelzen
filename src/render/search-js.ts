// The script of the search (search.ts): it comes only with a page that shows results, and asks for the index (search-index.ts) when somebody goes into
// the field, or at once with ?q= in the address.
import { PLAIN } from '../core/util.js';

/** For a regular expression: the letters of the scripts that put no space between words, and those among them that spell foreign words. */
export const KANA = String.raw`\p{Script=Katakana}ー`;
export const DENSE = String.raw`\p{Script=Han}\p{Script=Hiragana}${KANA}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}`;

/**
 * What finds, without the page around it. A word is found by its beginning, without regard to capitals, accents and full width; in Chinese,
 * Japanese or Thai a part is found anywhere, and what is typed without a space comes apart into words, but for a word in hiragana or katakana.
 * Every word must be there. Of a large website the index leaves out what weighs most: of a word that is on more than a quarter of the pages it can know only
 * whether it is in what it shows of a page, and of others only the pages that they tell most about. Where no page has all such words there, those with the most
 * of them do; in a question (below) one of the others is missing like any word. One that is on more than half of the pages, or a single letter, may be missing;
 * if all are such words, half of them must be there. partly(): whether the index knows only some of the pages with these words, 1, or that of each of them, 2;
 * then nobody is told a number as if it were all, or that there is nothing.
 * Before go the pages that have the words in the title, then in the headings, then in the rest; among these those that have them as they were
 * typed: side by side, then anywhere, both with their accents, then side by side without; then the order of the index, which is newest first.
 * Four words or more are a question, and nobody asks in the words of an article. So the pages that fit best go before those: a word counts the more the
 * fewer pages have it, in the title most and in the text least, and two that stand side by side as they were typed count again. A page needs two fifths of
 * all that, and three fifths of what the best one has. A word that no page has counts a little, so that a question about something else finds little or nothing;
 * where it has five letters or more, those of the website that differ from it by one letter are looked for in its place. On a website of few pages their number
 * tells little about a word: "often" is on fewer than what the question is about. But titles name subjects. So a word that no title has counts a quarter there when
 * a title has another one of the question, more from 75 pages on, and in full from 300 on.
 * meant(): what somebody meant whose question has one word that no page has: the question with each word of the website that differs from it by one
 * letter (another, missing, one too many, two swapped) and finds something, but for those that find less than a tenth of what another one does, like
 * the same mistake in one of the texts. Only for words of four letters or more, and none of the scripts above.
 */
export const FIND_JS = String.raw`
const PLAIN=${JSON.stringify(PLAIN)},dense=/^[${DENSE}]/u;
const small=s=>s.normalize('NFKC').toLowerCase().replace(/ς/g,'σ');
const fold=s=>small(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').normalize('NFC').replace(/[${Object.keys(PLAIN).join('')}]/g,c=>PLAIN[c]).replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96));
const flat=s=>small(s).replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').replace(/[${DENSE}]+/gu,' $& ').replace(/^ *| +/g,' ');
const put=part=>dense.test(part)?part:' '+part,has=(text,part)=>text.includes(put(part));
const telling=part=>dense.test(part)?!/^[ぁ-ゖ]$/.test(part):part.length>1;
const cutter=self.Intl&&Intl.Segmenter?new Intl.Segmenter(undefined,{granularity:'word'}):0;
const cut=q=>(small(q).match(/[${DENSE}]+|(?:(?![${DENSE}])[\p{L}\p{N}\p{M}])+/gu)||[]).flatMap(x=>!cutter||!dense.test(x)||/^[ぁ-ゖー]+$/.test(x)?x
:x.match(/\p{Script=Katakana}[${KANA}]*|(?:(?!\p{Script=Katakana})[${DENSE}])+/gu).flatMap(y=>/^\p{Script=Katakana}/u.test(y)?y:[...cutter.segment(y)].map(s=>s.segment)));
const read=x=>({
pages:x.pages.map(([title,href,place,day,text,heads])=>{place=x.places[place]||'';const own=[title,heads,place+' '+text].map(flat);return{title,href,place,day,text,heads,own,plain:own.map(fold)}}),
words:x.words.split('\n').filter(Boolean).map(line=>{const some=line.endsWith('+'),[word,...steps]=(some?line.slice(0,-2):line).split(' ');let n=0;return{word,some,plain:' '+fold(word),on:steps.map(s=>n+=+s)}}),
common:fold(flat(x.common)),often:fold(flat(x.often)),left:flat(x.common+' '+x.often)});
const unsure=(x,p,few)=>has(x.common,p)?0:has(x.often,p)?1:few&&x.words.some(w=>w.some&&has(w.plain,p))?2:9;
const find=(x,q)=>{
const typed=cut(q),said=typed.map(fold),parts=[...new Set(said)],sure=parts.filter(telling);
if(!sure.length)return;
const pins=parts.map(put),told=pins.map(p=>new Set(x.words.flatMap(w=>w.plain.includes(p)?w.on:[]))),on=pins.map(()=>0),cost=parts.map(p=>telling(p)?unsure(x,p,sure.length<4):0),enough=cost.includes(9)?1:Math.ceil(sure.length/2);
const own=flat(q).trim(),plain=fold(own),all=x.pages.map((page,i)=>{
let sum=0,last=-1,miss=0,hits=0;
const at=pins.map((p,n)=>{
let k=page.plain.findIndex(s=>s.includes(p));
if(k<0&&told[n].has(i))k=2;
if(k<0)miss+=cost[n];else{on[n]++;if(telling(parts[n]))hits++}
sum+=k<0?3:k;last=Math.max(last,k);
return k});
if(miss>8||hits<enough)return{page,i,at,miss:9,parts:sure};
const there=(all,p)=>all.slice(0,last+1).some(s=>has(s,p));
return{page,i,at,miss,sum,near:there(page.own,own)?0:typed.every(p=>there(page.own,p))?1:there(page.plain,plain)?2:3,parts:sure}});
const least=Math.min(8,...all.map(r=>r.miss)),rows=all.filter(r=>r.miss===least).sort((a,b)=>a.sum-b.sum||a.near-b.near||a.i-b.i);
if(sure.length<4)return rows;
if(!rows.length){
const mended=typed.map(w=>(w.length>4&&nearTo(x,w)||[]).join(' ')||w).join(' ');
if(mended!==typed.join(' '))return find(x,mended).map(r=>({...r,miss:9}))}
const N=x.pages.length,named=parts.map((p,n)=>telling(p)&&all.some(r=>!r.at[n])),less=named.includes(true)?Math.min(1,Math.max(1/4,N/300)):1;
const weights=parts.map((p,n)=>telling(p)?on[n]?Math.log((N+1)/Math.max(on[n],[N/2,N/4][cost[n]]||0))*(named[n]?1:less):cost[n]>1?Math.log(N+1)/4:0:0),FIELDS=[1,.7,.45];
const pairs=said.slice(1).map((b,n)=>[put(said[n]+(dense.test(said[n])&&dense.test(b)?'':' ')+b),parts.indexOf(said[n]),parts.indexOf(b)]);
for(const r of all)r.score=r.at.reduce((s,k,n)=>s+weights[n]*(FIELDS[k]||0),0)+pairs.reduce((s,[p,a,b])=>r.at[a]<0||r.at[b]<0?s:s+(weights[a]+weights[b])/2*(FIELDS[r.page.plain.findIndex(t=>t.includes(p))]||0),0);
const good=Math.max(.01,.4*weights.reduce((a,b)=>a+b),.6*Math.max(...all.map(r=>r.score)));
const best=[...new Set([...rows,...all])].filter(r=>r.score>=good).sort((a,b)=>b.score-a.score).slice(0,20);
return[...new Set([...best,...rows])];
};
const partly=(x,q)=>{
const sure=[...new Set(cut(q).map(fold))].filter(telling),some=sure.filter(p=>unsure(x,p,true)<9);
return sure.length<4&&some.length&&(some.length<sure.length?1:2)};
const slip=(a,b)=>{
let i=0;while(i<a.length&&a[i]===b[i])i++;
const x=a.slice(i),y=b.slice(i),s=x.slice(1),t=y.slice(1);
return x!==y&&(s===t||x===t||s===y||x[0]===y[1]&&x[1]===y[0]&&x.slice(2)===y.slice(2))};
const long=p=>(p.match(/[\p{L}\p{M}]/gu)||[]).length>3&&!/\p{N}/u.test(p)&&!dense.test(p);
const formsOf=x=>{
if(x.forms)return x.forms;
const n=new Map(),forms=x.forms=new Map();
for(const w of [...x.pages.flatMap(p=>p.own),...x.words.map(w=>w.word),x.left].join(' ').split(' '))n.set(w,(n.get(w)||0)+1);
for(const [w,k] of n){const p=fold(w);if(!(n.get(forms.get(p))>=k))forms.set(p,w)}
return forms};
const nearTo=(x,word)=>{
const bad=fold(word),forms=formsOf(x),all=[...forms.keys()];
if(!long(bad)||all.some(p=>p.startsWith(bad)))return;
const near=all.filter(p=>slip(bad,p)&&long(p)),same=near.filter(p=>p[0]===bad[0]),best=same.length?same:near;
return best.filter(p=>!best.some(o=>o!==p&&p.startsWith(o))).map(p=>forms.get(p))};
const meant=(x,q)=>{
const typed=cut(q),odd=[...new Set(typed)].flatMap(w=>{const near=nearTo(x,w);return near?[[w,near]]:[]});
if(odd.length!==1)return[];
return odd[0][1].map(p=>typed.map(w=>w===odd[0][0]?p:w).join(' ')).map(q=>({q,rows:find(x,q)||[]}))
.filter(r=>r.rows.some(y=>y.miss<9)).sort((a,b)=>b.rows.length-a.rows.length).filter((r,_,all)=>r.rows.length*10>all[0].rows.length).slice(0,5)};
const textOf=(x,{page,i,parts})=>{
const heads=page.heads.split('\n').map(h=>{const plain=fold(flat(h));return{h,on:parts.filter(p=>has(plain,p))}}).sort((a,b)=>b.on.length-a.on.length);
const more=parts.filter(p=>!has(page.plain[0],p)&&!has(page.plain[2],p)).map(p=>(heads.find(r=>r.on.includes(p))||{}).h||(x.words.find(w=>has(w.plain,p)&&w.on.includes(i))||{}).word);
return[...new Set(more.filter(Boolean)),page.text].filter(Boolean).join(' … ')};
const marked=(s,parts)=>{
let plain='';const from=[],on=new Set(),out=[],letters=s.match(/\P{M}\p{M}*|\p{M}+/gu)||[];
letters.forEach((c,n)=>{const f=fold(c).replace(/[^\p{L}\p{N}\p{M}]/gu,' ');plain+=f;for(const _ of f.split(''))from.push(n)});
for(const p of parts)for(let k=plain.indexOf(p);k>=0;k=plain.indexOf(p,k+1))if(dense.test(p)||!k||!/[\p{L}\p{N}\p{M}]/u.test(plain[k-1])||dense.test(plain[k-1]))for(let j=k;j<k+p.length;j++)on.add(from[j]);
letters.forEach((c,n)=>{const m=on.has(n)||c===' '&&on.has(n-1)&&on.has(n+1);if(out.length&&out[out.length-1][1]===m)out[out.length-1][0]+=c;else out.push([c,m])});
return out};`;

/**
 * The page: results while somebody types, after a short pause. The address keeps the words (?q=), so that it can be shared, and the way back
 * leads to the page as it was before the first search. What a visitor typed goes into the page as text only.
 */
const PAGE_JS = String.raw`
const PAUSE=200,PATIENCE=250,ROWS=10;
const files={},asked=()=>(new URL(location).searchParams.get('q')||'').trim(),{lang}=document.documentElement;
const date=new Intl.DateTimeFormat(lang,{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'});
for(const box of document.querySelectorAll('[data-kz-search]')){
const url=box.dataset.kzSearch,form=box.querySelector('form'),field=form.elements.q,said=box.querySelector('[role=status]'),list=box.querySelector('ol'),more=box.querySelector('.kz-search-more'),row=box.querySelector('template').content.firstElementChild;
let index,found=[],shown=0,turn=0,wait,composing=false;
const load=()=>files[url]=files[url]||fetch(url).then(r=>{if(!r.ok)throw Error(r.status);return r.json()}).then(read).catch(e=>{delete files[url];throw e});
const say=(name,values)=>{const text=name?said.dataset[name].replace(/\{(\w)\}/g,(_,x)=>values[x]):'';if(said.textContent!==text)said.textContent=text};
const offer=(q,near)=>{
const [before,after]=said.dataset.meant.split('{w}').map(s=>s.replace('{q}',()=>q)),to=new URL(location);
said.textContent=before;
for(const {type,value} of new Intl.ListFormat(lang,{type:'disjunction'}).formatToParts(near.map(r=>r.q))){
if(type==='literal'){said.append(value);continue}
const a=document.createElement('a');to.searchParams.set('q',value);a.href=to;a.textContent=value;said.append(a)}
said.append(after)};
const write=(el,text,parts)=>{for(const [t,on] of marked(text,parts)){const x=on?document.createElement('mark'):document.createTextNode(t);if(on)x.textContent=t;el.append(x)}};
const item=r=>{
const li=row.cloneNode(true),[a,where,text]=['title','where','text'].map(n=>li.querySelector('.kz-search-'+n)),{page,parts}=r;
a.href=page.href;write(a,page.title,parts);write(where,page.place,parts);write(text,textOf(index,r),parts);
if(page.day){const time=document.createElement('time');time.dateTime=page.day;time.textContent=date.format(new Date(page.day));if(page.place)where.append(' · ');where.append(time)}
for(const p of [where,text])if(!p.firstChild)p.remove();
return li};
const add=()=>{list.append(...found.slice(shown,shown+=ROWS).map(item));more.hidden=shown>=found.length};
const show=rows=>{found=rows;shown=0;list.textContent='';add();list.hidden=!found.length;box.toggleAttribute('data-on',!!found.length)};
const keep=q=>{
if(q===asked())return;
const to=new URL(location),{state}=history,ours=asked()||state&&state.kzSearch;
if(q)to.searchParams.set('q',q);else to.searchParams.delete('q');
try{history[ours?'replaceState':'pushState']({kzSearch:true},'',to)}catch{}};
const search=async()=>{
clearTimeout(wait);
const q=field.value.trim(),mine=++turn;
keep(q);
if(!q){show([]);return say()}
const slow=setTimeout(()=>{if(mine===turn)say('loading')},PATIENCE);
try{
index=await load();
if(mine!==turn)return;
const rows=find(index,q);
if(rows&&!rows.length&&composing&&/[${DENSE}]/u.test(q))return;
const near=rows&&!rows.some(r=>r.miss<9)?meant(index,q):[];
show(near.length?near.length>1?[]:near[0].rows:rows||[]);
const some=partly(index,q),n=rows&&new Intl.NumberFormat(lang).format(rows.length);
if(near.length>1)offer(q,near);else if(near.length)say('near',{q,w:near[0].q});else if(!rows)say();else if(rows.length)say(some?'partly':'found',{n,q});else say(some>1?'many':'none',{q});
}catch{if(mine===turn){show([]);say('failed')}}finally{clearTimeout(slow)}};
const soon=()=>{clearTimeout(wait);wait=setTimeout(search,PAUSE)};
form.addEventListener('focusin',()=>load().catch(()=>{}));
form.addEventListener('submit',e=>{e.preventDefault();search();if(matchMedia('(pointer:coarse)').matches)field.blur()});
field.addEventListener('input',soon);
field.addEventListener('compositionstart',()=>{composing=true});
field.addEventListener('compositionend',()=>{composing=false;soon()});
more.addEventListener('click',()=>{const n=shown;add();list.children[n].querySelector('a').focus()});
addEventListener('popstate',()=>{if(asked()!==field.value.trim()){field.value=asked();search()}});
field.value=field.value||asked();
if(field.value)search();
}`;

export const SEARCH_JS = `(()=>{${FIND_JS}${PAGE_JS}\n})();\n`;
