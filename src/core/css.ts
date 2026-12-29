// Base CSS of every site: .kz-* layout primitives, utility classes generated from token names, header/footer/dock.
// The list of known classes (validate) is extracted from this CSS, so it can never drift.
import { COLOR_ROLES, FONT_SIZES, RADII, SPACES } from './schema.js';

/** Most panels one <kz-tabs> shows (render/expand.ts imports this). */
export const MAX_TABS = 24;

const CHECK = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E")`;
const CROSS = CHECK.replace('M20 6 9 17l-5-5', 'M18 6 6 18M6 6l12 12');
const LIGHT = '--kz-fg:var(--kz-ink);--kz-fg-soft:var(--kz-ink-soft);--kz-fg-muted:var(--kz-muted);--kz-line:var(--kz-border);--kz-hl:var(--kz-accent-text);--kz-btn-ghost:var(--kz-primary-text);--kz-ground:var(--kz-surface)';
const DARK = '--kz-fg:#fff;--kz-fg-soft:var(--kz-on-dark);--kz-fg-muted:var(--kz-on-dark-muted);--kz-line:var(--kz-line-dark);--kz-hl:var(--kz-accent-on-dark);--kz-btn-ghost:#fff;--kz-ground:var(--kz-surface-dark)';
const ONPRI = '--kz-fg:var(--kz-primary-ink);--kz-fg-soft:var(--kz-primary-ink);--kz-fg-muted:var(--kz-primary-ink);--kz-line:color-mix(in srgb,var(--kz-primary-ink) 25%,transparent);--kz-hl:var(--kz-primary-ink);--kz-btn-ghost:var(--kz-primary-ink);--kz-ground:var(--kz-primary)';

/** Active chip of <kz-tabs>: the chip whose panel is the :target, for every panel index. */
const TAB_ACTIVE = Array.from({ length: MAX_TABS }, (_, i) => `.kz-tabset:has(>[data-kz-panel="${i + 1}"]:target) .kz-tab[data-kz-tab="${i + 1}"]`).join(',');

