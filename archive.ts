export type Shelf = "home" | "public" | "private" | "live";
export const isArchive = (env: Env) => env.PUBLIC_ORIGIN === "https://artifact.arhen.dev";

const links = [["public","/public","Public"],["private","/private","Private"],["live","/live","Live drafts"]] as const;
export const mark = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="111 67 800 800" width="33" height="33" aria-hidden="true"><path fill="#205746" d="M513 131 766 566 513 390 405 585H540L566 713H371L335 790H158Z"/><path fill="#db632d" d="M536 442 864 676 759 682 835 802H717L667 731 609 797Z"/></svg>';

export const returnBanner = `<header class="return-bar"><style>.return-bar{flex:none;background:#f7f4e9;color:#173e32;border-bottom:1px solid #bbc2af;padding-inline:clamp(1rem,4vw,4.4rem);font:600 .875rem/1.4 system-ui,sans-serif}.return-bar a{display:inline-flex;align-items:center;gap:.5rem;min-height:44px;color:inherit;text-decoration:none}.return-bar a:hover{text-decoration:underline;text-underline-offset:.2em}.return-bar a:focus-visible{outline:2px solid #a64118;outline-offset:1px}.return-bar svg{width:23px;height:23px}</style><a href="/">${mark}Back to Artifact</a></header>`;

function tidePrint() {
  const lines = Array.from({length:50},(_,i)=>{
    const points = Array.from({length:56},(_,j)=>{
      const x=j*10, y=115+i*3.15+19*Math.sin(x/67+i*.08)+6*Math.cos(x/31+i*.02)+28*Math.sin(x/133-i*.043);
      return x+","+y.toFixed(1);
    });
    return '<polyline points="'+points.join(" ")+'"/>';
  });
  const plane=(name:string,shapes:string)=>`<div class="plane ${name}"><svg viewBox="0 0 550 300" preserveAspectRatio="xMidYMin slice">${shapes}</svg></div>`;
  const sea=(start:number,end:number)=>`<g stroke="#214d3d" stroke-width="1.25" fill="none">${lines.slice(start,end).join("")}</g>`;
  return `<div class="scenery" aria-hidden="true">${plane("sun",'<circle cx="345" cy="107" r="64" fill="#df6c38"/>')}${plane("far",sea(0,14))}${plane("middle",sea(14,32))}${plane("near",sea(32,50))}</div>`;
}
let cover: string | undefined;

const tokens='--paper:#f7f4e9;--ink:#173e32;--forest:#205746;--orange:#dc6436;--muted:#536459;--rule:#bbc2af;--serif:Georgia,"Times New Roman",serif;--mono:ui-monospace,monospace';

