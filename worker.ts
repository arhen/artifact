import { esc, fileCard, publicHead, shareCard, type Card } from "./metadata.ts";
import { archiveDocument, editionBar, editionStyle, isArchive, mark, returnBanner, type Shelf } from "./archive.ts";

export const configuredOwner = (env: Env) => /^[1-9]\d{0,19}$/.test(env.OWNER_GITHUB_ID ?? "");
const MAX = 8 * 1024 * 1024;
const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const route = new RegExp("^/(public|private)/(" + uuid + ")(/preview|/download)?$");
const seriesRoute=/^\/(public|private)\/series\/([a-f0-9]{64})$/;
const shareRead = new RegExp("^/s/([0-9a-fA-F]{1,128})(/preview|/download)?$");
const shareManage = new RegExp("^/private/(" + uuid + ")/shares$");
const shareRevoke = new RegExp("^/shares/([0-9a-f]{64})/revoke$");
const shareTarget = new RegExp("^private/" + uuid + "$");
const shareDeny = () => reply("Not found.",404);
const shareTTL: Record<string,number> = {seconds:1000,minutes:60000,hours:3600000,days:86400000,weeks:604800000};
const encoder = new TextEncoder();
const baseCSP = "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const sandbox = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
const mime = new Map(Object.entries({html:"text/html",htm:"text/html",txt:"text/plain",md:"text/plain",json:"text/plain",csv:"text/plain",svg:"image/svg+xml",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp"}));
function reply(body: BodyInit | null, status = 200, headers: Record<string,string> = {}) {
  return new Response(body,{status,headers:{"Cache-Control":"private, no-store","Content-Security-Policy":baseCSP,"Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin",...headers}});
}
function viewer(title: string, src: string|null, hosted: boolean, overlay = "", tools = "", card?:Card) {
  return reply(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(card?.title ?? title)}</title>${card?publicHead(card):'<meta name="robots" content="noindex, nofollow, nosnippet">'}<style>html,body,iframe{margin:0;width:100%;height:100%;border:0}body{display:flex;flex-direction:column}main{position:relative;flex:1;min-height:0}iframe{display:block}${tools?editionStyle:""}</style></head><body>${tools ? editionBar(esc(card?.title ?? title),tools,hosted) : hosted ? returnBanner : ""}<main>${src?`<iframe id="preview" sandbox="allow-scripts" title="${esc(title)}" src="${esc(src)}"></iframe>`:`<h1>${esc(title)}</h1><p>Download this edition to open it.</p>`}${overlay}</main></body></html>`,200,{"Content-Type":"text/html; charset=utf-8",...(!card?{"X-Robots-Tag":"noindex, nofollow, nosnippet"}:{})});
}
function page(title: string, body: string, shelf?: Shelf) {
  return reply(shelf ? archiveDocument(esc(title),body,shelf) : `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Artifacts</title>
<style>:root{color-scheme:light dark;font:100%/1.55 system-ui;color:light-dark(#292a25,#edeee7);background:light-dark(#fafaf5,#20211e)}body{margin:0 auto;max-width:72rem;padding:1rem clamp(1rem,4vw,3rem)}header,nav,li{display:flex;align-items:baseline;gap:1.2rem;flex-wrap:wrap}header{justify-content:space-between;padding:1rem 0;border-bottom:1px solid}a,button{color:light-dark(#295a46,#a6d9bc);text-underline-offset:.2em}button{font:inherit;background:none;border:0;text-decoration:underline;cursor:pointer}h1{font:normal clamp(2rem,5vw,3.8rem)/1.1 Georgia,serif;margin:3rem 0 1rem}main{overflow-wrap:anywhere}ul{list-style:none;padding:0}li{padding:.65rem 0;border-bottom:1px solid light-dark(#d1d4ca,#50544b);justify-content:space-between}small,time{font-variant-numeric:tabular-nums}iframe{display:block;box-sizing:border-box;width:100%;height:70vh;background:white;border:1px solid #898c80;margin:1rem 0}nav form{margin:0}:focus-visible{outline:2px solid currentColor;outline-offset:3px}</style>
<header><b>Artifact library</b><nav aria-label="Library"><a href="/">Public</a><a href="/private">Private</a></nav></header><main><h1>${esc(title)}</h1>${body}</main></html>`,200,{"Content-Type":"text/html; charset=utf-8","Referrer-Policy":"same-origin",...(shelf ? {"Content-Security-Policy":baseCSP+"; img-src 'self'"} : {})});
}
const cookie = (name: string, value: string, ttl: number) => `__Host-${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ttl}`;
const getCookie = (req: Request, name: string) => req.headers.get("Cookie")?.split(/;\s*/).find(s=>s.startsWith("__Host-"+name+"="))?.slice(name.length+8);
const redirect = (to: string, headers: Record<string,string>={}) => reply(null,303,{Location:to,...headers});
const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data), x=>x.toString(16).padStart(2,"0")).join("");
const hash = async (s: string) => hex(await crypto.subtle.digest("SHA-256",encoder.encode(s)));
async function signature(secret: string, payload: string) {
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return hex(await crypto.subtle.sign("HMAC",key,encoder.encode("artifact-session:"+payload)));
}
const sessionReady = (env: Env): env is Env & {SESSION_SECRET:string} => /^[a-f0-9]{64}$/i.test(env.SESSION_SECRET || "") && env.SESSION_SECRET!==env.GITHUB_CLIENT_SECRET;
async function owner(req: Request, env: Env) {
  const token = getCookie(req,"session") || "";
  const m = /^(\d{13})\.([a-f0-9]{64})$/.exec(token);
  return !!(configuredOwner(env) && sessionReady(env) && m && Number(m[1]) > Date.now() && await hash(m[2]) === await hash(await signature(env.SESSION_SECRET,env.OWNER_GITHUB_ID+":"+m[1])));
}
const livePath = new RegExp("^(?:/live(?:/"+uuid+"(?:/workbench)?)?|/published/"+uuid+"(?:/v/[1-9][0-9]{0,8})?)$");
const safeNext = (p: string | null) => /^\/approve\/[a-f0-9]{64}\/\d{13}\/[A-Za-z0-9_-]{1,430}$/.test(p ?? "") || /^\/approve-public\/[a-f0-9]{64}\/\d{13}\/[A-Za-z0-9_-]{1,430}$/.test(p ?? "") || livePath.test(p ?? "") || p === "/private" || p === "/private/devices" || /^\/approve-device\/[a-f0-9]{64}\/\d{13}\/[A-Za-z0-9_-]{1,430}$/.test(p ?? "") || /^\/private\/series\/[a-f0-9]{64}(?:\?version=(?:latest|[a-f0-9-]{36}))?$/.test(p ?? "") || shareManage.test(p ?? "") || (p?.startsWith("/private/") && route.test(p)) ? p! : "/private";
async function auth(req: Request, url: URL, env: Env) {
  if (!configuredOwner(env) || !sessionReady(env) || !env.PUBLIC_ORIGIN || url.origin!==env.PUBLIC_ORIGIN || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return reply("GitHub sign-in is not configured.",503);
  const callback = env.PUBLIC_ORIGIN+"/auth/callback";
  if (url.pathname === "/auth/login") {
    const state = crypto.randomUUID();
    const next = safeNext(url.searchParams.get("next"));
    const verifier=hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
    const digest=await crypto.subtle.digest("SHA-256",encoder.encode(verifier));
    const challenge=btoa(String.fromCharCode(...new Uint8Array(digest))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
    const query = new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,redirect_uri:callback,state,scope:"",code_challenge:challenge,code_challenge_method:"S256"});
    return redirect("https://github.com/login/oauth/authorize?"+query,{"Set-Cookie":cookie("oauth",state+"|"+verifier+"|"+next,600)});
  }
  const [state,verifier,next] = (getCookie(req,"oauth") || "").split("|");
  const code = url.searchParams.get("code");
  if (!state || !/^[a-f0-9]{64}$/.test(verifier || "") || state !== url.searchParams.get("state") || !code) return reply("Sign-in expired or cancelled. Start again from Private.",403);
  const exchange = await fetch("https://github.com/login/oauth/access_token",{method:"POST",redirect:"manual",headers:{Accept:"application/json","User-Agent":"arhen-artifact","Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,code_verifier:verifier,client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,redirect_uri:callback}).toString()});
  if (!exchange.ok) return reply("GitHub sign-in unavailable. Try again.",502);
  const {access_token} = await exchange.json<{access_token?: string}>();
  if (!access_token) return reply("GitHub did not authorize this sign-in.",403);
  const user = await fetch("https://api.github.com/user",{redirect:"manual",headers:{Authorization:"Bearer "+access_token,"User-Agent":"arhen-artifact",Accept:"application/vnd.github+json"}});
  if (!user.ok) return reply("Could not verify GitHub identity.",502);
  if (String((await user.json<{id:number}>()).id) !== env.OWNER_GITHUB_ID) {
    const denied=reply("This library is restricted to its owner.",403,{"Set-Cookie":cookie("oauth","",0)});
    denied.headers.append("Set-Cookie",cookie("session","",0));
    return denied;
  }
  const expiry = String(Date.now()+8*3600e3);
  const res = redirect(safeNext(next),{"Set-Cookie":cookie("session",expiry+"."+await signature(env.SESSION_SECRET,env.OWNER_GITHUB_ID+":"+expiry),8*3600)});
  res.headers.append("Set-Cookie",cookie("oauth","",0));
  return res;
}
export async function deviceBearer(req: Request, env: Env) {
  const m = req.headers.get("Authorization")?.match(/^Bearer (ad1_[0-9a-f]{64})$/)?.[1];
  if (!m) return null;
  if (!configuredOwner(env) || !env.PUBLIC_ORIGIN) return null;
  const id = await hash(m);
  const rec=await env.APPROVALS.get(env.APPROVALS.idFromName("device-approvals")).deviceCheck(id);
  return rec && rec.owner===env.OWNER_GITHUB_ID && rec.origin===env.PUBLIC_ORIGIN ? {id} : null;
}
export async function uploader(req: Request,env: Env) {
  const token=req.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
  return !!(env.UPLOAD_TOKEN && token && await hash(token) === await hash(env.UPLOAD_TOKEN));
}
async function upload(req: Request, url: URL, env: Env) {
  const admin = await uploader(req,env);
  let devDigest: string | undefined;
  if (!admin) {
    const dev = await deviceBearer(req,env);
    if (!dev) return reply("Upload token required.",401);
    devDigest = dev.id;
    try {
      const limit = await env.CLAIM_LIMIT.limit({ key: "device-upload:"+dev.id });
      if (!limit.success) return reply("Slow down.",429,{"Retry-After":"10"});
    } catch { return reply("Slow down.",429,{"Retry-After":"10"}); }
  }
  const name = url.searchParams.get("name") || "";
  const scope = url.searchParams.get("visibility") ?? "private";
  if (!["public","private"].includes(scope) || !name.trim() || encoder.encode(name).length > 180 || /[\x00-\x1f\x7f/\\]/.test(name)) return reply("Use a filename (max 180 bytes) and visibility public or private.",400);
  return storeEdition(req,url,env,scope,encodeURIComponent(name),devDigest);
}
async function storeEdition(req: Request,url: URL,env: Env,scope: string,name: string,device?: string) {
  if (Number(req.headers.get("Content-Length")) > MAX) return reply("Limit: 8 MiB.",413);
  const reader = req.body?.getReader();
  if (!reader) return reply("File body required.",400);
  const chunks = [];
  let size = 0;
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    if ((size += value.byteLength) > MAX) { await reader.cancel(); return reply("Limit: 8 MiB.",413); }
    chunks.push(value);
  }
  const key = scope+"/"+crypto.randomUUID();
  const stored=await env.FILES.put(key,await new Blob(chunks).arrayBuffer(),{customMetadata:device ? {name,device} : {name}});
  if(scope==="public"){
    // The share card is created with the artifact, not when a reader or crawler first asks for it.
    try{await shareCard(env,stored,new URL("/"+key,url),decodeURIComponent(name));}catch{}
  }
  return reply(JSON.stringify({url:url.origin+"/"+key,visibility:scope,latest:url.origin+"/"+scope+"/series/"+await hash(fileFamily(device,name))}),201,{"Content-Type":"application/json",Location:url.origin+"/"+key});
}
async function* editions(env: Env,scope: string) {
  let cursor: string | undefined;
  do {
    const batch: R2Objects=await env.FILES.list({prefix:scope+"/",limit:1000,include:["customMetadata"],cursor});
    for(const obj of batch.objects)if(route.test("/"+obj.key))yield obj;
    cursor=batch.truncated ? batch.cursor : undefined;
  }while(cursor);
}
const editionDate=(o:R2Object)=>o.customMetadata?.editionDate ?? o.uploaded.toISOString();
const newest=(a:R2Object,b:R2Object)=>editionDate(b).localeCompare(editionDate(a)) || b.key.localeCompare(a.key);
function fileFamily(device:string|undefined,name:string){return JSON.stringify(["file",device ?? "",name]);}
function family(obj:R2Object){
  const m=obj.customMetadata;
  return m?.room ? JSON.stringify(["room",m.room]) : fileFamily(m?.device,m?.name ?? obj.key);
}
async function families(env:Env,scope:string){
  // ponytail: scan metadata for legacy editions; index families on write when library size warrants it.
  const groups=new Map<string,R2Object[]>();
  for await(const obj of editions(env,scope)){
    const id=family(obj),group=groups.get(id);
    if(group)group.push(obj);else groups.set(id,[obj]);
  }
  for(const group of groups.values())group.sort(newest);
  return groups;
}
async function editionPage(origin:string,scope:string,id:string,version:string|null,env:Env,hosted:boolean){
  const groups=await families(env,scope);
  for(const [key,group] of groups){
    if(await hash(key)!==id)continue;
    const selected=!version || version==="latest" ? group[0] : group.find(o=>o.key===scope+"/"+version);
    if(!selected)break;
    const name=decodeURIComponent(selected.customMetadata?.name ?? selected.key);
    const action="/"+scope+"/series/"+id;
    const controls=editionControls(action,group,version,selected);
    const canonical=version && version!=="latest" ? "/"+selected.key : action;
    return fileViewer(env,selected,new URL(canonical,origin),name,controls,hosted);
  }
  return reply("Edition not found.",404);
}
async function fileViewer(env:Env,obj:R2Object,url:URL,name:string,controls:string,hosted:boolean){
  const type=previewType(obj);
  const card=obj.key.startsWith("public/") ? await fileCard(env,obj,url,name) : undefined;
  return viewer(name,type?"/"+obj.key+"/preview":null,hosted,"",controls,card);
}
const dateLabel=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
function editionControls(action:string,group:R2Object[],version:string|null,obj:R2Object){
  const latest=!version || version==="latest";
  const status=latest?"Latest":obj.key===group[0].key?"Pinned":"Earlier";
  let lastDay="";
  const links=group.map(o=>{
    const date=editionDate(o),id=o.key.split("/")[1];
    const day=dateLabel.format(new Date(date)),heading=day!==lastDay?`<h3>${day} · UTC</h3>`:"";
    lastDay=day;
    return `${heading}<a href="/${esc(o.key)}"${version===id?' aria-current="page"':""}><time datetime="${esc(date)}">${esc(date.slice(11,19))}</time>${version===id?"<small>Viewing</small>":o===group[0]?"<small>Newest</small>":""}</a>`;
  }).join("");
  return `<button type="button" class="edition-trigger" popovertarget="versions" aria-label="Version history: ${status}"><span><b>${status} version</b><i>Versions</i><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></span></button>
<section id="versions" class="edition-history" popover aria-labelledby="versions-title"><h2 id="versions-title">Version history</h2><a class="follow" href="${esc(action)}"${latest?' aria-current="page"':""}>Open latest version${latest?" <small>Viewing</small>":""}</a>${links}</section>
<a class="edition-download" href="/${esc(obj.key)}/download" aria-label="Download this version" title="Download this version"><svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v10m-4-4 4 4 4-4M3 13v4h14v-4"/></svg><span>Download</span></a>`;
}
async function deviceFiles(req: Request,env: Env,url: URL,id?:string) {
  const device=await deviceBearer(req,env);
  if(!device)return reply("Device sign-in required.",401);
  if(!(await env.CLAIM_LIMIT.limit({key:"device-files:"+device.id})).success)return reply("Slow down.",429);
  if(!id && req.method==="GET"){
    const files:R2Object[]=[];
    for(const scope of ["public","private"])for await(const obj of editions(env,scope)){
      if(obj.customMetadata?.device===device.id)files.push(obj);
    }
    return reply(JSON.stringify(await Promise.all(files.sort(newest).map(async o=>({url:url.origin+"/"+o.key,latest:url.origin+"/"+o.key.split("/")[0]+"/series/"+await hash(family(o)),name:decodeURIComponent(o.customMetadata!.name),uploaded:editionDate(o),...(o.customMetadata?.room ? {watch:url.origin+"/live/"+o.customMetadata.room} : {})})))),200,{"Content-Type":"application/json"});
  }
  if(!id || (req.method!=="DELETE" && req.method!=="PUT"))return reply("Method not allowed.",405);
  const audience=url.searchParams.get("visibility");
  if(audience!==null && audience!=="private" && audience!=="public")return reply("Invalid visibility.",400);
  for(const scope of audience ? [audience] : ["private","public"]){
    const key=scope+"/"+id,obj=await env.FILES.head(key);
    if(obj?.customMetadata?.device!==device.id)continue;
    if(req.method==="DELETE"){
      await env.FILES.delete(key);
      return reply(null,204);
    }
    if(obj.customMetadata.room)return reply("Use artifact open and publish for live room snapshots.",409);
    return storeEdition(req,url,env,scope,obj.customMetadata.name,device.id);
  }
  return reply("Not found.",404);
}
async function serve(req: Request, env: Env) {
  const url = new URL(req.url), p = url.pathname;
  if (p === "/api/artifacts" && req.method === "POST") return upload(req,url,env);
  if (p === "/auth/logout" && req.method === "POST" && req.headers.get("Origin") === url.origin) return redirect("/",{"Set-Cookie":cookie("session","",0)});
  const files=new RegExp("^/api/device/files(?:/("+uuid+"))?$").exec(p);
  if(files)return deviceFiles(req,env,url,files[1]);
  const sread = shareRead.exec(p);
  if (sread) {
    if (req.method !== "GET") return reply("Method not allowed.",405);
    return shareServe(sread[1],sread[2],env);
  }
  const fileAction=new RegExp("^/api/device/files/("+uuid+")/(share|make-public)$").exec(p);
  const move=new RegExp("^/private/("+uuid+")/make-public$").exec(p);
  if(fileAction || move){
    if(req.method!=="POST")return reply("Method not allowed.",405);
    const id=(fileAction || move)![1],key="private/"+id;
    let device:string|undefined;
    if(fileAction){
      const dev=await deviceBearer(req,env);
      if(!dev)return reply("Device sign-in required.",401);
      device=dev.id;
      if(!(await env.CLAIM_LIMIT.limit({key:"device-files:"+device})).success)return reply("Slow down.",429);
    }else if(!await owner(req,env) || req.headers.get("Origin")!==url.origin)return reply("Not permitted.",403);
    const sharing=fileAction?.[2]==="share";
    const obj=sharing ? await env.FILES.head(key) : await env.FILES.get(key);
    if(!obj || (device && obj.customMetadata?.device!==device))return reply("Not found.",404);
    if(sharing){
      if(!previewType(obj))return reply("This file type cannot be previewed.",415);
      const raw=await smallBody(req);
      let hours:unknown;
      try{hours=JSON.parse(raw ?? "").hours;}catch{return reply("Expected a share duration.",400);}
      if(hours!==null && (typeof hours!=="number" || !Number.isInteger(hours) || hours<1 || hours>87600))return reply("Invalid share duration.",400);
      const expires=hours===null ? null : Date.now()+hours*3600000;
      const token=await issueShare(env,key,expires);
      return reply(JSON.stringify({url:url.origin+"/s/"+token,expires}),201,{"Content-Type":"application/json"});
    }
    const target="public/"+id;
    // Both keys identify the same immutable bytes; retrying an interrupted copy cannot create a second edition.
    await env.FILES.put(target,(obj as R2ObjectBody).body,{customMetadata:{...obj.customMetadata,name:obj.customMetadata?.name ?? id,editionDate:editionDate(obj)}});
    await env.FILES.delete(key);
    return move ? redirect("/"+target) : reply(JSON.stringify({url:url.origin+"/"+target}),200,{"Content-Type":"application/json"});
  }
  const mng = shareManage.exec(p);
  if (mng) {
    if (req.method === "GET") return sharePage(req,env,url,mng[1]);
    if (req.method === "POST") return shareCreate(req,env,url,mng[1]);
    return reply("Method not allowed.",405);
  }
  const rvk = shareRevoke.exec(p);
  if (rvk) {
    if (req.method !== "POST") return reply("Method not allowed.",405);
    if (!await owner(req,env) || req.headers.get("Origin") !== url.origin) return reply("Not permitted.",403);
    const meta = await env.FILES.head("shares/"+rvk[1]);
    if (!meta) return reply("Not found.",404);
    const target = meta.customMetadata?.target ?? "";
    await env.FILES.delete("shares/"+rvk[1]);
    return redirect(shareTarget.test(target) ? "/private/"+target.slice(8)+"/shares" : "/private");
  }
  if (req.method !== "GET") return reply("Method not allowed.",405);
  if (p === "/auth/login" || p === "/auth/callback") return auth(req,url,env);
  const hosted=isArchive(env);
  if(hosted && p==="/favicon.svg")return reply(mark,200,{"Content-Type":"image/svg+xml","Cache-Control":"public, max-age=86400"});
  if(hosted && p==="/")return page("A library of web artifacts.",'<p>Browse shared work in <a href="/public">Public</a>, or sign in to open your <a href="/private">Private</a> library.</p>',"home");
  const series=seriesRoute.exec(p);
  if(series){
    if(series[1]==="private" && !await owner(req,env))return redirect("/auth/login?next="+encodeURIComponent(safeNext(p+url.search)));
    return editionPage(url.origin,series[1],series[2],url.searchParams.get("version"),env,hosted);
  }
  const match = route.exec(p), library = p === (hosted ? "/public" : "/") || p === "/private";
  if (!match && !library) return reply("Not found.",404);
  const scope = match?.[1] ?? (p === "/private" ? "private" : "public");
  if (scope === "private" && !await owner(req,env)) return match?.[3] ? reply("Not found.",404) : redirect("/auth/login?next="+encodeURIComponent(p));
  if (library) {
    const offset=Number(url.searchParams.get("cursor") ?? 0);
    if(!Number.isSafeInteger(offset) || offset<0)return reply("Invalid cursor.",400);
    const heads=[...(await families(env,scope)).entries()].sort((a,b)=>a[0].localeCompare(b[0]));
    const list={truncated:offset+100<heads.length,cursor:String(offset+100)};
    const rows = (await Promise.all(heads.slice(offset,offset+100).map(async ([key,[o]])=>{const label=esc(decodeURIComponent(o.customMetadata?.name ?? o.key));const share=scope==="private"?` · <a href="/${esc(o.key)}/shares">Share preview</a> · <a href="/${esc(o.key)}/shares#move">Move to Public</a>` : "";return `<li><a href="/${scope}/series/${await hash(key)}">${label}</a><small><time>${editionDate(o).slice(0,10)}</time> · <a href="/${esc(o.key)}/download" aria-label="Download ${label}">Download</a>${share}</small></li>`;}))).join("");
    if (hosted) {
      const publicShelf = scope === "public", title = publicShelf ? "Public library" : "Private library";
      const heading = publicShelf ? '<p class="meta">Anyone may read these files.</p>' : '<p class="meta">Owner-only library · Share individual files by link.</p>';
      const contents = rows ? '<ul class="index">'+rows+'</ul>' : '<p class="empty">No '+scope+' artifacts yet.</p>';
      const next = list.truncated ? '<a href="?cursor='+encodeURIComponent(list.cursor)+'">Next page →</a>' : "";
      const actions = publicShelf ? "" : '<div class="actions"><a href="/live">Open live drafts</a><a href="/private/devices">Devices</a><form method="post" action="/auth/logout"><button>Sign out</button></form></div>';
      return page(title,heading+contents+next+actions,publicShelf ? "public" : "private");
    }
    return page(scope === "public" ? "Public artifacts" : "Private library",(rows ? "<ul>"+rows+"</ul>" : "<p>No "+scope+" artifacts yet.</p>")+(list.truncated ? '<a href="?cursor='+encodeURIComponent(list.cursor)+'">Next page</a>' : "")+(scope === "private" ? '<p><a href="/live">Live drafts</a> · <a href="/private/devices">Devices</a></p><form method="post" action="/auth/logout"><button>Sign out</button></form>' : ""));
  }
  if (!match) return reply("Not found.",404);
  const key = match[1]+"/"+match[2], mode = match[3];
  const obj = mode ? await env.FILES.get(key) : await env.FILES.head(key);
  if (!obj) return reply("Not found.",404);
  const name = decodeURIComponent(obj.customMetadata?.name ?? key);
  const type = mime.get(name.split(".").pop()!.toLowerCase());
  if (!mode){
    if(!type && scope==="private")return redirect("/"+key+"/download");
    const id=family(obj),group=(await families(env,scope)).get(id) ?? [obj];
    return fileViewer(env,obj,new URL("/"+key,url),name,editionControls("/"+scope+"/series/"+await hash(id),group,match[2],obj),hosted);
  }
  const download = mode === "/download" || !type;
  return reply("body" in obj ? (obj as R2ObjectBody).body : null,200,{"Content-Type":download ? "application/octet-stream" : type+(type.startsWith("text/") ? "; charset=utf-8" : ""),"Content-Disposition":download ? "attachment; filename*=UTF-8''"+encodeURIComponent(name).replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16)) : "inline","Content-Security-Policy":sandbox});
}
function shareExpiry(form: URLSearchParams, now: number): { exp: number | null } | { error: string } {
  const mode = form.get("mode");
  if (mode === "never") return { exp: null };
  if (mode === "ttl") {
    const mult = shareTTL[form.get("ttl_unit") ?? ""];
    const value = Number(form.get("ttl_value"));
    if (!mult || !Number.isInteger(value) || value < 1 || value > 100000) return { error: "Enter a duration: a whole number with seconds, minutes, hours, days or weeks." };
    const exp = now + value * mult;
    if (!(exp > now) || exp - now > 315360000000) return { error: "Keep durations within 10 years, or choose never." };
    return { exp };
  }
  if (mode === "at") {
    const at = (form.get("at") ?? "").trim(), tz = (form.get("tz") ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(at)) return { error: "Pick a date and time for expiry." };
    const off = /^([+-])(\d{2}):(\d{2})$/.exec(tz);
    const zone = tz === "Z" ? "Z" : off && +off[2] <= 14 && +off[3] <= 59 ? tz : "";
    if (!zone) return { error: "Pick the timezone for that date and time." };
    const exp = Date.parse(at+(at.length === 16 ? ":00" : "")+zone);
    if (!Number.isFinite(exp)) return { error: "That date and time is not valid." };
    if (exp <= now) return { error: "That time is in the past. Pick a future time." };
    if (exp - now > 315360000000) return { error: "Keep expiry within 10 years, or choose never." };
    return { exp };
  }
  return { error: "Choose never, a duration, or a date and time." };
}
function tzOptions(sel: string) {
  let out = `<option value="Z"${sel === "Z" ? " selected" : ""}>UTC</option>`;
  for (let h = -12; h <= 14; h++) for (const m of ["00","30"]) {
    if ((h === -12 || h === 14) && m === "30") continue;
    const v = (h < 0 ? "-" : "+")+String(Math.abs(h)).padStart(2,"0")+":"+m;
    out += `<option value="${v}"${sel === v ? " selected" : ""}>UTC${v}</option>`;
  }
  return out;
}
async function shareRecord(env: Env, token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const obj = await env.FILES.head("shares/"+await hash(token));
  if (!obj) return null;
  const md = obj.customMetadata ?? {};
  if (!shareTarget.test(md.target ?? "")) return null;
  const exp = md.exp === "" ? null : Number(md.exp);
  if (exp !== null && (!Number.isSafeInteger(exp) || exp <= Date.now())) return null;
  return { target: md.target as string, exp };
}
async function shareServe(token: string, mode: string | undefined, env: Env) {
  const sh = await shareRecord(env,token);
  if (!sh) return shareDeny();
  if(mode==="/download")return shareDeny();
  const obj=mode ? await env.FILES.get(sh.target) : await env.FILES.head(sh.target);
  if(!obj)return shareDeny();
  const type=previewType(obj);
  if(!type)return shareDeny();
  return mode ? reply((obj as R2ObjectBody).body,200,{"Content-Type":type+(type.startsWith("text/") ? "; charset=utf-8" : ""),"Content-Disposition":"inline","Content-Security-Policy":sandbox,"X-Robots-Tag":"noindex, nofollow, nosnippet"})
    : viewer("Shared artifact","/s/"+token+"/preview",isArchive(env));
}
function previewType(obj:R2Object){
  return mime.get(decodeURIComponent(obj.customMetadata?.name ?? "").split(".").pop()!.toLowerCase());
}
async function issueShare(env:Env,key:string,exp:number|null){
  const token=hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  await env.FILES.put("shares/"+await hash(token),"",{customMetadata:{target:key,exp:exp===null?"":String(exp),created:String(Date.now())}});
  return token;
}
async function sharesFor(env: Env, target: string, cursor?: string) {
  const list = await env.FILES.list({prefix:"shares/",limit:100,cursor:cursor || undefined,include:["customMetadata"]});
  const shares: { id: string; exp: number | null; created: number }[] = [];
  for (const o of list.objects) {
    const md = (o as R2Object).customMetadata ?? {};
    const exp = md.exp ? Number(md.exp) : null;
    if (md.target !== target || !/^[0-9a-f]{64}$/.test(o.key.slice(7))) continue;
    if (exp !== null && !(exp > Date.now())) continue;
    shares.push({id:o.key.slice(7),exp,created:Number(md.created) || 0});
  }
  shares.sort((a,b)=>b.created-a.created);
  const more = list as { truncated?: boolean; cursor?: string };
  return {shares,next:more.truncated ? more.cursor : undefined};
}
async function sharePage(req: Request, env: Env, url: URL, id: string, opts: { token?: string; error?: string; form?: URLSearchParams } = {}) {
  if (!await owner(req,env)) return redirect("/auth/login?next="+encodeURIComponent(url.pathname));
  const key = "private/"+id;
  const obj = await env.FILES.head(key);
  if (!obj) return reply("Not found.",404);
  const name = decodeURIComponent(obj.customMetadata?.name ?? key);
  const form = opts.form;
  const mode = form?.get("mode") ?? "ttl";
  const radio = (v: string) => `name="mode" value="${v}"${mode === v ? " checked" : ""}`;
  const {shares,next} = await sharesFor(env,key,url.searchParams.get("cursor") || undefined);
  const rows = shares.map(s=>`<li><code>${s.id.slice(0,12)}…</code> · created ${esc(new Date(s.created).toISOString())} · expires ${s.exp ? esc(new Date(s.exp).toISOString()) : "never"} <form method="post" action="/shares/${s.id}/revoke"><button>Revoke</button></form></li>`).join("");
  const body = `<p>Anyone with a link can preview this file without signing in. Links stop working when expired, revoked, or moved to Public. A viewer can still save what their browser displays.</p>`
    +(opts.token ? `<p><strong>New link (copy now \u2014 it will not be shown again):</strong> <a href="${esc(url.origin+"/s/"+opts.token)}">${esc(url.origin+"/s/"+opts.token)}</a></p>` : "")
    +(opts.error ? `<p><strong>Could not create a link:</strong> ${esc(opts.error)}</p>` : "")
    +`<form method="post" action="/${esc(key)}/shares"><fieldset><legend>New link</legend>`
    +`<label><input type="radio" ${radio("never")}> Never expires</label>`
    +`<label><input type="radio" ${radio("ttl")}> Expires after a duration</label><input aria-label="Duration" name="ttl_value" inputmode="numeric" pattern="[0-9]+" size="6" value="${esc(form?.get("ttl_value") ?? "24")}"> <select aria-label="Duration unit" name="ttl_unit">${["seconds","minutes","hours","days","weeks"].map(u=>`<option${(form?.get("ttl_unit") ?? "hours") === u ? " selected" : ""}>${u}</option>`).join("")}</select>`
    +`<label><input type="radio" ${radio("at")}> Expires on a date</label><input aria-label="Expiry date and time" type="datetime-local" name="at" value="${esc(form?.get("at") ?? "")}"> <select aria-label="UTC offset" name="tz">${tzOptions(form?.get("tz") ?? "Z")}</select>`
    +`<div><button>Create link</button></div></fieldset></form>`
    +`<h2>Active links</h2>`+(rows ? `<ul>${rows}</ul>` : `<p>No active links.</p>`)+(next ? `<a href="?cursor=${encodeURIComponent(next)}">More links</a>` : "")
    +`<section id="move"><h2>Move to Public</h2><p>Anyone will be able to find this file in Public. The private URL and all its preview links will stop working.</p><form method="post" action="/${esc(key)}/make-public"><button>Move to Public</button></form></section>`
    +`<p><a href="/${esc(key)}">Back to file</a> · <a href="/private">Private library</a></p>`;
  const res=page("Share "+name,body,isArchive(env) ? "private" : undefined);
  res.headers.set("Referrer-Policy","no-referrer");
  return res;
}
async function smallBody(req:Request){
  const reader=req.body?.getReader();
  if(!reader)return null;
  const chunks=[];let size=0;
  for(;;){const {done,value}=await reader.read();if(done)break;
    if((size+=value.byteLength)>2048){await reader.cancel();return null;}
    chunks.push(value);
  }
  return new Blob(chunks).text();
}
async function shareCreate(req: Request, env: Env, url: URL, id: string) {
  if (!await owner(req,env) || req.headers.get("Origin") !== url.origin) return reply("Not permitted.",403);
  const key = "private/"+id;
  const obj=await env.FILES.head(key);
  if (!obj) return reply("Not found.",404);
  if (!previewType(obj)) return reply("This file type cannot be previewed.",415);
  if (!req.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) return reply("Expected a share form.",400);
  const raw=await smallBody(req);
  if(raw===null)return reply("Expected a share form.",400);
  const form = new URLSearchParams(raw);
  const now = Date.now();
  const parsed = shareExpiry(form,now);
  if ("error" in parsed) { const res = await sharePage(req,env,url,id,{error:parsed.error,form}); return new Response(res.body,{status:400,headers:res.headers}); }
  const token=await issueShare(env,key,parsed.exp);
  return sharePage(req,env,url,id,{token,form});
}
export { owner, page, viewer, reply, redirect, esc, sandbox, uuid, hash, getCookie };
export default {async fetch(req: Request,env: Env) {
  try { return await serve(req,env); } catch { return reply("Artifact service unavailable. Try again.",503); }
}};