const CORE = `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-padding-top:5.5rem}
body{margin:0;background:var(--kz-surface);color:var(--kz-fg);font:var(--kz-fw-body) var(--kz-fs-m)/1.65 var(--kz-ff-body);font-variant-numeric:var(--kz-nums,normal);-webkit-font-smoothing:antialiased;overflow-wrap:break-word}
img,picture,svg,video,iframe{display:block;max-width:100%}
img{height:auto}
a{color:inherit}
h1,h2,h3,h4{font-family:var(--kz-ff-heading);font-weight:var(--kz-fw-heading);line-height:1.2;margin:0;color:var(--kz-fg);text-wrap:balance}
h1{font-size:var(--kz-fs-3xl)}h2{font-size:var(--kz-fs-2xl)}h3{font-size:var(--kz-fs-xl)}h4{font-size:var(--kz-fs-l)}
p,ul,ol,figure,blockquote,dl,dd{margin:0}
button,input,select,textarea{font:inherit;color:inherit}
:focus-visible{outline:3px solid var(--kz-primary-text);outline-offset:2px}
[hidden]{display:none!important}
.kz-skip{position:absolute;left:-999rem;top:.5rem;z-index:99;background:var(--kz-surface);color:var(--kz-ink);padding:.5rem .75rem;border-radius:var(--kz-r-s)}
.kz-skip:focus{left:.5rem}
.kz-i{width:1.25em;height:1.25em;flex:none}
.kz-container{width:100%;max-width:calc(var(--kz-container) + 2*var(--kz-gutter));margin-inline:auto;padding-inline:var(--kz-gutter)}
.kz-container.narrow{max-width:calc(52rem + 2*var(--kz-gutter))}
.kz-section{padding-block:clamp(3.25rem,2.1rem + 4.6vw,5rem)}
.kz-section.tight{padding-block:var(--kz-sp-xl)}
.kz-section.flush-top{padding-top:0}
.kz-section.alt,.bg-surface-alt{background:var(--kz-surface-alt)}
.kz-section.dark,.bg-surface-dark{background:var(--kz-surface-dark);color:var(--kz-on-dark);${DARK}}
.kz-section.primary,.bg-primary{background:var(--kz-primary);color:var(--kz-primary-ink);${ONPRI}}
.bg-surface{background:var(--kz-surface)}
.kz-card:not(.ghost),.kz-form,.bg-surface,.bg-surface-alt{${LIGHT};color:var(--kz-fg)}
.kz-section.alt,.bg-surface-alt{--kz-ground:var(--kz-surface-alt)}
.kz-section.defer{content-visibility:auto;contain-intrinsic-size:auto 60rem}
.kz-hero{padding-block:clamp(2.5rem,1.2rem + 5vw,5rem)}
.kz-hero.cover{position:relative;isolation:isolate;display:grid;align-items:center;min-height:clamp(26rem,64vh,40rem);background:var(--kz-surface-dark);color:var(--kz-on-dark);${DARK}}
.kz-cover-bg{position:absolute;inset:0;z-index:-1;overflow:hidden}
.kz-cover-bg img,.kz-cover-bg picture{width:100%;height:100%;object-fit:cover}
.kz-cover-bg::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,color-mix(in srgb,var(--kz-surface-dark) 86%,transparent),color-mix(in srgb,var(--kz-surface-dark) 35%,transparent))}
.kz-section:has(>.kz-cover-bg){position:relative;isolation:isolate}
.kz-video{position:relative;overflow:clip;aspect-ratio:var(--kz-v)}
.kz-video img,.kz-video video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.kz-video video{height:round(down,100%,1px)}
.kz-video>video:not([controls]){opacity:0;transition:opacity .4s}
.kz-video>video[data-on]{opacity:1}
.kz-video:has(>video[controls]){background:var(--kz-surface-dark)}
.kz-cover-bg .kz-video,.kz-media .kz-video{width:100%;height:100%;aspect-ratio:auto}
.kz-video-btn{position:absolute;right:1rem;bottom:1rem;z-index:2;display:grid;place-items:center;width:2.75rem;height:2.75rem;padding:0;border:1px solid rgb(255 255 255/.5);border-radius:50%;background:rgb(0 0 0/.6);color:#fff;cursor:pointer}
.kz-video-btn:hover{background:rgb(0 0 0/.8)}
.kz-video-btn::before{content:"";width:.7rem;height:.8rem;border:solid;border-width:0 .22rem}
.kz-video-btn[data-off]::before{width:.8rem;margin-left:.15rem;border:0;background:currentColor;clip-path:polygon(0 0,100% 50%,0 100%)}
@media (max-width:767px){.kz-video{aspect-ratio:var(--kz-vm,var(--kz-v))}}
@media screen and (prefers-reduced-motion:no-preference){.kz-video:has(>video[data-on]) picture,.kz-video:has(>video[data-on])>img{opacity:0;transition:opacity 0s .4s}}
@media print,(prefers-reduced-motion:reduce){.kz-video>video:not([controls]),.kz-video-btn{display:none}}
.kz-section-head{display:flex;flex-direction:column;gap:.75rem;max-width:45rem;margin-bottom:clamp(1.75rem,1.2rem + 2vw,2.75rem)}
.kz-section-head.center{margin-inline:auto;text-align:center;align-items:center}
.kz-eyebrow{display:inline-block;font:700 var(--kz-fs-xs)/1.2 var(--kz-ff-body);letter-spacing:.12em;text-transform:uppercase;color:var(--kz-hl)}
.kz-lead{font-size:var(--kz-fs-l);color:var(--kz-fg-muted)}
.kz-link{font-weight:700;color:var(--kz-hl);text-decoration:none;display:inline-flex;align-items:center;gap:.35rem}
.kz-link:hover{text-decoration:underline}
.kz-stack{display:flex;flex-direction:column;gap:var(--kz-sp-s)}
.kz-cluster{display:flex;flex-wrap:wrap;align-items:center;gap:var(--kz-sp-xs)}
.kz-cluster.center{justify-content:center}
.kz-cluster.between{justify-content:space-between}
.kz-grid{display:grid;gap:var(--kz-sp-m);grid-template-columns:minmax(0,1fr)}
.kz-grid.cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.kz-grid.cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.kz-grid.cols-4{grid-template-columns:repeat(4,minmax(0,1fr))}
.kz-grid.cols-5{grid-template-columns:repeat(5,minmax(0,1fr))}
.kz-split{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:clamp(2rem,1rem + 3.4vw,3.5rem);align-items:center}
.kz-split.top{align-items:start}
.kz-split.reverse>:first-child{order:2}
.kz-card{background:var(--kz-surface);border:1px solid var(--kz-border);border-radius:var(--kz-r-card);padding:clamp(1.375rem,1.1rem + 1vw,1.75rem);display:flex;flex-direction:column;gap:var(--kz-sp-xs);position:relative}
.kz-card.ghost{background:transparent;border-color:var(--kz-line)}
.kz-card.feat{border:2px solid var(--kz-primary);box-shadow:var(--kz-sh-m)}
.kz-card.flush{padding:0;overflow:hidden}
.kz-card-body{padding:clamp(1.125rem,1rem + .6vw,1.5rem);display:flex;flex-direction:column;gap:var(--kz-sp-xs);flex:1}
a.kz-card{text-decoration:none;transition:box-shadow .2s,transform .2s}
a.kz-card:hover{box-shadow:var(--kz-sh-m);transform:translateY(-2px)}
.kz-btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-height:3rem;padding:.4rem 1.375rem;border-radius:var(--kz-r-btn);font:700 .97rem/1.15 var(--kz-ff-body);text-decoration:none;text-align:center;border:2px solid transparent;cursor:pointer;transition:background-color .15s,color .15s,border-color .15s}
.kz-btn.primary{background:var(--kz-primary);color:var(--kz-primary-ink)}
.kz-btn.primary:hover{background:var(--kz-primary-700)}
.kz-btn.accent{background:var(--kz-accent);color:var(--kz-accent-ink)}
.kz-btn.accent:hover{background:var(--kz-accent-600)}
.kz-btn.ghost{background:transparent;border-color:currentColor;color:var(--kz-btn-ghost,var(--kz-primary-text))}
.kz-btn.ghost:hover{background:color-mix(in srgb,currentColor 9%,transparent)}
.kz-btn.light{background:#fff;color:var(--kz-surface-dark)}
.kz-btn.lg{min-height:3.5rem;padding-inline:1.75rem;font-size:1.06rem}
.kz-btn.block{width:100%}
.kz-btn .kz-i{width:1.125rem;height:1.125rem}
.kz-badge{display:inline-flex;align-items:center;gap:.35rem;align-self:flex-start;background:var(--kz-accent-soft);color:var(--kz-accent-text);font-size:var(--kz-fs-xs);font-weight:700;line-height:1.2;padding:.34rem .7rem;border-radius:var(--kz-r-pill)}
.kz-badge.solid{background:var(--kz-primary);color:var(--kz-primary-ink)}
.kz-media{position:relative;overflow:hidden;border-radius:var(--kz-r-card);background:var(--kz-surface-alt)}
.kz-media img,.kz-media picture,.kz-media video{width:100%;height:100%;object-fit:cover}
.kz-media iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.kz-media.ratio-16x9{aspect-ratio:16/9}.kz-media.ratio-4x3{aspect-ratio:4/3}.kz-media.ratio-1x1{aspect-ratio:1}.kz-media.ratio-3x4{aspect-ratio:3/4}.kz-media.ratio-4x5{aspect-ratio:4/5}.kz-media.ratio-21x9{aspect-ratio:21/9}
.kz-media.round{border-radius:50%}
.kz-media.ring{box-shadow:0 0 0 3px var(--kz-surface),0 0 0 5px var(--kz-accent)}
.kz-media.flat{border-radius:0}
.kz-media.shadow{box-shadow:var(--kz-sh-l)}
.kz-avatar{width:6rem;height:6rem;border-radius:50%;overflow:hidden;flex:none}
.kz-avatar img,.kz-avatar picture{width:100%;height:100%;object-fit:cover}
.kz-media:empty,.kz-avatar:empty,.kz-card-body>p:empty,.kz-lead:empty{display:none}
.kz-icon-circle{width:3rem;height:3rem;border-radius:50%;background:var(--kz-accent-soft);color:var(--kz-accent-text);display:grid;place-items:center;flex:none}
.kz-icon-circle .kz-i{width:1.5rem;height:1.5rem}
.kz-icon-circle.solid{background:var(--kz-primary);color:var(--kz-primary-ink)}
.kz-list-check{list-style:none;padding:0;display:grid;gap:.55rem}
.kz-list-check li{position:relative;padding-left:1.8rem}
.kz-list-check li::before{content:"";position:absolute;left:0;top:.28em;width:1.1em;height:1.1em;background:var(--kz-hl);-webkit-mask:${CHECK} center/contain no-repeat;mask:${CHECK} center/contain no-repeat}
.kz-chips{display:flex;flex-wrap:wrap;gap:.5rem;list-style:none;padding:0}
.kz-chips>*{border:1px solid var(--kz-line);border-radius:var(--kz-r-pill);padding:.34rem .875rem;font-size:var(--kz-fs-s);text-decoration:none}
.kz-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--kz-sp-m);counter-reset:kzs;list-style:none;padding:0}
.kz-steps>li{display:flex;flex-direction:column;gap:.5rem;counter-increment:kzs}
.kz-steps>li::before{content:counter(kzs);width:2.75rem;height:2.75rem;border-radius:50%;background:var(--kz-primary);color:var(--kz-primary-ink);display:grid;place-items:center;font-weight:800}
.kz-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--kz-sp-m)}
.kz-stat b{display:block;font:800 clamp(2rem,1.7rem + 1.2vw,2.6rem)/1.1 var(--kz-ff-heading);color:var(--kz-fg)}
.kz-stat span{color:var(--kz-fg-muted)}
.kz-quote footer{display:flex;gap:.75rem;align-items:center;margin-top:auto;padding-top:.5rem;font-size:var(--kz-fs-s)}
.kz-stars{display:flex;gap:.1rem;color:var(--kz-warning)}
.kz-stars .kz-i{width:1.05rem;height:1.05rem;fill:currentColor}
.kz-faq{display:grid;gap:.75rem;max-width:54rem}
.kz-faq.center{margin-inline:auto}
.kz-faq details{border:1px solid var(--kz-line);border-radius:var(--kz-r-card);padding:0 1.375rem}
.kz-faq summary{list-style:none;cursor:pointer;font-weight:700;padding:1.1rem 0;min-height:3rem;display:flex;justify-content:space-between;gap:1rem}
.kz-faq summary::-webkit-details-marker{display:none}
.kz-faq summary::after{content:"+";font-weight:800;font-size:1.25rem;line-height:1.3;color:var(--kz-hl)}
.kz-faq details[open] summary::after{content:"–"}
.kz-faq details>:not(summary){padding-bottom:1.1rem;color:var(--kz-fg-muted)}
.kz-price{font:800 clamp(1.75rem,1.6rem + .7vw,2.125rem)/1.1 var(--kz-ff-heading);color:var(--kz-fg)}
.kz-price s{font-size:.6em;font-weight:500;color:var(--kz-fg-muted)}
.kz-price,.kz-amount,.kz-stat b,.kz-hours td,.nums{font-variant-numeric:lining-nums tabular-nums}
.kz-price-list{list-style:none;padding:0;display:grid;gap:.85rem}
.kz-price-row{display:flex;align-items:baseline;gap:.6rem}
.kz-price-row>:first-child{font-weight:600}
.kz-price-row::after{content:"";order:1;flex:1;border-bottom:2px dotted var(--kz-line);transform:translateY(-.3em)}
.kz-price-row>.kz-amount{order:2;font-weight:700;color:var(--kz-hl);white-space:nowrap}
.kz-price-row small{display:block;font-weight:400;color:var(--kz-fg-muted)}
/* A shadow at each edge behind which the table goes on. Above it a patch of the ground scrolls with the table and covers it at the end. */
.kz-table-wrap{--kz-edge:color-mix(in srgb,var(--kz-fg) 34%,transparent);overflow-x:auto;border-radius:var(--kz-r-card);background:linear-gradient(90deg,var(--kz-ground) 40%,transparent) 0 0/3rem 100% no-repeat local,linear-gradient(270deg,var(--kz-ground) 40%,transparent) 100% 0/3rem 100% no-repeat local,linear-gradient(90deg,var(--kz-edge),transparent) 0 0/1.1rem 100% no-repeat,linear-gradient(270deg,var(--kz-edge),transparent) 100% 0/1.1rem 100% no-repeat}
.kz-table-wrap:has(>.kz-table){${LIGHT};background-color:var(--kz-surface)}
.kz-table-wrap:has(>.kz-table)>.kz-table{background:transparent}
.kz-table{width:100%;border-collapse:separate;border-spacing:0;background:var(--kz-surface);color:var(--kz-ink);border:1px solid var(--kz-border);border-radius:var(--kz-r-card);overflow:hidden;font-size:.95rem}
.kz-table th,.kz-table td{padding:.875rem 1.125rem;text-align:left;border-bottom:1px solid var(--kz-border)}
.kz-table tr:last-child td{border-bottom:0}
.kz-table th{background:var(--kz-surface-dark);color:#fff;font-weight:700}
.kz-form{background:var(--kz-surface);border:1px solid var(--kz-border);border-radius:var(--kz-r-card);padding:clamp(1.25rem,1rem + 1vw,1.75rem);display:grid;grid-template-columns:minmax(0,1fr);gap:1rem 1.125rem;position:relative}
@media (min-width:40rem){.kz-form{grid-template-columns:repeat(2,minmax(0,1fr))}.kz-form>*{grid-column:1/-1}.kz-form>.kz-fld.half{grid-column:auto}}
.kz-form.bare{border:0;padding:0;background:transparent}
.kz-form-title{font:var(--kz-fw-heading) var(--kz-fs-xl)/1.25 var(--kz-ff-heading);color:var(--kz-fg)}
.kz-fld{display:grid;gap:.375rem;min-width:0;margin:0;padding:0;border:0}
.kz-fld-head{display:flex;align-items:baseline;justify-content:space-between;gap:.75rem;min-height:1.5em;padding:0;font-weight:600;font-size:var(--kz-fs-s);line-height:1.5;width:100%}
.kz-fld-head label,.kz-fld-head>span:first-child{flex:none}
.kz-req{color:var(--kz-danger);margin-left:.2em}
.kz-fld-err{flex:1 1 0;min-width:0;text-align:right;font-weight:500;font-size:var(--kz-fs-xs);color:var(--kz-danger);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kz-form label.check .kz-fld-err,.kz-fld>.kz-fld-err{text-align:left}
.kz-form label.check{display:flex;gap:.6rem;align-items:flex-start;font-weight:400;font-size:var(--kz-fs-m)}
.kz-choices{display:flex;flex-wrap:wrap;gap:.5rem 1.25rem}
.kz-form input,.kz-form select,.kz-form textarea,.kz-search-form input{font:400 1rem var(--kz-ff-body);border:1px solid var(--kz-field-border,color-mix(in srgb,var(--kz-ink) 28%,var(--kz-surface)));border-radius:var(--kz-r-input);min-height:3rem;padding:.625rem .75rem;width:100%;background:var(--kz-field-bg,var(--kz-surface));color:var(--kz-ink);transition:border-color .15s,box-shadow .15s}
.kz-form select{appearance:none;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 1.15rem) 55%,calc(100% - .8rem) 55%;background-size:.35rem .35rem;background-repeat:no-repeat;padding-right:2.25rem}
.kz-form input:focus-visible,.kz-form select:focus-visible,.kz-form textarea:focus-visible,.kz-search-form input:focus-visible{outline:0;border-color:var(--kz-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--kz-primary) 30%,transparent)}
.kz-form input[type=checkbox],.kz-form input[type=radio]{width:1.2rem;min-height:1.2rem;height:1.2rem;margin-top:.2rem;padding:0;flex:none;accent-color:var(--kz-primary)}
.kz-form textarea{min-height:6.5rem;resize:vertical}
.kz-form input:user-invalid,.kz-form textarea:user-invalid,.kz-form select:user-invalid,.kz-form [aria-invalid=true]{border-color:var(--kz-danger);box-shadow:0 0 0 1px var(--kz-danger)}
.kz-form[aria-busy=true] button[type=submit]{opacity:.7;cursor:progress}
.kz-form-foot{gap:.5rem}
.kz-field-hint{font-size:var(--kz-fs-xs);color:var(--kz-muted);font-weight:400}
.kz-form-msg{font-weight:600;min-height:1.65em;margin:0}
.kz-form-msg.ok{color:var(--kz-success)}
.kz-form-msg.err{color:var(--kz-danger)}
.kz-sent{display:none;color:var(--kz-success);scroll-margin:30vh 0}.kz-sent:target{display:inline}
.kz-hp{position:absolute;left:-999rem;width:1px;height:1px;overflow:hidden}
.kz-breadcrumb{display:flex;flex-wrap:wrap;gap:.25rem .5rem;list-style:none;padding:0;font-size:var(--kz-fs-s);color:var(--kz-fg-muted)}
.kz-breadcrumb li+li::before{content:"/";margin-right:.5rem;opacity:.55}
.kz-breadcrumb a{text-decoration:none}
.kz-pages ul{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;list-style:none;padding:0;margin-top:var(--kz-sp-m)}
.kz-pages a,.kz-pages span{display:inline-flex;align-items:center;justify-content:center;min-width:2.75rem;min-height:2.75rem;padding:.25rem .8rem;border:1px solid var(--kz-line);border-radius:var(--kz-r-pill);font-weight:600;text-decoration:none}
.kz-pages a:hover{border-color:currentColor}
.kz-pages span{background:var(--kz-primary);border-color:var(--kz-primary);color:var(--kz-primary-ink)}
/* The search of a website (<kz-slot name="search">). What follows it in the same element gives way to the results. */
.kz-search{width:100%;max-width:46rem}
.kz-search:not(:last-child),.kz-search-form:has(+:is(h2,h3)){margin-bottom:var(--kz-sp-s)}
.kz-search[data-on]~*{display:none!important}
.kz-search-form{position:relative;width:100%;max-width:36rem}
.kz-search-form input{padding-right:3.25rem}
.kz-search-form input::placeholder{color:var(--kz-muted);opacity:1}
.kz-search-form input::-webkit-search-cancel-button{-webkit-appearance:none;appearance:none;width:1.125rem;height:1.125rem;margin-left:.5rem;background:var(--kz-muted);-webkit-mask:${CROSS} center/contain no-repeat;mask:${CROSS} center/contain no-repeat;cursor:pointer}
.kz-search-form button{position:absolute;inset:0 0 0 auto;width:3rem;display:grid;place-items:center;padding:0;border:0;border-radius:var(--kz-r-input);background:none;color:var(--kz-ink);cursor:pointer}
.kz-search-form .kz-i{width:1.25rem;height:1.25rem}
.kz-search noscript p,.kz-search-said:not(:empty){margin-top:var(--kz-sp-s)}
.kz-search[data-on]>.kz-search-said{font-size:var(--kz-fs-s);color:var(--kz-fg-muted)}
.kz-search-said a{color:var(--kz-primary-text)}
.kz-search-list{list-style:none;padding:0;margin-top:.75rem;text-align:start}
.kz-search-list>li{position:relative;padding:1.1rem 0;border-top:1px solid var(--kz-line)}
.kz-search-title{font:var(--kz-fw-heading) var(--kz-fs-l)/1.3 var(--kz-ff-heading);color:var(--kz-fg);text-decoration:none}
.kz-search-title::after{content:"";position:absolute;inset:0}
.kz-search-list>li:hover .kz-search-title{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.2em}
.kz-search-where{margin-top:.2rem;font-size:var(--kz-fs-s);color:var(--kz-fg-muted)}
.kz-search-text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;margin-top:.35rem;line-height:1.5;color:var(--kz-fg-soft)}
.kz-search mark{border-radius:.15em;background:color-mix(in srgb,var(--kz-hl) 24%,transparent);color:inherit}
.kz-contact-list{list-style:none;padding:0;display:grid;gap:.9rem}
.kz-contact-list li{display:flex;gap:.75rem;align-items:flex-start}
.kz-contact-list .kz-i{color:var(--kz-hl);margin-top:.2rem}
.kz-contact-list a{text-decoration:none;font-weight:600}
.kz-hours{width:100%;border-collapse:collapse}
.kz-hours th,.kz-hours td{padding:.45rem 0;border-bottom:1px solid var(--kz-line);text-align:left;font-weight:400}
.kz-hours td{text-align:right;font-weight:600}
.kz-hours td>span{display:inline-block}
.kz-prose{font-size:var(--kz-fs-l);line-height:1.75;max-width:46rem}
.kz-prose>*+*{margin-top:1.1rem}
.kz-prose h2{margin-top:2.4rem}
.kz-prose ul,.kz-prose ol{padding-left:1.4rem}
.kz-prose a{color:var(--kz-primary-text)}
.kz-prose blockquote{border-left:4px solid var(--kz-accent);padding:.25rem 0 .25rem 1.1rem;color:var(--kz-fg-soft)}
/* What stands in a text without a class. Every rule of the site's own goes before these. A link around a picture never takes its width from it: in Chromium one that does not arrive is as wide as its file. */
:where(.kz-prose>a:has(>img,>picture)){display:block;max-width:100%}
:where(.kz-prose :is(h5,h6)){margin:0;font:var(--kz-fw-heading) 1em/1.3 var(--kz-ff-heading);color:var(--kz-fg);text-wrap:balance}
:where(.kz-prose h6){color:var(--kz-fg-soft)}
:where(.kz-prose figcaption){margin-top:.6rem;color:var(--kz-fg-muted);font-size:var(--kz-fs-s);line-height:1.5}
:where(.kz-prose table:not([class])){width:100%;border-collapse:collapse;font-size:var(--kz-fs-m);line-height:1.5}
:where(.kz-prose table:not([class]) :is(th,td)){padding:.65rem .5rem;border-bottom:1px solid var(--kz-line);text-align:start;vertical-align:top}
:where(.kz-prose table:not([class]) thead th){border-bottom-color:currentColor}
.kz-prose>.kz-table-wrap:has(>table:not([class])){border-radius:0}
:where(.kz-prose pre){margin:0;padding:1rem 1.125rem;overflow-x:auto;border-radius:var(--kz-r-card);background:color-mix(in srgb,var(--kz-fg) 6%,transparent);font-size:var(--kz-fs-s);line-height:1.6;tab-size:2}
/* The page of an article: a readable measure, with the contents (<kz-slot name="toc">) above the text, or beside it where the window has room for both. */
.kz-read{max-width:46rem;margin-inline:auto}
.kz-read>*+*{margin-top:var(--kz-sp-m)}
.kz-read>.kz-prose~*{margin-top:var(--kz-sp-l)}
.kz-read .kz-prose h3{margin-top:1.8rem}
.kz-read .kz-lead{max-width:46rem}
/* The way to an article is long: a line that breaks ends with its sign, and the title of the article takes what is left of the last one. */
.kz-read .kz-breadcrumb li+li::before{content:none}
.kz-read .kz-breadcrumb li:not(:last-child)::after{content:"/";margin-left:.5rem;opacity:.55}
.kz-read .kz-breadcrumb [aria-current]{flex:1 1 9rem;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
/* Facts in a row, like those under a title: each has its sign in front, and the edge cuts it off at the start of a line. */
.kz-meta{display:flex;flex-wrap:wrap;gap:.25rem 0;margin-left:-1.3rem;clip-path:inset(-.4rem -.4rem -.4rem .9rem);font-size:var(--kz-fs-s);color:var(--kz-fg-muted)}
.kz-meta>:empty{display:none}
.kz-meta>::before{content:"·";display:inline-block;width:1.3rem;text-align:center}
.kz-toc{border:1px solid var(--kz-line);border-radius:var(--kz-r-card);font-size:var(--kz-fs-s);line-height:1.4}
.kz-toc>p{display:none}
.kz-toc summary{display:flex;align-items:center;justify-content:space-between;min-height:3rem;padding:.5rem 1.125rem;list-style:none;cursor:pointer;font-weight:700}
.kz-toc summary::-webkit-details-marker{display:none}
.kz-toc summary::after{content:"";width:.5em;height:.5em;margin-top:-.25em;border:solid;border-width:0 2px 2px 0;rotate:45deg}
.kz-toc details[open]>summary::after{margin-top:.25em;rotate:225deg}
.kz-toc ol{list-style:none;padding:0}
.kz-toc details>ol{max-height:min(26rem,60vh);overflow:auto;overscroll-behavior:contain;padding:0 .5rem 1.25rem;-webkit-mask:linear-gradient(#000 calc(100% - 1.25rem),transparent);mask:linear-gradient(#000 calc(100% - 1.25rem),transparent)}
.kz-toc a{display:block;padding:.6rem .625rem;color:var(--kz-fg-muted);text-decoration:none}
.kz-toc ol ol a{padding-left:1.5rem}
.kz-toc ol ol ol a{padding-left:2.375rem}
.kz-toc a:hover,.kz-toc a[aria-current]{color:var(--kz-fg)}
.kz-toc a[aria-current]{font-weight:600;box-shadow:inset 2px 0 var(--kz-hl)}
.kz-toc a:focus-visible,.kz-toc summary:focus-visible{outline-offset:-3px}
@media (min-width:1024px){
.kz-read:has(>.kz-toc){max-width:none;display:grid;grid-template-columns:minmax(0,46rem) minmax(14rem,1fr);column-gap:clamp(2.5rem,5vw,5rem)}
.kz-read:has(>.kz-toc)>*{grid-column:1}
.kz-read:has(>.kz-toc)>:first-child{grid-column:1/-1}
.kz-read>.kz-toc{grid-column:2;grid-row:2/span 50;align-self:start;position:sticky;top:2rem;max-width:20rem;border:0}
.kzh.sticky~main .kz-read>.kz-toc{top:6rem}
.kz-read>.kz-toc details>ol{max-height:calc(100dvh - 11rem);padding:0 0 1.25rem}
.kz-read>.kz-toc a{padding:.4rem 1rem}
.kz-read>.kz-toc a:not([aria-current]){box-shadow:inset 1px 0 var(--kz-line)}
.kz-read>.kz-toc ol ol a{padding-left:1.875rem}
.kz-read>.kz-toc ol ol ol a{padding-left:2.75rem}
@supports selector(::details-content){
.kz-read>.kz-toc>p{display:block;margin-bottom:.6rem;font-weight:700;color:var(--kz-fg)}
.kz-read>.kz-toc summary{display:none}
.kz-read>.kz-toc details::details-content{content-visibility:visible}
}
}
/* The way to the contents from anywhere in the text where they do not stand beside it: a button, and the sheet that it opens. Without a script it is a link. */
.kz-toc-go{position:fixed;right:1rem;bottom:calc(1rem + env(safe-area-inset-bottom));z-index:30;display:flex;align-items:center;gap:.5rem;min-height:2.75rem;padding:.25rem 1.125rem .25rem 1rem;border:1px solid var(--kz-line);border-radius:var(--kz-r-pill);background:var(--kz-surface);color:var(--kz-ink);box-shadow:var(--kz-sh-m);font-size:var(--kz-fs-s);font-weight:600;text-decoration:none;transition:opacity .2s,visibility .2s}
@media (scripting:enabled){.kz-toc-go:not([data-on]){visibility:hidden;opacity:0}}
@media (max-width:767px){.has-dock .kz-toc-go{bottom:calc(4.75rem + env(safe-area-inset-bottom))}html:has(.has-dock .kz-toc){scroll-padding-bottom:5rem}}
@media (min-width:1024px){.kz-toc-go{display:none}}
.kz-toc-sheet{position:fixed;inset:auto 0 0;width:100%;max-width:34rem;max-height:min(80dvh,40rem);margin:0 auto;padding:0;border:0;border-radius:var(--kz-r-card) var(--kz-r-card) 0 0;background:var(--kz-surface);color:var(--kz-ink);box-shadow:var(--kz-sh-l)}
.kz-toc-sheet[open]{display:flex;flex-direction:column}
.kz-toc-sheet::backdrop{background:rgb(0 0 0/.45)}
.kz-toc-sheet form{display:flex;align-items:center;justify-content:space-between;padding:.375rem .5rem .375rem 1.125rem;border-bottom:1px solid var(--kz-line);font-size:var(--kz-fs-m);font-weight:700}
.kz-toc-sheet button{display:grid;place-items:center;width:2.75rem;height:2.75rem;padding:0;border:0;background:none;cursor:pointer}
.kz-toc-sheet>ol{overflow:auto;overscroll-behavior:contain;padding:.5rem .5rem calc(1rem + env(safe-area-inset-bottom))}
.kz-toc-sheet a{padding-block:.7rem}
html:has(.kz-toc-sheet[open]){overflow:hidden}
@media print{.kz-toc,.kz-toc-go{display:none}}
.kz-turn{display:grid;align-content:start;gap:.35rem;padding:1rem 1.25rem;border:1px solid var(--kz-line);border-radius:var(--kz-r-card);font-weight:600;line-height:1.4;text-wrap:balance;text-decoration:none}
.kz-turn:hover{border-color:currentColor}
.kz-turn small{display:flex;align-items:center;gap:.6em;font-weight:400;font-size:var(--kz-fs-s);color:var(--kz-fg-muted)}
.kz-turn[rel=prev] small::before,.kz-turn[rel=next] small::after{content:"";width:.45em;height:.45em;border:solid;border-width:0 2px 2px 0;rotate:-45deg}
.kz-turn[rel=prev] small::before{rotate:135deg}
.kz-more:not(:has(a)){display:none}
@media (min-width:768px){.kz-turn[rel=next]{grid-column:-2/-1;text-align:right}.kz-turn[rel=next] small{justify-content:end}}
/* The window in which a picture of a text opens large (zoom.ts). */
.kz-large{position:fixed;inset:0;width:100%;max-width:none;height:100%;max-height:none;margin:0;padding:0;border:0;overflow:auto;overscroll-behavior:contain;color-scheme:dark;background:rgb(0 0 0/.9)}
.kz-large[open]{display:grid}
.kz-large form{position:fixed;top:.75rem;right:.75rem;z-index:1}
.kz-large button{padding:0;border:0;background:none;cursor:zoom-in}
.kz-large form button{display:grid;place-items:center;width:2.75rem;height:2.75rem;border:1px solid rgb(255 255 255/.5);border-radius:50%;background:rgb(0 0 0/.6);color:#fff;cursor:pointer}
.kz-large>button{margin:auto}
.kz-large>button[aria-pressed=true]{cursor:zoom-out}
.kz-large>button:disabled{pointer-events:none}
.kz-large img{max-width:none;background:var(--kz-surface)}
html:has(.kz-large[open]){overflow:hidden}
.kz-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr));gap:var(--kz-sp-s)}
.kz-gallery>*{aspect-ratio:1;overflow:hidden;border-radius:var(--kz-r-card)}
.kz-gallery img,.kz-gallery picture{width:100%;height:100%;object-fit:cover}
/* Two in a row on a phone, also with captions. A picture that is higher than wide shows its beginning, by which people know a page; the others show all. */
.kz-gallery.tight{grid-template-columns:repeat(auto-fit,minmax(min(50% - .25rem,14rem),1fr));gap:.5rem}
.kz-gallery.tight>*{aspect-ratio:auto;overflow:visible;border-radius:0;container-type:inline-size}
.kz-gallery.tight :is(img,picture){height:auto}
.kz-gallery.tight img{max-height:100cqw;object-position:top;border-radius:var(--kz-r-card)}
.kz-tabs{display:grid;gap:var(--kz-sp-m)}
.kz-tabs>details{border-bottom:1px solid var(--kz-line)}
.kz-tabs>details>summary{cursor:pointer;list-style:none;font:var(--kz-fw-heading) var(--kz-fs-xl)/1.3 var(--kz-ff-heading);padding:.75rem 0}
.kz-tabs>details>summary::-webkit-details-marker{display:none}
.kz-tabs>details>:not(summary){padding-bottom:var(--kz-sp-m)}
.kz-tab-list{display:flex;flex-wrap:wrap;gap:.5rem;margin-bottom:var(--kz-sp-m)}
.kz-tab{display:inline-flex;align-items:center;min-height:2.75rem;padding:.4rem 1.1rem;border:1px solid var(--kz-line);border-radius:var(--kz-r-pill);font-weight:600;font-size:var(--kz-fs-s);text-decoration:none;color:var(--kz-fg)}
.kz-tab:hover{border-color:currentColor}
.kz-tab-panel:focus{outline:0}
.kz-tab-all{display:block;height:0}
@supports selector(:has(*)){
.kz-tabset>.kz-tab-panel{display:none}
.kz-tabset>.kz-tab-panel:target,.kz-tabset:not([data-kz-default]):not(:has(>:target))>.kz-tab-panel[data-kz-panel="1"],.kz-tabset[data-kz-default=all]:not(:has(>:target))>.kz-tab-panel,.kz-tabset:has(>.kz-tab-all:target)>.kz-tab-panel{display:block}
.kz-tabset:not([data-kz-default]):not(:has(>:target)) .kz-tab[data-kz-tab="1"],.kz-tabset[data-kz-default=all]:not(:has(>:target)) .kz-tab[data-kz-tab=all],.kz-tabset:has(>.kz-tab-all:target) .kz-tab[data-kz-tab=all],${TAB_ACTIVE}{background:var(--kz-primary);border-color:var(--kz-primary);color:var(--kz-primary-ink)}
}
@media print{.kz-tabset>.kz-tab-panel{display:block!important}.kz-tab-list{display:none}}
.kz-map-link{display:flex;gap:.75rem;align-items:flex-start;padding:var(--kz-sp-m);border:1px solid var(--kz-line);border-radius:var(--kz-r-card)}
.kz-map-link>.kz-i{color:var(--kz-hl);margin-top:.2rem}
/* announcement, header, footer, dock */
.kz-announce{background:var(--kz-surface-dark);color:var(--kz-on-dark);font-size:var(--kz-fs-s);text-align:center;padding:.5rem var(--kz-gutter);${DARK}}
.kz-announce a{color:var(--kz-hl);font-weight:700}
.kzh{position:relative;background:color-mix(in srgb,var(--kz-surface) 96%,transparent);border-bottom:1px solid var(--kz-border);z-index:40}
.kzh.sticky{position:sticky;top:0;backdrop-filter:saturate(1.4) blur(8px)}
.kzh-in{display:flex;align-items:center;gap:var(--kz-sp-m);min-height:4.5rem}
.kzh-brand{display:flex;align-items:center;gap:.6rem;text-decoration:none;font:var(--kz-fw-heading) var(--kz-fs-xl)/1.1 var(--kz-ff-heading);color:var(--kz-ink);margin-right:auto}
.kzh-brand img{height:2.75rem;width:auto}
.kzh-brand .kzh-logo{display:block;height:2.75rem;aspect-ratio:var(--kz-logo);min-width:0}
.kzh-brand .kzh-logo :is(picture,img){width:100%;height:100%;object-fit:contain}
.kzh-brand small{display:block;font:400 var(--kz-fs-xs)/1.3 var(--kz-ff-body);color:var(--kz-muted)}
.kzh-nav{display:flex;gap:.25rem;list-style:none;padding:0;margin:0}
.kzh-nav a{display:flex;align-items:center;min-height:2.75rem;padding:.25rem .75rem;text-decoration:none;font-weight:600;border-radius:var(--kz-r-s)}
.kzh-nav a:hover,.kzh-nav a[aria-current]{color:var(--kz-primary-text)}
.kzh-cta{display:flex;align-items:center;gap:.5rem}
.kzh-cta>.kz-btn{white-space:nowrap}
.kzh-menu{display:none}
.kzh-menu>summary{list-style:none;cursor:pointer;display:grid;place-items:center;width:2.75rem;height:2.75rem;border-radius:var(--kz-r-s)}
.kzh-menu>summary::-webkit-details-marker{display:none}
.kzh-menu[open]>nav{position:absolute;left:0;right:0;top:100%;background:var(--kz-surface);border-bottom:1px solid var(--kz-border);box-shadow:var(--kz-sh-m);padding:var(--kz-sp-s) var(--kz-gutter) var(--kz-sp-m);max-height:calc(100dvh - 11rem);overflow:auto}
.kzh-menu ul{list-style:none;margin:0;padding:0;display:grid}
.kzh-menu a{display:flex;align-items:center;min-height:3rem;text-decoration:none;font-weight:600;border-bottom:1px solid var(--kz-line)}
.kzh-sub ul{list-style:none;margin:0;padding:0 0 0 1rem}
.kzh-sub a:not([href]){cursor:default}
.kzh-menu .kzh-sub a:not([href]){color:var(--kz-muted)}
.kzh-nav>.kzh-sub{position:relative}
.kzh-nav>.kzh-sub>a::after{content:"";width:.4em;height:.4em;margin:-.2em 0 0 .5em;border:solid;border-width:0 2px 2px 0;rotate:45deg}
.kzh-nav>.kzh-sub>ul{display:none;position:absolute;top:100%;left:0;width:max-content;min-width:100%;max-width:15rem;max-height:calc(100dvh - 11rem);overflow:auto;padding:.4rem;background:var(--kz-surface);border:1px solid var(--kz-border);border-radius:var(--kz-r-m);box-shadow:var(--kz-sh-m)}
.kzh-nav>.kzh-end>ul{left:auto;right:0}
.kzh-nav>.kzh-sub:hover>ul,.kzh-nav>.kzh-sub:focus-within>ul{display:block}
.kzh-nav>.kzh-sub:has([aria-current])>a{color:var(--kz-primary-text)}
@media (hover:none){.kzh:has(.kzh-sub) .kzh-menu{display:block}}
/* The search of the header gives way before anything else does: a field where there is room, else an icon. The icon is the field itself, so that a tap opens
   the keyboard at once; whoever types has the whole field, over what stands to the left of it and on the ground of the header, whatever color that has. */
.kzh-find{container:kzh-find/inline-size;position:relative;z-index:1;align-self:stretch;flex:0 1e6 14rem;min-width:2.75rem}
.kzh-find>form{position:absolute;inset:0 0 0 auto;display:grid;align-items:center}
.kzh-find>form:focus-within{width:max(100%,14rem)}
.kzh-in:has(>.kzh-find:focus-within),.kzh-find:focus-within,.kzh-find>form:focus-within{background:inherit}
.kzh-find>form:focus-within::before{content:"";position:absolute;inset:0 -.75rem;z-index:-1;background:inherit}
.kzh-find input{min-height:2.75rem}
.kzh-find button{height:2.75rem;margin-block:auto}
/* A phone number and a button fill a header: there the menu stands closer beside a search, so that what was in one line before stays in one. */
.kzh-in:where(:has(>.kzh-find):has(>.kzh-cta>.hide-t)){gap:1rem}
:where(.kzh-in:has(>.kzh-find):has(>.kzh-cta>.hide-t)) .kzh-nav>:where(li)>a{padding-inline:.5rem}
@container kzh-find (max-width:9rem){
.kzh-find>form:not(:focus-within)>input{padding:0;opacity:0;cursor:pointer}
.kzh-find>form:not(:focus-within)>button{color:inherit;pointer-events:none}
}
.kzh-lang{font-size:var(--kz-fs-s);font-weight:600;text-decoration:none;min-height:2.75rem;display:flex;align-items:center;padding-inline:.5rem}
.kzf{background:var(--kz-surface-dark);color:var(--kz-on-dark);padding-block:var(--kz-sp-2xl) var(--kz-sp-l);${DARK}}
.kzf-grid{display:grid;grid-template-columns:2fr 1fr 1fr;gap:var(--kz-sp-l)}
.kzf-cols{grid-auto-flow:column;grid-template-columns:2fr;grid-auto-columns:1fr}
.kzf-many{grid-auto-flow:row;grid-template-columns:repeat(3,1fr)}
.kzf .kz-hours :is(th,td,td>span){white-space:nowrap}
.kzf .kz-hours td:has(>span){white-space:normal}
.kzf .kz-hours th{padding-right:.75rem}
.kzf-cols ul ul{padding:.45rem 0 0 1rem}
.kzf h2{font-size:var(--kz-fs-l);color:#fff;margin-bottom:.75rem}
.kzf-grid ul{list-style:none;padding:0;display:grid;gap:.45rem}
.kzf a{text-decoration:none}
.kzf a:hover{text-decoration:underline}
.kzf-social{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:var(--kz-sp-s)}
.kzf-social a{display:grid;place-items:center;width:2.75rem;height:2.75rem;border:1px solid var(--kz-line);border-radius:50%}
.kzf-bottom{margin-top:var(--kz-sp-xl);padding-top:var(--kz-sp-s);border-top:1px solid var(--kz-line);font-size:var(--kz-fs-s);color:var(--kz-fg-muted);display:flex;flex-wrap:wrap;align-items:center;gap:.5rem 1.5rem;justify-content:space-between}
.kz-dock{display:none}
@media (max-width:1279px){.kzf-5{grid-auto-flow:row;grid-template-columns:repeat(3,1fr)}}
@media (max-width:1199px){
.kzh-find~.kzh-cta>.hide-t{width:3rem;padding:0;gap:0;font-size:0}
.kzh-find~.kzh-cta>.hide-t .kz-i{width:1.25rem;height:1.25rem}
}
@media (max-width:1023px){
.kzf-4{grid-auto-flow:row;grid-template-columns:repeat(2,1fr)}
.kz-grid.cols-4,.kz-grid.cols-5{grid-template-columns:repeat(2,minmax(0,1fr))}
.kz-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
.kzh-nav,.hide-t{display:none!important}
.kzh-menu{display:block}
}
@media (max-width:767px){
.kz-grid.cols-2,.kz-grid.cols-3,.kz-split,.kz-steps,.kzf-grid{grid-auto-flow:row;grid-template-columns:minmax(0,1fr)}
.kz-split.reverse>:first-child{order:0}
.kz-grid.keep-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.hide-m{display:none!important}
.kzh-in{gap:var(--kz-sp-xs)}
.kzh-brand{min-width:0}
/* The button of the header stays where there is room for it beside the name; else it goes to a second line that nobody sees. */
.kzh-find~.kzh-cta{flex:1;flex-wrap:wrap;justify-content:flex-end;min-width:0;height:4.5rem;overflow:clip}
.kzh-find~.kzh-cta::before{content:"";width:1px;height:100%}
.kzh-find{order:1;flex:none;width:2.75rem}
.kzh-find~.kzh-menu{order:2}
.kzh-in:has(>.kzh-find)>.kzh-brand img{object-fit:contain;object-position:0}
.kzh-find>form:focus-within{width:calc(100vw - 2*var(--kz-gutter) - 2.75rem - var(--kz-sp-xs))}
.kzh-cta>.kz-btn.primary{min-height:2.5rem;padding:.3rem .9rem;font-size:.875rem}
.kzh-cta>.kz-btn.primary .kz-i{display:none}
.kz-dock{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:50;gap:.5rem;padding:.5rem .75rem calc(.5rem + env(safe-area-inset-bottom));background:var(--kz-surface);border-top:1px solid var(--kz-border);box-shadow:0 -6px 20px rgba(0,0,0,.08)}
.kz-dock .kz-btn{flex:1;min-height:3rem}
body.has-dock{padding-bottom:4.5rem}
}
@media (min-width:768px){.only-m{display:none!important}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
`;