export function editionBar(title:string,actions:string,hosted:boolean){
  const brand=hosted?`<a class="edition-brand" href="/" aria-label="Back to Artifact">${mark}<span>Artifact</span></a>`:"";
  return `<header class="edition-bar">${brand}<strong class="edition-title" title="${title}">${title}</strong>${actions}</header>`;
}
export const editionStyle=`
.edition-bar{${tokens};--gutter:clamp(.75rem,2.2vw,2.25rem);--bar:3.5rem;box-sizing:border-box;flex:none;display:flex;align-items:center;gap:1rem;height:var(--bar);padding-inline:var(--gutter);color:var(--ink);background:var(--paper);border-bottom:1px solid var(--rule);font:500 .875rem/1.35 system-ui,sans-serif}
.edition-bar *{box-sizing:border-box}.edition-bar a{color:inherit;text-decoration:none}.edition-bar :focus-visible{outline:2px solid #a64118;outline-offset:2px}
.edition-brand,.edition-trigger,.edition-download{display:inline-flex;flex:none;align-items:center;justify-content:center;gap:.45rem;min-height:44px;white-space:nowrap}
.edition-brand{font:700 1.25rem/1 var(--serif);letter-spacing:-.04em}.edition-brand svg{width:25px;height:25px}
.edition-title{min-width:0;flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font:500 1.05rem/1.25 var(--serif)}.edition-brand+.edition-title{border-inline-start:1px solid var(--rule);padding-inline-start:1rem}
.edition-trigger,.edition-download{font:600 .8125rem/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation}.edition-trigger{anchor-name:--versions;border:0;background:none;color:inherit;padding:0}
.edition-trigger span{display:inline-flex;align-items:center;gap:.45rem;padding:.45rem .65rem;border:1px solid var(--rule);border-radius:4px}.edition-trigger b,.edition-trigger i{font:inherit}.edition-trigger i{display:none}.edition-trigger svg,.edition-download svg{width:1rem;height:1rem}.edition-download{gap:.4rem}
.edition-history{position:fixed;inset:calc(var(--bar) - 3px) var(--gutter) auto auto;margin:0;width:min(18.5rem,calc(100vw - 2 * var(--gutter)));max-height:min(24rem,calc(100dvh - var(--bar) - 1rem));overflow:auto;overscroll-behavior:contain;padding:.9rem .6rem .55rem;color:var(--ink);background:#fffdf5;border:1px solid var(--rule);border-radius:6px;font:500 .86rem/1.4 system-ui,sans-serif}
@supports (right:anchor(right)){.edition-history{position-anchor:--versions;right:max(var(--gutter),min(anchor(right),calc(100vw - 18.5rem - var(--gutter))))}}
.edition-history h2{font:normal 1.25rem/1.3 var(--serif);margin:0 .55rem .6rem}.edition-history a{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.4rem .55rem;min-height:44px;border-radius:3px}.edition-history a[aria-current]{background:#e9eddf;font-weight:650}.edition-history h3{font:600 .72rem/1.4 system-ui,sans-serif;color:var(--muted);margin:.8rem .55rem .15rem}.edition-history time{font:.84rem/1.4 var(--mono)}.edition-history small{font:500 .75rem/1.4 system-ui,sans-serif;color:var(--muted)}.edition-history .follow{border-bottom:1px solid var(--rule);border-radius:0;margin-bottom:.3rem}.edition-history a:focus-visible{outline-offset:-2px}
@media(hover:hover){.edition-trigger:hover span,.edition-history a:hover{background:#e9eddf}.edition-download:hover,.edition-brand:hover{text-decoration:underline;text-underline-offset:.2em}}
@media(max-width:36rem){.edition-bar{--gutter:.75rem;--bar:3.25rem;gap:.6rem}.edition-brand span,.edition-download span,.edition-trigger b{display:none}.edition-trigger i{display:inline}.edition-brand,.edition-download{min-width:44px}.edition-brand+.edition-title{border:0;padding:0}.edition-title{font-size:1rem}.edition-trigger span{padding:.45rem}.edition-history{right:var(--gutter);left:auto}}
`;

