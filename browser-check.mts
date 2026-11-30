import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const cdp=new URL(process.env.ARTIFACT_TEST_CDP || "http://127.0.0.1:9222");
assert.equal(cdp.hostname,"127.0.0.1","Use a local headless Chromium debugging port");
const browser=await (await fetch(new URL("/json/version",cdp))).json() as {webSocketDebuggerUrl:string};
const ws=new WebSocket(browser.webSocketDebuggerUrl);
await new Promise<void>((resolve,reject)=>{ws.addEventListener("open",()=>resolve(),{once:true});ws.addEventListener("error",reject,{once:true});});
let seq=0;
const pending=new Map<number,(r:any)=>void>();
ws.addEventListener("message",e=>{const r=JSON.parse(String(e.data));pending.get(r.id)?.(r);if(process.env.BROWSER_DEBUG){if(r.method==="Network.responseReceived")console.error(r.params.type,r.params.response.status,new URL(r.params.response.url).pathname);if(r.method==="Log.entryAdded")console.error(r.params.entry.text);}});
function call(method:string,params:Record<string,unknown>={},sessionId?:string):Promise<any>{
  const id=++seq;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error("CDP timeout: "+method));},8000);
    pending.set(id,r=>{pending.delete(id);clearTimeout(timer);if(r.error)reject(Error(r.error.message));else resolve(r.result);});
    ws.send(JSON.stringify({id,method,params,sessionId}));
  });
}
const {browserContextId}=await call("Target.createBrowserContext");
const dir=await mkdtemp(join(tmpdir(),"artifact-browser-")),secret=randomBytes(32).toString("hex");
const mf=new Miniflare({...convertV4MiniflareOptions({host:"127.0.0.1",modules:true,scriptPath:".cloudflare/output/v0/workers/default/bundle/index.js",compatibilityDate:"2026-10-19",r2Buckets:["FILES"],durableObjects:{APPROVALS:{className:"Approvals",useSQLite:true},ROOMS:{className:"LiveRoom",useSQLite:true}},bindings:{PUBLIC_ORIGIN:"https://artifact.arhen.dev",OWNER_GITHUB_ID:"1",SESSION_SECRET:secret,GITHUB_CLIENT_SECRET:"fixture",UPLOAD_TOKEN:"fixture"}}),resourcePersistencePath:dir});
try {
  const origin=(await mf.ready).origin;
  async function post(path:string,token:string,data?:unknown){
    const r=await fetch(origin+path,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(data)});
    assert.ok(r.ok,path+" returned "+r.status);return r.json() as Promise<any>;
  }
  const {room,agents}=await post("/api/builds?name=Browser+fixture","fixture");
  const edit=(i:number,find:string,replace:string,extra={})=>post(room+"/edit",agents[i].token,{find,replace,...extra});
  const source='<!doctype html><html><head><style>body{background:salmon}</style></head><body><h1 id="title">Proof A</h1><script>const report=()=>parent.postMessage({proof:document.querySelector("h1").textContent},"*");new MutationObserver(report).observe(document.body,{childList:true,subtree:true,characterData:true});report()</script></body></html>';
  await edit(0,"",source,{target:"title"});
  const expiry=Date.now()+120000;
  const cookie=expiry+"."+createHmac("sha256",secret).update("artifact-session:1:"+expiry).digest("hex");
  async function tab(path:string,signedIn=true){
    const {targetId}=await call("Target.createTarget",{url:"about:blank",browserContextId});
    const {sessionId}=await call("Target.attachToTarget",{targetId,flatten:true});
    const send=(method:string,params={})=>call(method,params,sessionId);
    await send("Page.enable");await send("Log.enable");await send("Network.enable");if(signedIn)await send("Network.setCookie",{url:origin,name:"__Host-session",value:cookie,secure:true,httpOnly:true,path:"/"});
    else await send("Network.clearBrowserCookies");
    await send("Page.addScriptToEvaluateOnNewDocument",{source:'if(window===top)addEventListener("message",e=>{if(e.source===document.querySelector("iframe")?.contentWindow && e.data?.proof){window.lastProof=e.data.proof;window.proofs=(window.proofs||0)+1}})'});
    await send("Page.navigate",{url:origin+path});
    const evaluate=async(expr:string)=>(await send("Runtime.evaluate",{expression:expr,returnByValue:true})).result.value;
    return Object.assign(evaluate,{activate:()=>send("Page.bringToFront")});
  }
  const [watch,desk]=await Promise.all([tab(room),tab(room+"/workbench")]);
  async function until(fn:()=>Promise<unknown>,reason:string){for(let i=0;i<240;i++){if(await fn())return;await sleep(20);}throw Error(reason);}
  await until(()=>desk("document.querySelector('#connection')?.textContent==='Live' && !!document.querySelector('.cm-content')"),"Workbench did not sync");
  await watch.activate();
  await until(()=>watch("window.lastProof==='Proof A'"),"Artifact did not render");
  assert.ok(await watch("document.querySelector('header a').pathname==='/' && document.querySelector('header').getBoundingClientRect().bottom===document.querySelector('iframe').getBoundingClientRect().top && document.querySelector('#pins').getBoundingClientRect().top===document.querySelector('iframe').getBoundingClientRect().top"));
  const elapsed:number[]=[];
  for(let i=0;i<5;i++){
    const a="Proof "+String.fromCharCode(65+i),b="Proof "+String.fromCharCode(66+i),start=performance.now();
    await edit(i%2,a,b,{target:"title",status:"Typing"});
    await until(()=>watch("window.lastProof==="+JSON.stringify(b)),"Visible edit missing");
    elapsed.push(performance.now()-start);
  }
  console.log("Two real agents / two browser tabs; edit → visible document (ms):",elapsed.map(Math.round).join(", "));
  await until(()=>watch("document.querySelectorAll('#pins .pin').length===2"),"Two agent target pins missing");
  await desk.activate();
  await until(()=>desk("document.querySelectorAll('.cm-editor .caret').length===2"),"Two source carets missing").catch(async e=>{throw Error(e.message+"; "+await desk("document.getElementById('agents')?.textContent+'; '+document.querySelector('.cm-content')?.innerHTML"));});
  await watch.activate();
  const before=await watch("window.proofs");
  await Promise.all(agents.map((a:{token:string},i:number)=>post(room+"/presence",a.token,{status:"Designing",pointer:{x:.2+i*.3,y:.2}})));
  await until(()=>watch("[...document.querySelectorAll('.pin')].some(p=>p.textContent.includes('Structure')) && [...document.querySelectorAll('.pin')].some(p=>p.textContent.includes('Design'))"),"Viewer missing simultaneous named cursors");
  await until(()=>desk("document.querySelector('#agents')?.textContent.includes('Designing')"),"Workbench missing agent activity");
  assert.equal(await watch("new Set([...document.querySelectorAll('.pin')].map(p=>p.style.getPropertyValue('--ink'))).size"),2);
  const cursorX="[...document.querySelectorAll('.pin')].find(p=>p.textContent.includes('Design'))?.getBoundingClientRect().left";
  const left=await watch(cursorX);
  await post(room+"/presence",agents[1].token,{status:"Designing",pointer:{x:.85,y:.72}});
  await until(async()=>await watch(cursorX)>left+20,"Design pointer did not move").catch(async e=>{throw Error(e.message+"; before "+left+"; after "+await watch(cursorX)+"; "+await watch("document.getElementById('pins')?.outerHTML"));});
  assert.equal(await watch("window.proofs"),before,"Presence reloaded the artifact");
  console.log("Named pointers and activity arrived without reloading the artifact.");
  await watch("document.querySelector('header a').click()");
  await until(()=>watch("location.pathname==='/' && document.body.classList.contains('home')"),"Return link did not reach the homepage");
  const publicRoom=await post("/api/builds?name=Public+fixture&visibility=public","fixture");
  await post(publicRoom.room+"/edit",publicRoom.agents[0].token,{find:"",replace:source});
  const anonymous=await tab(publicRoom.room,false);
  await anonymous.activate();
  await until(()=>anonymous("window.lastProof==='Proof A'"),"Anonymous public draft did not render");
  await post(publicRoom.room+"/edit",publicRoom.agents[0].token,{find:"Proof A",replace:"Public progress",target:"title",status:"Revising"});
  await until(()=>anonymous("window.lastProof==='Public progress' && document.getElementById('live-status')?.textContent.includes('Revising')"),"Anonymous watcher missed a live edit or agent activity");
  console.log("Public watch: signed-out viewer saw the live edit and agent activity.");
} finally {
  try{await call("Target.disposeBrowserContext",{browserContextId});}finally{ws.close();await mf.dispose();await rm(dir,{recursive:true,force:true});}
}