/** Utility classes generated from token names: colors, font sizes, spacing, radius, shadow, typography. */
function utilities(): string {
  const o: string[] = [];
  for (const r of COLOR_ROLES) o.push(`.c-${r}{color:var(--kz-${r})}`);
  o.push('.c-primary{color:var(--kz-primary-text)}', '.c-accent{color:var(--kz-hl)}', '.c-muted{color:var(--kz-fg-muted)}', '.c-white{color:#fff}');
  for (const k of FONT_SIZES) o.push(`.fs-${k}{font-size:var(--kz-fs-${k})}`);
  for (const w of [400, 500, 600, 700, 800]) o.push(`.fw-${w}{font-weight:${w}}`);
  o.push('.ff-heading{font-family:var(--kz-ff-heading)}', '.ff-body{font-family:var(--kz-ff-body)}', '.ff-accent{font-family:var(--kz-ff-accent);font-weight:400}');
  for (const k of SPACES) {
    o.push(`.p-${k}{padding:var(--kz-sp-${k})}`, `.px-${k}{padding-inline:var(--kz-sp-${k})}`, `.py-${k}{padding-block:var(--kz-sp-${k})}`);
    o.push(`.mt-${k}{margin-top:var(--kz-sp-${k})}`, `.mb-${k}{margin-bottom:var(--kz-sp-${k})}`, `.gap-${k}{gap:var(--kz-sp-${k})}`);
  }
  for (const r of RADII) o.push(`.r-${r}{border-radius:var(--kz-r-${r})}`);
  for (const s of ['s', 'm', 'l']) o.push(`.sh-${s}{box-shadow:var(--kz-sh-${s})}`);
  o.push('.text-center{text-align:center}', '.text-left{text-align:left}', '.text-right{text-align:right}', '.uppercase{text-transform:uppercase;letter-spacing:.08em}');
  o.push('.italic{font-style:italic}', '.mx-auto{margin-inline:auto}', '.w-full{width:100%}', '.max-w-prose{max-width:46rem}', '.no-underline{text-decoration:none}', '.items-center{align-items:center}', '.justify-center{justify-content:center}', '.block{display:block}', '.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}');
  return o.join('\n');
}