const css = `
:root{color-scheme:light;${tokens};color:var(--ink);background:var(--paper);font:100%/1.55 system-ui,sans-serif}
*{box-sizing:border-box}body{margin:0}a{color:inherit;text-underline-offset:.2em}a:hover{text-decoration-color:var(--orange)}:focus-visible{outline:3px solid #a64118;outline-offset:3px}::selection{background:var(--forest);color:white}
.shell,main,footer{max-width:90rem;margin-inline:auto;padding-inline:clamp(1rem,4vw,4.4rem)}.shell{min-height:4.3rem;display:flex;justify-content:space-between;align-items:center;gap:.5rem;border-bottom:1px solid var(--rule)}
.brand{display:flex;align-items:center;gap:.35rem;text-decoration:none;font:bold 1.65rem var(--serif);letter-spacing:-.04em}.shell nav,.actions{display:flex;align-items:center;flex-wrap:wrap;gap:clamp(.75rem,2.8vw,2.25rem)}nav a{font-size:.88rem;text-decoration:none;padding:.55rem 0}nav a[aria-current]{box-shadow:inset 0 -2px var(--orange)}
.skip{position:absolute;transform:translateY(-160%);margin:.4rem;padding:.4rem;background:var(--paper)}.skip:focus{transform:none;z-index:5}main{min-height:calc(100svh - 9rem);padding-block:clamp(1.6rem,4vw,4rem);overflow-wrap:anywhere}footer{border-top:1px solid var(--rule);padding-block:1rem;color:var(--muted);font:.8rem var(--mono)}
h1,h2{font:400 clamp(2.7rem,5.8vw,5.6rem)/1.02 var(--serif);letter-spacing:-.04em;margin:0 0 .35em}h2{font-size:clamp(1.8rem,3vw,2.6rem)}p{max-width:68ch;margin:.65em 0 1em}
body{isolation:isolate;min-height:100svh}.home,.library{background:#ede7ce}.scenery{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden}.scenery{background:#ede7ce}.plane{position:absolute;inset:0 -4%;transform-origin:55% 60%}.scenery svg{width:100%;height:100%;display:block}
.motion{display:none}
@media(prefers-reduced-motion:no-preference){
.home .far{animation:swell 13s ease-in-out -2s infinite alternate;--drift:1.3%;--rise:-.8%;--stretch:1.016}
.home .middle{animation:swell 16s ease-in-out -7s infinite alternate;--drift:2%;--rise:-1.15%;--stretch:1.024}
.home .near{animation:swell 11s ease-in-out -4s infinite alternate;--drift:2.7%;--rise:-1.5%;--stretch:1.032}
.home .sun{animation:sunset 42s ease-in-out -6s infinite alternate}
@keyframes swell{from{transform:translate3d(calc(-1 * var(--drift)),0,0) scaleY(1)}to{transform:translate3d(var(--drift),var(--rise),0) scaleY(var(--stretch))}}
@keyframes sunset{from{transform:translate3d(-.35%,-1%,0)}to{transform:translate3d(.8%,2.5%,0)}}
.motion{position:fixed;right:clamp(1rem,4vw,4rem);bottom:1rem;z-index:1;display:flex;align-items:center;gap:.45rem;background:var(--paper);color:var(--ink);border:1px solid var(--rule);border-radius:2px;padding:.45rem .7rem;cursor:pointer;font:.78rem var(--mono)}
.motion input{accent-color:var(--forest);margin:0}.home:has(.motion input:checked) .plane{animation-play-state:paused}
}.home .scenery{top:35svh}.home .shell{border-bottom-color:#173e3240}.home main{min-height:0;padding-top:clamp(1.5rem,4.5svh,4rem)}.home h1{font-size:clamp(2.2rem,5.4vw,5.3rem);margin-bottom:.15em}.home p{font-size:clamp(1rem,1.5vw,1.2rem);margin-top:.25rem}.home p a{font-weight:600}
.library .scenery{opacity:.24;filter:blur(9px);inset:-16px}.library{background:var(--paper)}.library .index,.library .empty{background:#f7f4e9e8}.library .index li,.library .empty{padding-inline:clamp(.5rem,2vw,1.5rem)}.library .shell,.library footer{background:#f7f4e9cc}
.meta,time{font:.82rem/1.55 var(--mono);color:var(--muted);font-variant-numeric:tabular-nums}
.index{list-style:none;counter-reset:record;margin:.5rem 0 1.5rem;padding:0;border-top:1px solid var(--rule)}.index li{counter-increment:record;display:grid;grid-template-columns:2.5rem minmax(0,1fr) auto;gap:.5rem 1rem;align-items:baseline;padding:.95rem 0;border-bottom:1px solid var(--rule)}.index li::before{content:counter(record,decimal-leading-zero);color:var(--muted);font:.8rem var(--mono)}.index a{font:1.35rem/1.25 var(--serif);text-decoration:none}.index small,.index small a{font:.82rem/1.55 var(--mono);color:var(--muted)}.index li:hover a,.index a:focus-visible{text-decoration:underline}.empty{border-block:1px solid var(--rule);max-width:none;padding:1.5rem 0}
button,.button{font:600 .9rem/1.4 system-ui,sans-serif;cursor:pointer;text-decoration:none;display:inline-block;background:var(--forest);color:var(--paper);border:1px solid var(--forest);border-radius:2px;padding:.65rem 1rem}button:hover,.button:hover{background:var(--ink)}button:disabled{opacity:.65;cursor:wait}
input,select{font:inherit;color:inherit;max-width:100%;min-width:0;border:1px solid var(--muted);background:#fffdf5;padding:.5rem .65rem;border-radius:2px}label{display:grid;gap:.35rem;font-size:.9rem}.formrow{display:flex;flex-wrap:wrap;gap:.7rem;align-items:end}form{margin-block:1rem}.measure{max-width:46rem}.measure input[name=code]{width:13ch;letter-spacing:.12em;font-family:var(--mono)}output{display:block}
iframe{width:100%;height:70vh;display:block;border:1px solid var(--rule);background:white;margin:1rem 0}.workbench{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(17rem,.85fr);gap:clamp(1rem,3vw,3rem);align-items:start}.workbench aside,.workbench figure{min-width:0}.proof{margin:0;padding:clamp(.6rem,1.5vw,1.4rem);background:#ece9db}.proof figcaption{margin-top:.55rem}
#stage{position:relative}#stage iframe{margin:0}#pins{position:absolute;inset:0;overflow:hidden;pointer-events:none}.pin{position:absolute;left:0;top:0;font:600 13px/1.4 system-ui;color:white;background:var(--ink);padding:2px 7px;border-radius:0 4px 4px;transform:translateY(9px)}.pin:before{content:"";position:absolute;left:0;top:-9px;width:8px;height:10px;background:var(--ink);clip-path:polygon(0 0,100% 100%,0 100%)}#agents{display:flex;flex-wrap:wrap;gap:.6rem}#agents span{border-bottom:2px solid var(--ink)}.caret{border-left:2px solid var(--ink);color:var(--ink);font:600 11px system-ui}
details{border-top:1px solid var(--rule);padding:.7rem 0}summary{cursor:pointer;font-weight:600}#editor{margin:.6rem 0;background:#fffdf6;border:1px solid var(--rule)}.cm-editor{max-height:50vh}.cm-scroller{overflow:auto}#history{padding-left:1.5rem}#history:empty{display:none}#notice:not(:empty){margin-top:1rem;padding:.6rem;border:1px solid var(--rule)}[hidden]{display:none!important}
@media(max-width:760px){.workbench{grid-template-columns:minmax(0,1fr)}.home .scenery svg{width:max(100%,95svh);position:absolute;left:61%;transform:translateX(-61%)}.workbench iframe{height:58vh}}
@media(max-width:480px){.shell{min-height:3.7rem}.brand{font-size:1.35rem}.brand svg{width:25px;height:25px}.shell nav a{font-size:.8rem}.index li{grid-template-columns:1.6rem minmax(0,1fr);gap:.25rem .65rem}.index time,.index small{grid-column:2}}
`;

export function archiveDocument(safeTitle: string, body: string, shelf: Shelf) {
  const home=shelf==="home", library=shelf==="public" || shelf==="private";
  const nav=links.filter(([id])=>!home || id!=="live").map(([id,path,label])=>`<a href="${path}"${shelf===id?' aria-current="page"':""}>${label}</a>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle} · Artifact</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${css}</style></head><body class="${home ? "home" : library ? "library" : "studio"}">${home || library ? cover ??= tidePrint() : ""}<a class="skip" href="#content">Skip to content</a><header class="shell"><a class="brand" href="/">${mark}Artifact</a><nav aria-label="Library">${nav}</nav></header>${home ? '<label class="motion"><input type="checkbox">Pause motion</label>' : ""}<main id="content"><h1>${safeTitle}</h1>${body}</main>${home ? "" : "<footer>Artifact / The Working Archive</footer>"}</body></html>`;
}
