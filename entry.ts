import socialImage from "./brand/social-card.png?inline";
import cardFont from "./brand/card-font.ttf?inline";
import { cardPath, fontPath, shareCard } from "./metadata.ts";
import client,{clientPath} from "virtual:live-client";
import { isArchive } from "./archive.ts";
import { pairing, devicePairing } from "./approval.ts";
export { Approvals } from "./approval.ts";
import worker,{owner,uploader,deviceBearer,page,viewer,reply,redirect,esc,uuid,hash,getCookie} from "./worker.ts";
export { LiveRoom } from "./room.ts";

const live = new RegExp("^/live/("+uuid+")(?:/(workbench|sync|render|content|feed|state|edit|presence|token|publish|versions))?$");
const published = new RegExp("^/published/("+uuid+")(?:/v/([1-9][0-9]{0,8}))?$");
const deviceRoom = new RegExp("^/api/device/rooms/("+uuid+")/(revision|publish|open)$");
const deviceRevokePath = /^\/private\/devices\/([0-9a-f]{64})\/revoke$/;
const workspace = (id: string, hosted: boolean, visibility: "public"|"private" = "private") => {
  const audience = visibility==="public"
    ? "Live audience: Public \u2013 anyone with the link can watch."
    : "Live audience: Private \u2013 only you can watch.";
  const roomLabel = visibility==="public" ? "Public live room" : "Private room";
  const benchLabel = visibility==="public" ? "Public live workspace" : "Private workspace";
  const stage = `<div id="stage"><iframe id="preview" sandbox="allow-scripts" title="Live artifact preview"></iframe><div id="pins" aria-hidden="true"></div></div>`;
  const editor = `<div id="editor"></div>`;
  const invite = `<form id="invite"><label>Agent name <input name="name" required maxlength="32" placeholder="Claude"></label> <button>Create one-hour edit token</button></form>`;
  const issued = `<label id="issued" hidden>Room token (share securely) <input id="credential" readonly type="password" autocomplete="off"> <button id="copy">Copy</button></label>`;
  const release = `<form id="release"><label>Readers <select name="visibility"><option value="private">Only me</option><option value="public">Anyone</option></select></label> <button>Publish version</button></form>`;
  const script = `<script src="${clientPath}" defer></script>`;
  if (hosted) return `<p class="meta"><a href="/live">← Live drafts</a> · <a href="/live/${id}">View live artifact</a> · ${roomLabel} · <span id="connection" role="status">Connecting…</span></p>
<div class="workbench"><figure class="proof">${stage}<figcaption class="meta">Working proof · Live preview</figcaption></figure>
<aside><h2>Workbench</h2><p class="meta" id="audience">${audience}</p><details open><summary>Edit HTML source</summary>${editor}</details>
<details open><summary>Agent activity &amp; invitations</summary><p id="agents" class="meta">No active agents</p>${invite}${issued}</details>
<details open><summary>Publish a snapshot</summary>${release}<p class="meta">The first release sets the audience for every version.</p><ol id="history"></ol><p class="meta"><a href="/published/${id}">Latest release</a> · Available after first publish</p></details>
<output id="notice" role="status"></output></aside></div>${script}`;
  return `<style>
#stage{position:relative;margin:1rem 0}#stage iframe{margin:0}#pins{position:absolute;inset:0;overflow:hidden;pointer-events:none}.pin{position:absolute;left:0;top:0;font:600 13px/1.4 system-ui;color:white;background:var(--ink);padding:2px 7px;border-radius:0 4px 4px;transform:translateY(9px)}.pin:before{content:"";position:absolute;left:0;top:-9px;width:8px;height:10px;background:var(--ink);clip-path:polygon(0 0,100% 100%,0 100%)}
#agents{display:flex;flex-wrap:wrap;gap:.6rem}#agents span{border-bottom:2px solid var(--ink);padding:.2rem}#editor{border:1px solid #898c80}.cm-editor{max-height:50vh}.cm-scroller{overflow:auto}.caret{border-left:2px solid var(--ink);color:var(--ink);font:600 11px system-ui}fieldset{margin:1rem 0;max-width:55rem}input,select{font:inherit;max-width:100%}output{display:block;overflow-wrap:anywhere}#credential{width:min(48ch,95%)}#connection{font-weight:600}
</style><p><a href="/live">All live drafts</a> · <a href="/live/${id}">View live artifact</a> · ${benchLabel} · <span id="connection" role="status">Connecting…</span></p>
<p class="meta" id="audience">${audience}</p>
<div id="agents" aria-label="Agent activity">No active agents</div>
${stage}
<details><summary>Edit HTML source</summary>${editor}</details>
<fieldset><legend>Invite an agent to this draft</legend>${invite}
${issued}</fieldset>
<fieldset><legend>Publish a snapshot</legend>${release}<p>Latest release (available after first publish): <a href="/published/${id}">/published/${id}</a></p><ol id="history"></ol></fieldset>
<output id="notice" role="status"></output>${script}`;
};