let cached: string | undefined;
export function baseCss(): string {
  return (cached ??= CORE.trim() + '\n' + utilities());
}

// ---------- pages that are read from right to left ----------
/** What has a side without naming it: shades, arrows, edges and pictures. */
const TURNED = `
.kz-cover-bg::after{background:linear-gradient(270deg,color-mix(in srgb,var(--kz-surface-dark) 86%,transparent),color-mix(in srgb,var(--kz-surface-dark) 35%,transparent))}
.kz-video-btn[data-off]::before{margin:0 0 0 .15rem}
.kz-form select{background-position:.8rem 55%,1.15rem 55%}
.kz-meta{clip-path:inset(-.4rem .9rem -.4rem -.4rem)}
.kz-toc a[aria-current]{box-shadow:inset -2px 0 var(--kz-hl)}
@media (min-width:1024px){.kz-read>.kz-toc a:not([aria-current]){box-shadow:inset -1px 0 var(--kz-line)}}
.kz-turn[rel=prev] small::before{rotate:-45deg}
.kz-turn[rel=next] small::after{rotate:135deg}
.kzh-in:has(>.kzh-find)>.kzh-brand img{object-position:100%}
`;
const SIZE = '[^\\s();}]+(?:\\([^\\s()]*\\))?';
/**
 * The base CSS for such a page: what stands on one side stands on the other one, and no space tears its joined letters apart. Of the utilities each keeps its side:
 * whoever writes "text-right" on the page means the right.
 */
