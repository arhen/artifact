import { archiveDocument, isArchive, type Shelf } from "./archive.ts";

const configuredOwner = (env: Env) => /^[1-9]\d{0,19}$/.test(env.OWNER_GITHUB_ID ?? "");
const MAX = 8 * 1024 * 1024;
const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const route = new RegExp("^/(public|private)/(" + uuid + ")(/preview|/download)?$");
const encoder = new TextEncoder();
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]!);
const baseCSP = "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const sandbox = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
const mime = new Map(Object.entries({html:"text/html",htm:"text/html",txt:"text/plain",md:"text/plain",json:"text/plain",csv:"text/plain",svg:"image/svg+xml",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp"}));
function reply(body: BodyInit | null, status = 200, headers: Record<string,string> = {}) {
  return new Response(body,{status,headers:{"Cache-Control":"private, no-store","Content-Security-Policy":baseCSP,"Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin",...headers}});
}
function viewer(title: string, src: string, script = "") {
  return reply(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><iframe id="preview" sandbox="allow-scripts" title="${esc(title)}" src="${esc(src)}"></iframe>${script}</html>`,200,{"Content-Type":"text/html; charset=utf-8"});
}
function page(title: string, body: string, shelf?: Shelf) {
  return reply(shelf ? archiveDocument(esc(title),body,shelf) : `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Artifacts</title>
<style>:root{color-scheme:light dark;font:100%/1.55 system-ui;color:light-dark(#292a25,#edeee7);background:light-dark(#fafaf5,#20211e)}body{margin:0 auto;max-width:72rem;padding:1rem clamp(1rem,4vw,3rem)}header,nav,li{display:flex;align-items:baseline;gap:1.2rem;flex-wrap:wrap}header{justify-content:space-between;padding:1rem 0;border-bottom:1px solid}a,button{color:light-dark(#295a46,#a6d9bc);text-underline-offset:.2em}button{font:inherit;background:none;border:0;text-decoration:underline;cursor:pointer}h1{font:normal clamp(2rem,5vw,3.8rem)/1.1 Georgia,serif;margin:3rem 0 1rem}main{overflow-wrap:anywhere}ul{list-style:none;padding:0}li{padding:.65rem 0;border-bottom:1px solid light-dark(#d1d4ca,#50544b);justify-content:space-between}small,time{font-variant-numeric:tabular-nums}iframe{display:block;box-sizing:border-box;width:100%;height:70vh;background:white;border:1px solid #898c80;margin:1rem 0}nav form{margin:0}:focus-visible{outline:2px solid currentColor;outline-offset:3px}</style>
<header><b>Artifact library</b><nav aria-label="Library"><a href="/">Public</a><a href="/private">Private</a></nav></header><main><h1>${esc(title)}</h1>${body}</main></html>`,200,{"Content-Type":"text/html; charset=utf-8","Referrer-Policy":"same-origin"});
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
const safeNext = (p: string | null) => /^\/approve\/[a-f0-9]{64}\/\d{13}\/[A-Za-z0-9_-]{1,430}$/.test(p ?? "") || livePath.test(p ?? "") || p === "/private" || (p?.startsWith("/private/") && route.test(p)) ? p! : "/private";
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
  if (String((await user.json<{id:number}>()).id) !== env.OWNER_GITHUB_ID) return reply("This library is restricted to its owner.",403,{"Set-Cookie":cookie("oauth","",0)});
  const expiry = String(Date.now()+8*3600e3);
  const res = redirect(safeNext(next),{"Set-Cookie":cookie("session",expiry+"."+await signature(env.SESSION_SECRET,env.OWNER_GITHUB_ID+":"+expiry),8*3600)});
  res.headers.append("Set-Cookie",cookie("oauth","",0));
  return res;
}
export async function uploader(req: Request,env: Env) {
  const token=req.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
  return !!(env.UPLOAD_TOKEN && token && await hash(token) === await hash(env.UPLOAD_TOKEN));
}
async function upload(req: Request, url: URL, env: Env) {
  if (!await uploader(req,env)) return reply("Upload token required.",401);
  const name = url.searchParams.get("name") || "";
  const scope = url.searchParams.get("visibility") ?? "private";
  if (!["public","private"].includes(scope) || !name.trim() || encoder.encode(name).length > 180 || /[\x00-\x1f\x7f/\\]/.test(name)) return reply("Use a filename (max 180 bytes) and visibility public or private.",400);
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
  await env.FILES.put(key,await new Blob(chunks).arrayBuffer(),{customMetadata:{name:encodeURIComponent(name)}});
  return reply(JSON.stringify({url:url.origin+"/"+key,visibility:scope}),201,{"Content-Type":"application/json",Location:url.origin+"/"+key});
}
async function serve(req: Request, env: Env) {
  const url = new URL(req.url), p = url.pathname;
  if (p === "/api/artifacts" && req.method === "POST") return upload(req,url,env);
  if (p === "/auth/logout" && req.method === "POST" && req.headers.get("Origin") === url.origin) return redirect("/",{"Set-Cookie":cookie("session","",0)});
  if (req.method !== "GET") return reply("Method not allowed.",405);
  if (p === "/auth/login" || p === "/auth/callback") return auth(req,url,env);
  const hosted=isArchive(env);
  if(hosted && p==="/")return page("A library of web artifacts.",'<p>Browse shared work in <a href="/public">Public</a>, or sign in to open your <a href="/private">Private</a> library.</p>',"home");
  const match = route.exec(p), library = p === (hosted ? "/public" : "/") || p === "/private";
  if (!match && !library) return reply("Not found.",404);
  const scope = match?.[1] ?? (p === "/private" ? "private" : "public");
  if (scope === "private" && !await owner(req,env)) return match?.[3] ? reply("Not found.",404) : redirect("/auth/login?next="+encodeURIComponent(p));
  if (library) {
    const cursor = url.searchParams.get("cursor") || undefined;
    const list = await env.FILES.list({prefix:scope+"/",limit:100,cursor,include:["customMetadata"]});
    const rows = list.objects.map(o=>`<li><a href="/${esc(o.key)}">${esc(decodeURIComponent(o.customMetadata?.name ?? o.key))}</a><small><time>${o.uploaded.toISOString().slice(0,10)}</time> · <a href="/${esc(o.key)}/download" aria-label="Download ${esc(decodeURIComponent(o.customMetadata?.name ?? o.key))}">Download</a></small></li>`).join("");
    if (hosted) {
      const publicShelf = scope === "public", title = publicShelf ? "Public library" : "Private library";
      const heading = publicShelf ? '<p class="meta">Anyone may read these files.</p>' : '<p class="meta">Private shelf · Only you can read these files.</p>';
      const contents = rows ? '<ul class="index">'+rows+'</ul>' : '<p class="empty">No '+scope+' artifacts yet.</p>';
      const next = list.truncated ? '<a href="?cursor='+encodeURIComponent(list.cursor)+'">Next page →</a>' : "";
      const actions = publicShelf ? "" : '<div class="actions"><a href="/live">Open live drafts</a><form method="post" action="/auth/logout"><button>Sign out</button></form></div>';
      return page(title,heading+contents+next+actions,publicShelf ? "public" : "private");
    }
    return page(scope === "public" ? "Public artifacts" : "Private library",(rows ? "<ul>"+rows+"</ul>" : "<p>No "+scope+" artifacts yet.</p>")+(list.truncated ? '<a href="?cursor='+encodeURIComponent(list.cursor)+'">Next page</a>' : "")+(scope === "private" ? '<p><a href="/live">Live drafts</a></p><form method="post" action="/auth/logout"><button>Sign out</button></form>' : ""));
  }
  if (!match) return reply("Not found.",404);
  const key = match[1]+"/"+match[2], mode = match[3];
  const obj = mode ? await env.FILES.get(key) : await env.FILES.head(key);
  if (!obj) return reply("Not found.",404);
  const name = decodeURIComponent(obj.customMetadata?.name ?? key);
  const type = mime.get(name.split(".").pop()!.toLowerCase());
  if (!mode) return type ? viewer(name,"/"+key+"/preview") : redirect("/"+key+"/download");
  const download = mode === "/download" || !type;
  return reply("body" in obj ? (obj as R2ObjectBody).body : null,200,{"Content-Type":download ? "application/octet-stream" : type+(type.startsWith("text/") ? "; charset=utf-8" : ""),"Content-Disposition":download ? "attachment; filename*=UTF-8''"+encodeURIComponent(name).replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16)) : "inline","Content-Security-Policy":sandbox});
}
export { owner, page, viewer, reply, redirect, esc, sandbox, uuid, hash, getCookie };
export default {async fetch(req: Request,env: Env) {
  try { return await serve(req,env); } catch { return reply("Artifact service unavailable. Try again.",503); }
}};