async function issueRoomGrants(roomId: string,env: Env,visibility: "public"|"private" = "private") {
  const stub=env.ROOMS.get(env.ROOMS.idFromName(roomId));
  const agents=await Promise.all(["Structure","Design"].map(async name=>{
    const r=await stub.fetch("https://room/token",{method:"POST",headers:{"x-partykit-room":roomId},body:JSON.stringify({name})});
    if (!r.ok) throw Error("Could not issue room token");
    return {name,...await r.json<{token:string;expires:number}>()};
  }));
  return reply(JSON.stringify({room:"/live/"+roomId,published:"/published/"+roomId,visibility,agents}),201,{"Content-Type":"application/json",Location:"/live/"+roomId});
}

async function createBuild(name: string,env: Env,visibility: "public"|"private" = "private",deviceDigest?: string) {
  const id=crypto.randomUUID(), result=await issueRoomGrants(id,env,visibility);
  await env.FILES.put("drafts/"+id,"",{customMetadata:{name:encodeURIComponent(name),visibility,...(deviceDigest?{device:deviceDigest}:{})}});
  return result;
}

function draftVisibility(obj: R2Object | R2ObjectBody | null): "public"|"private" {
  const v = (obj?.customMetadata as Record<string,string> | undefined)?.visibility;
  return v==="public" ? "public" : "private";
}

function parseAudience(v: string | null): "public"|"private" | null {
  if (v===null) return "private";
  if (v==="public") return "public";
  if (v==="private") return "private";
  return null;
}

async function devicesPage(req: Request,env: Env,url: URL) {
  if (!await owner(req,env)) return redirect("/auth/login?next="+encodeURIComponent(url.pathname));
  const db = env.APPROVALS.get(env.APPROVALS.idFromName("device-approvals"));
  const list=await db.deviceList();
  const now = Date.now();
  const rows = list.map(d=>{
    const sid = String(d.id);
    const status = d.revoked ? "revoked" : !(d.expires > now) ? "expired" : "active";
    const action = (d.revoked || !(d.expires > now)) ? "" : `<form method="post" action="/private/devices/${esc(sid)}/revoke"><button>Revoke</button></form>`;
    return `<li><strong>${esc(String(d.name))}</strong> · created ${esc(new Date(d.created).toISOString())} · expires ${esc(new Date(d.expires).toISOString())} · <code>${esc(sid.slice(0,12))}…</code> · ${status} ${action}</li>`;
  }).join("");
  const body = `<p>Machine sign-ins last 90 days. A trusted machine can create drafts and publish its own drafts privately or publicly without more approvals. It can also list its own files, upload and delete individual editions, manage preview links and move its own private items to Public. It cannot share or delete others.</p>`
    +`<p>Revoking stops new drafts, renewals, uploads and publishes for that machine. Outstanding room grants finish their hour.</p>`
    +(rows ? `<ul>${rows}</ul>` : `<p>No devices yet.</p>`)
    +`<p><a href="/private">Private library</a></p>`;
  return page("Devices",body,isArchive(env) ? "private" : undefined);
}