const turned = () => (CORE.trim()
  .replace(/(?<=[;{](?:(?:margin|padding|border)-)?)(?:left|right)(?=:)|(?<=text-align:)(?:left|right)/g, (side) => (side === 'left' ? 'right' : 'left'))
  .replace(new RegExp(`(?<=[;{](?:margin|padding|inset):)(${SIZE}) (${SIZE}) (${SIZE}) (${SIZE})(?=[;}])`, 'g'), '$1 $4 $3 $2')
  + TURNED + utilities()).replace(/letter-spacing:[^;}]+/g, 'letter-spacing:0');

// ---------- per-page pruning ----------
// The base CSS is inlined in every page; rules whose selectors need a class the page does not use are left out (G11).

interface CssRule { prelude: string; body?: string; children?: CssRule[]; selectors?: { text: string; needs: string[] }[] }

/** Remove :not(…) arguments (balanced parentheses): classes inside them are not required for a match. */
function withoutNot(sel: string): string {
  let out = '';
  for (let i = 0; i < sel.length; i++) {
    if (sel.startsWith(':not(', i)) {
      let depth = 0;
      for (i += 4; i < sel.length; i++) {
        if (sel[i] === '(') depth++;
        else if (sel[i] === ')' && --depth === 0) break;
      }
      continue;
    }
    out += sel[i];
  }
  return out;
}

/** Split a selector list at top-level commas. */
function splitSelectors(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of prelude) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Parse the platform's own CSS (plain rules, @media / @supports blocks, no nesting inside rule bodies). */
function parseRules(css: string): CssRule[] {
  const rules: CssRule[] = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const prelude = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    for (; j < css.length && depth; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
    }
    const inner = css.slice(open + 1, j - 1);
    if (prelude.startsWith('@')) rules.push({ prelude, children: parseRules(inner) });
    else rules.push({ prelude, body: inner, selectors: splitSelectors(prelude).map((text) => ({ text, needs: [...withoutNot(text).replace(/\[[^\]]*\]/g, '').matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]!) })) });
    i = j;
  }
  return rules;
}

function emitRules(rules: CssRule[], has: (c: string) => boolean): string {
  const out: string[] = [];
  for (const r of rules) {
    if (r.children) {
      const inner = emitRules(r.children, has);
      if (inner) out.push(`${r.prelude}{\n${inner}\n}`);
      continue;
    }
    const kept = r.selectors!.filter((x) => x.needs.every(has)).map((x) => x.text);
    if (kept.length) out.push(`${kept.join(',')}{${r.body}}`);
  }
  return out.join('\n');
}

const rulesOf = (css: string) => parseRules(css.replace(/\/\*[\s\S]*?\*\//g, ''));
let parsed: CssRule[] | undefined, parsedTurned: CssRule[] | undefined;
const baseRules = () => (parsed ??= rulesOf(baseCss()));
const prunedCache = new Map<string, string>();
/**
 * Base CSS for one page: only rules whose selectors can match the classes used in the page (`pageClasses`). Rules
 * without classes (element selectors, :focus-visible…) always stay. Memoized per class set. `rightToLeft`: how the page is read.
 */
export function baseCssFor(pageClasses: Iterable<string>, rightToLeft = false): string {
  const set = new Set(pageClasses);
  const key = (rightToLeft ? '< ' : '') + [...set].sort().join(' ');
  let hit = prunedCache.get(key);
  if (hit === undefined) {
    hit = emitRules(rightToLeft ? (parsedTurned ??= rulesOf(turned())) : baseRules(), (c) => set.has(c));
    if (prunedCache.size > 500) prunedCache.clear();
    prunedCache.set(key, hit);
  }
  return hit;
}

/** Class names used in an HTML string (class="…" attributes). */
export function classesInHtml(html: string): Set<string> {
  const out = new Set<string>();
  for (const m of html.matchAll(/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) for (const c of (m[1] ?? m[2] ?? m[3]!).split(/\s+/)) if (c) out.add(c);
  return out;
}

let classSet: Set<string> | undefined;
/** Every class name defined by the base CSS. */
export function knownClasses(): Set<string> {
  return (classSet ??= classesIn(baseCss()));
}
/** Class names defined in a stylesheet (selectors only, not url() or values). */
export function classesIn(css: string): Set<string> {
  const out = new Set<string>();
  const noStrings = css.replace(/url\([^)]*\)/g, '').replace(/"[^"]*"|'[^']*'/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const block of noStrings.split('}')) {
    const sel = block.split('{').slice(-2, -1)[0] ?? '';
    for (const m of sel.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) out.add(m[1]!);
  }
  return out;
}

/** The compounds of a selector: ".a > .b.c" has ".a" and ".b.c". */
function compoundsOf(sel: string): string[] {
  let depth = 0, out = '';
  for (const ch of sel.replace(/\s+/g, ' ')) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    out += depth === 0 && ' >+~'.includes(ch) ? '\n' : ch;
  }
  return out.split('\n').filter(Boolean);
}
/** Without pseudo-classes and pseudo-elements. Those that name a class, an id or an attribute stay: they pick other elements. */
const withoutPseudo = (compound: string) => compound.replace(/::?[\w-]+(\([^.#[]*\))?/g, '');

let modifierParts: Map<string, Set<string>> | undefined;
/** Classes that the base CSS uses only on top of a part, like "top" in .kz-split.top, with the parts that have them. */
function modifiers(): Map<string, Set<string>> {
  if (modifierParts) return modifierParts;
  modifierParts = new Map();
  const walk = (rules: CssRule[]) => {
    for (const r of rules) {
      if (r.children) walk(r.children);
      for (const { text } of r.selectors ?? []) for (const compound of compoundsOf(text)) {
        const part = withoutPseudo(withoutNot(compound));
        for (const [, name] of part.matchAll(/(?<=.)\.((?!kz)[a-zA-Z][\w-]*)/g)) modifierParts!.set(name!, (modifierParts!.get(name!) ?? new Set()).add(part));
      }
    }
  };
  walk(baseRules());
  return modifierParts;
}

/** Rules for something of the site's own that also hit the platform's parts, because all they name is a modifier: ".top", not ".kz-split.top". */
function modifierWarnings(css: string): string[] {
  const found = new Map<string, Set<string>>();
  const plain = css.replace(/\/\*[\s\S]*?\*\/|"[^"\\]*(?:\\[\s\S][^"\\]*)*"|'[^'\\]*(?:\\[\s\S][^'\\]*)*'|url\([^"')]*\)/gi, (m) => (m.startsWith('/*') ? '' : '""'));
  // What stands before a "{" is a selector, also in @media and nested in another rule, or an at-rule.
  for (const before of plain.split('{').slice(0, -1)) {
    const prelude = before.slice(Math.max(before.lastIndexOf('}'), before.lastIndexOf(';')) + 1).trim();
    if (prelude.startsWith('@')) continue;
    for (const sel of splitSelectors(prelude)) {
      const last = withoutPseudo(compoundsOf(sel).at(-1) ?? '');
      if (!/^\*?(\.[\w-]+)+$/.test(last)) continue;
      const names = [...new Set(last.split('.').slice(1))];
      if (!names.every((n) => modifiers().has(n))) continue;
      const key = names.join('.');
      found.set(key, (found.get(key) ?? new Set()).add(sel.replace(/\s+/g, ' ')));
    }
  }
  return [...found].map(([key, selectors]) => {
    const names = key.split('.');
    const parts = [...new Set(names.flatMap((n) => [...modifiers().get(n)!]))].join(', ');
    return `${[...selectors].join(', ')}: the platform uses "${names.join('", "')}" for parts of its own, ${parts}, and this changes them too. Combine it with the kz- class as written here, or take another name for something of your own, like .my-${names[0]}.`;
  });
}

/** Mistakes in a site stylesheet that do not break it but silently undo a declaration or change parts of the platform. */
export function cssWarnings(css: string): string[] {
  const out: string[] = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = m[2]!.split(';').map((d) => d.split(':')[0]!.trim().toLowerCase());
    for (const v of ['font-variant-numeric', 'font-feature-settings', 'font-weight', 'font-family', 'line-height', 'font-size']) {
      const at = decls.indexOf(v);
      if (at >= 0 && decls.indexOf('font', at + 1) > at) out.push(`${m[1]!.trim()}: "font:" after "${v}" resets it. Put the font shorthand first.`);
    }
  }
  return [...out, ...modifierWarnings(css)];
}

/** Text of CSS with its escapes read: "u\72l" is "url". */
const cssText = (s: string) => s.replace(/\\(?:([0-9a-f]{1,6})\s?|(\n)|([\s\S]))/gi, (_, hex?: string, line?: string, char?: string) =>
  (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : line ? '' : char!));

/** Functions that load an address which they get as a string, without url(). */
const LOADERS = /^(-webkit-)?(image-set|image|cross-fade|src)$/;
/** Functions that stand for a value written somewhere else, which can be such a string. */
const STAND_INS = /^(var|env|attr|if|inherit|--.*)$/;

/** The addresses that a stylesheet loads: those in url() and the strings of LOADERS. `hidden`: what stands for one, so that nobody can tell. */
function cssAddresses(source: string): { addresses: string[]; hidden?: string } {
  const css = source.replace(/\r\n?|\f/g, '\n');
  // Comments, strings, names (with the bracket of a function), other brackets and escapes.
  const token = /\/\*[\s\S]*?(?:\*\/|$)|"((?:[^"\\\n]|\\[\s\S])*)"?|'((?:[^'\\\n]|\\[\s\S])*)'?|((?:[\w-]|[^\0-\x7f]|\\[0-9a-f]{1,6}\s?|\\[^\n0-9a-f])+)(\(?)|[()]|\\[\s\S]/gi;
  const out: string[] = [];
  let hidden: string | undefined;
  const open: string[] = []; // the functions around the current place
  for (let m = token.exec(css); m; m = token.exec(css)) {
    const text = m[1] ?? m[2];
    if (text !== undefined) {
      if (open.at(-1) === 'url' || (open.at(-1) !== 'type' && open.some((f) => LOADERS.test(f)))) out.push(cssText(text).trim());
    } else if (m[4] || m[0] === '(') {
      const name = cssText(m[3] ?? '').toLowerCase(), around = open.findLast((f) => f && !STAND_INS.test(f));
      if (STAND_INS.test(name) && around && LOADERS.test(around)) hidden ??= `${name}() in ${around}()`;
      open.push(name);
      if (open.at(-1) !== 'url') continue;
      const bare = /\s*(?!["'\s])([^)]*)/y; // url(/media/a.png)
      bare.lastIndex = token.lastIndex;
      const address = bare.exec(css);
      if (address) { out.push(cssText(address[1]!).trim()); token.lastIndex = bare.lastIndex; }
    } else if (m[0] === ')') open.pop();
  }
  return { addresses: out, ...(hidden ? { hidden } : {}) };
}

/** Safety checks for the site stylesheet (agents write it). Returns a problem or undefined. */
export function cssProblem(css: string): string | undefined {
  if (/<\/?style|<\/?script|<!--/i.test(css)) return 'contains HTML tags';
  if (/expression\s*\(|javascript:|(?<![\w-])behavior\s*:|-moz-binding/i.test(css)) return 'contains script-like values';
  if (/@import/i.test(css)) return 'uses @import (load fonts through tokens instead)';
  const { addresses, hidden } = cssAddresses(css);
  for (const address of addresses) if (!/^(\/media\/|data:image\/|#)/i.test(address)) return `loads "${address.slice(0, 100)}", which is not under /media/`;
  if (hidden) return `uses ${hidden}, which hides the address that is loaded`;
  return undefined;
}