const inlineBytes=(data:string)=>Uint8Array.from(atob(data.split(",")[1]),c=>c.charCodeAt(0));
const cardRoute=new RegExp("^/public/("+uuid+")/card\\.png$");

async function handle(req: Request,env: Env) {
  const url = new URL(req.url), p=url.pathname, method=req.method;
  if(p===cardPath && (method==="GET" || method==="HEAD")){
    return reply(method==="HEAD"?null:inlineBytes(socialImage),200,{"Content-Type":"image/png","Cache-Control":"public, max-age=31536000, immutable"});
  }
  if(p===fontPath && (method==="GET" || method==="HEAD")){
    return reply(method==="HEAD"?null:inlineBytes(cardFont),200,{"Content-Type":"font/ttf","Cache-Control":"public, max-age=31536000, immutable"});
  }
  const card=cardRoute.exec(p);
  if(card && (method==="GET" || method==="HEAD")){
    const key="public/"+card[1],obj=await env.FILES.head(key);
    if(!obj)return reply("Not found.",404);
    let png:Uint8Array|null=null;
    try{png=await shareCard(env,obj,new URL("/"+key,url),decodeURIComponent(obj.customMetadata?.name ?? key));}catch{}
    return reply(png ?? inlineBytes(socialImage),200,{"Content-Type":"image/png","Cache-Control":"public, max-age=31536000, immutable"});
  }
  if (p.startsWith("/approve/") || p.startsWith("/api/claim/") || p.startsWith("/approve-public/") || p.startsWith("/api/claim-public/")) return pairing(req,env,url,createBuild);
  if (p.startsWith("/approve-device/") || p.startsWith("/api/claim-device/")) return devicePairing(req,env,url);
  if (p==="/api/device/logout") {
    if (method!=="POST") return reply("Method not allowed.",405);
    const m = req.headers.get("Authorization")?.match(/^Bearer (ad1_[0-9a-f]{64})$/)?.[1];
    if (!m) return reply("Device sign-in required.",401);
    const db=env.APPROVALS.get(env.APPROVALS.idFromName("device-approvals"));
    await db.deviceRevoke(await hash(m));
    return reply(JSON.stringify({ok:true}),200,{"Content-Type":"application/json"});
  }
  if (p==="/private/devices") {
    if (method!=="GET") return reply("Method not allowed.",405);
    return devicesPage(req,env,url);
  }
  const rvk = deviceRevokePath.exec(p);
  if (rvk) {
    if (method!=="POST") return reply("Method not allowed.",405);
    if (!await owner(req,env) || req.headers.get("Origin")!==url.origin) return reply("Not permitted.",403);
    const db = env.APPROVALS.get(env.APPROVALS.idFromName("device-approvals"));
    if (!await db.deviceRevoke(rvk[1])) return reply("Not found.",404);
    return redirect("/private/devices");
  }
  if (p==="/api/builds") {
    if (method!=="POST") return reply("Method not allowed.",405);
    const name=url.searchParams.get("name")?.trim();
    if (!name || name.length>80 || /[\x00-\x1f\x7f]/.test(name)) return reply("Invalid draft title.",400);
    const audience=parseAudience(url.searchParams.get("visibility"));
    if (audience===null) return reply("Choose a live audience: public or private.",400);
    if (await uploader(req,env)) return createBuild(name,env,audience);
    const dev = await deviceBearer(req,env);
    if (!dev) return reply("Upload token required.",401);
    try {
      const limit = await env.CLAIM_LIMIT.limit({key:"device-build:"+dev.id});
      if (!limit.success) return reply("Slow down.",429,{"Retry-After":"10"});
    } catch { return reply("Slow down.",429,{"Retry-After":"10"}); }
    return createBuild(name,env,audience,dev.id);
  }
  const dm = deviceRoom.exec(p);
  if (dm) {
    const roomId = dm[1], action = dm[2];
    const dev = await deviceBearer(req,env);
    if (!dev) return reply("Device sign-in required.",401);
    const meta = await env.FILES.head("drafts/"+roomId);
    if (!meta) return reply("Not found.",404);
    const tag = (meta.customMetadata as Record<string,string> | undefined)?.device;
    if (typeof tag!=="string" || tag!==dev.id) return reply("Not found.",404);
    const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
    if (action==="revision") {
      if (method!=="GET") return reply("Method not allowed.",405);
      const r = await stub.fetch("https://room/revision",{method:"GET",headers:{"x-partykit-room":roomId}});
      const text = await r.text();
      return reply(text,r.status as 200,{"Content-Type":"application/json"});
    }
    if (action==="open") {
      if (method!=="POST") return reply("Method not allowed.",405);
      try {
        const limit = await env.CLAIM_LIMIT.limit({key:"device-open:"+dev.id});
        if (!limit.success) return reply("Slow down.",429,{"Retry-After":"10"});
      } catch { return reply("Slow down.",429,{"Retry-After":"10"}); }
      return issueRoomGrants(roomId,env,draftVisibility(meta));
    }
    if (action==="publish") {
      if (method!=="POST") return reply("Method not allowed.",405);
      const clen = Number(req.headers.get("Content-Length"));
      if (!Number.isSafeInteger(clen) || clen<=0 || clen>2048) return reply("Invalid publish request.",400);
      let data: unknown;
      try { data = JSON.parse(await req.text()); } catch { return reply("Invalid publish request.",400); }
      if (!data || typeof data!=="object" || Array.isArray(data)) return reply("Invalid publish request.",400);
      const { visibility, expected } = data as Record<string,unknown>;
      if (visibility!=="private" && visibility!=="public") return reply("Choose a visibility.",400);
      if (typeof expected!=="string" || !/^[0-9a-f]{64}$/.test(expected)) return reply("Invalid expected revision.",400);
      const r = await stub.fetch("https://room/publish",{method:"POST",headers:{"x-partykit-room":roomId,"X-Draft-Name":meta.customMetadata?.name ?? "Draft","X-Device":dev.id,"Content-Type":"application/json"},body:JSON.stringify({visibility,expected})});
      const text = await r.text();
      const ct = r.headers.get("Content-Type") || "application/json";
      return reply(text,r.status as 200,{"Content-Type":ct});
    }
    return reply("Not found.",404);
  }
  if (p===clientPath && method==="GET") return reply(client,200,{"Content-Type":"application/javascript","Cache-Control":"public, max-age=31536000, immutable"});
  const pub=published.exec(p), m=live.exec(p);
  if (!m && !pub && p!=="/live") return worker.fetch(req,env);
  const id=(m || pub)?.[1] ?? "", op=m?.[2] ?? "", socket=req.headers.get("Upgrade")?.toLowerCase()==="websocket";
  if (socket && op!=="sync") return reply("Not found.",404);
  const forward = (action: string,extra: Record<string,string>={})=>{
    const stub=env.ROOMS.get(env.ROOMS.idFromName(id));
    const headers=new Headers(extra);
    headers.set("x-partykit-room",id);
    if (socket) headers.set("Upgrade","websocket");
    return stub.fetch("https://room/"+action,{method,headers,redirect:"manual",body:method==="POST"?req.body:undefined});
  };
  if (pub && method==="GET") {
    if (!await env.FILES.head("drafts/"+id)) return reply("Not published.",404);
    return forward("published"+(pub[2]?"/"+pub[2]:""),{"X-Owner":await owner(req,env)?"yes":"no"});
  }
  if (["state","edit","presence"].includes(op)) {
    if (method!==(op==="state"?"GET":"POST")) return reply("Method not allowed.",405);
    if (!/^Bearer [a-f0-9-]{36}$/.test(req.headers.get("Authorization") || "") || !await env.FILES.head("drafts/"+id)) return reply("Room token required.",401);
    return forward(op,{Authorization:req.headers.get("Authorization")!});
  }
  let publicWatch=false;
  if (m && method==="GET" && !socket && ["","content","render","feed"].includes(op)) {
    const probe=await env.FILES.head("drafts/"+id);
    if (!probe) return reply("Draft not found.",404);
    if (draftVisibility(probe)==="public") {
      if (op!=="") return forward(op,{"X-Draft-Name":probe.customMetadata?.name ?? "Draft"});
      publicWatch=true;
    }
  }
  if (!publicWatch && !await owner(req,env)) return method==="GET" && (!op || op==="workbench") && !pub ? redirect("/auth/login?next="+encodeURIComponent(p)) : reply("Not found.",404);
  if ((socket || method==="POST") && req.headers.get("Origin")!==url.origin) return reply("Wrong origin.",403);
  if (p==="/live") {
    if (method==="POST") {
      let title=url.searchParams.get("name"), audienceParam=url.searchParams.get("visibility");
      if (req.body && req.headers.get("Content-Length")!=="0") {
        const n=Number(req.headers.get("Content-Length"));
        if (!n || n>2048 || !req.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) return reply("Expected a short draft title.",400);
        const form=new URLSearchParams(await req.text());
        title=form.get("name") ?? title;
        audienceParam=form.get("visibility") ?? audienceParam;
      }
      const key=crypto.randomUUID(), name=(title || "Untitled draft").trim();
      if (!name || name.length>80 || /[\x00-\x1f\x7f]/.test(name)) return reply("Invalid draft title.",400);
      const audience=parseAudience(audienceParam);
      if (audience===null) return reply("Choose a live audience: public or private.",400);
      await env.FILES.put("drafts/"+key,"",{customMetadata:{name:encodeURIComponent(name),visibility:audience}});
      return redirect("/live/"+key+(url.searchParams.get("open")==="workbench" ? "/workbench" : ""));
    }
    if (method!=="GET") return reply("Method not allowed.",405);
    const list=await env.FILES.list({prefix:"drafts/",limit:100,include:["customMetadata"],cursor:url.searchParams.get("cursor")||undefined});
    if (isArchive(env)) {
      const rows=list.objects.map(o=>`<li><a href="/live/${esc(o.key.slice(7))}">${esc(decodeURIComponent(o.customMetadata?.name ?? "Draft"))}</a><small class="meta"><a href="/live/${esc(o.key.slice(7))}/workbench">Open workbench</a></small></li>`).join("");
      return page("Live drafts",'<p>Work in private. Publish a snapshot when it’s ready. The live audience below does not set the snapshot audience.</p><form class="formrow" method="post" action="/live?open=workbench"><label>Draft title<input name="name" maxlength="80" required placeholder="Name your draft"></label><label>Live audience<select name="visibility"><option value="private">Only me</option><option value="public">Anyone with link</option></select></label><button>Create draft</button></form>'+(rows ? '<ul class="index">'+rows+'</ul>' : '<p class="empty">No live drafts yet. Name your first draft above to open its workbench.</p>')+(list.truncated ? '<a href="?cursor='+encodeURIComponent(list.cursor)+'">More drafts →</a>' : ""), "live");
    }
    return page("Live drafts",'<form method="post" action="/live?open=workbench"><label>Draft title <input name="name" maxlength="80" required></label> <label>Live audience <select name="visibility"><option value="private">Only me</option><option value="public">Anyone with link</option></select></label> <button>Create live draft</button></form><p class="meta">The live audience does not set the snapshot audience.</p><ul>'+list.objects.map(o=>'<li><a href="/live/'+esc(o.key.slice(7))+'">'+esc(decodeURIComponent(o.customMetadata?.name ?? "Draft"))+' · '+esc(o.key.slice(7,15))+'</a> <a href="/live/'+esc(o.key.slice(7))+'/workbench">Open workbench</a></li>').join("")+'</ul>'+(list.truncated?'<a href="?cursor='+encodeURIComponent(list.cursor)+'">More drafts</a>':''));
  }
  if (!m) return reply("Not found.",404);
  const obj=await env.FILES.head("drafts/"+id);
  if (!obj) return reply("Draft not found.",404);
  if (op==="sync" && socket && method==="GET") return forward(op,{"X-Session-End":getCookie(req,"session")!.split(".")[0]});
  if (op==="feed" && method==="GET" && !socket) return forward("feed",{"X-Draft-Name":obj.customMetadata?.name ?? "Draft"});
  if ((["render","content","versions"].includes(op) && method==="GET") || (["token","publish"].includes(op) && method==="POST")) return forward(op,{"X-Draft-Name":obj.customMetadata?.name ?? "Draft"});
  if ((op && op!=="workbench") || method!=="GET") return reply("Method not allowed.",405);
  const hosted=isArchive(env), title=decodeURIComponent(obj.customMetadata?.name ?? "Draft"), visibility=draftVisibility(obj);
  const marker=(op==="" && visibility==="public") ? ' data-public-watch="1"' : "";
  const overlay=`<style>#live-presence{position:absolute;inset:0;z-index:2147483647;pointer-events:none;font:600 13px/1.4 system-ui,sans-serif}#pins{position:absolute;inset:0;overflow:hidden;pointer-events:none}.pin{position:absolute;left:0;top:0;color:#fff;background:var(--ink,#334155);padding:2px 7px;border-radius:0 4px 4px;transform:translateY(9px);white-space:nowrap;max-width:40vw}@media(prefers-reduced-motion:no-preference){.pin{transition:transform 70ms linear}}.pin:before{content:"";position:absolute;left:0;top:-9px;width:8px;height:10px;background:inherit;clip-path:polygon(0 0,100% 100%,0 100%)}#live-status{position:absolute;top:12px;left:12px;display:flex;flex-direction:column;gap:6px;max-width:min(320px,80vw)}#live-status:empty{display:none}.live-agent{background:#111c;color:#fff;border-left:3px solid var(--ink,#38bdf8);padding:4px 8px;border-radius:4px}#live-conn{position:absolute;bottom:12px;left:12px;background:#000a;color:#fff;padding:2px 8px;border-radius:4px;display:none}</style><div id="live-presence"${marker}><div id="pins" aria-hidden="true"></div><div id="live-status" role="status"></div><div id="live-conn"></div></div><script src="${clientPath}" defer></script>`;
  const res=op==="workbench" ? page(title,workspace(id,hosted,visibility),hosted ? "live" : undefined) : viewer(title,p+"/content",hosted,overlay,"",publicWatch?{title,url:url.origin+p,image:new URL(cardPath,url).href,alt:title}:undefined);
  res.headers.set("Content-Security-Policy",res.headers.get("Content-Security-Policy")+"; script-src 'self'; connect-src 'self' "+url.origin.replace(/^http/,"ws"));
  return res;
}
export default {async fetch(req: Request,env: Env) {
  try {
    if(req.method==="HEAD" && /^\/(?:public|published|live)\//.test(new URL(req.url).pathname) && !req.headers.has("Upgrade")){
      const get=await handle(new Request(req.url,{headers:req.headers}),env);
      await get.body?.cancel();
      return new Response(null,{status:get.status,headers:get.headers});
    }
    return await handle(req,env);
  } catch {return reply("Live workspace unavailable. Try again.",503);}
}};
