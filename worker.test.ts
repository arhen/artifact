import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import worker from "./worker.ts";

test("publish, sign in, view and download",async t=>{
  const objects = new Map<string,{key:string;body:ArrayBuffer;uploaded:Date;customMetadata:Record<string,string>}>();
  const env = {OWNER_GITHUB_ID:"15151850",PUBLIC_ORIGIN:"https://artifact.arhen.dev",UPLOAD_TOKEN:"upload-only",GITHUB_CLIENT_ID:"client",GITHUB_CLIENT_SECRET:"test-secret",SESSION_SECRET:"a".repeat(64),FILES:{
    async put(key:string,body:ArrayBuffer,opts:{customMetadata:Record<string,string>}){objects.set(key,{key,body,uploaded:new Date(),...opts});},
    get:(key:string)=>objects.get(key), head:(key:string)=>objects.get(key),
    list:({prefix}:{prefix:string})=>({objects:[...objects.values()].filter(x=>x.key.startsWith(prefix))})
  }} as unknown as Env;
  const request = (path:string,opts: RequestInit={})=>worker.fetch(new Request(new URL(path,"https://artifact.arhen.dev"),opts),env);
  const upload = (query:string,body:BodyInit="<h1>Result</h1>")=>request("/api/artifacts?"+query,{method:"POST",body,headers:{Authorization:"Bearer upload-only"}});
  assert.equal((await request("/api/artifacts",{method:"POST",body:"x"})).status,401);
  assert.equal((await upload("name=a&visibility=typo")).status,400);
  assert.equal((await upload("name=a%2Fb")).status,400);
  assert.equal((await upload("name=a",new Uint8Array(8*1024*1024+1))).status,413);
  const privRes = await upload("name=secret.html"), pubRes = await upload("name=%3Csample%3E.html&visibility=public");
  assert.equal(privRes.status,201);
  const priv = new URL((await privRes.json<{url:string}>()).url).pathname, pub = new URL((await pubRes.json<{url:string}>()).url).pathname;
  assert.match(priv,/^\/private\//);
  const home = await (await request("/")).text();
  assert.match(home,/<body class="home">/);assert.match(home,/href="\/public"/);assert.doesNotMatch(home,/&lt;sample&gt;|<ul class="index"/);
  assert.match(home,/href="\/favicon\.svg"/);
  assert.doesNotMatch(home,/<text\b|HARBOUR PRESS|TIDAL STUDIES/i);
  const icon=await request("/favicon.svg");assert.equal(icon.headers.get("Content-Type"),"image/svg+xml");assert.match(await icon.text(),/^<svg/);
  const index = await (await request("/public")).text();
  assert.match(index,/&lt;sample&gt;/); assert.doesNotMatch(index,/secret/);
  assert.match(index,/<body class="library">/);
  for (const origin of ["https://selfhost.example",""]) {
    const other = await worker.fetch(new Request("https://artifact.arhen.dev/"),{...env,PUBLIC_ORIGIN:origin});
    assert.match(await other.text(),/<h1>Public artifacts<\/h1>/);
    const unbranded=await worker.fetch(new Request(new URL(pub,"https://selfhost.example")),{...env,PUBLIC_ORIGIN:origin});
    assert.doesNotMatch(await unbranded.text(),/Back to Artifact|return-bar/);
  }
  assert.equal((await request(priv)).status,303);
  for (const suffix of ["/download","/preview"]) {
    assert.equal((await request(priv+suffix,{headers:{Authorization:"Bearer upload-only"}})).status,404);
    assert.equal((await request(priv+suffix,{headers:{Cookie:"__Host-session=invalid"}})).status,404);
  }
  assert.equal((await request(priv.replace("/private/","/public/"))).status,404);
  const frame=await (await request(pub)).text();
  assert.match(frame,/sandbox="allow-scripts"/); assert.match(frame,/Back to Artifact<\/a>/); assert.doesNotMatch(frame,/<nav|scenery|favicon/);
  const preview = await request(pub+"/preview");
  assert.equal(await preview.text(),"<h1>Result</h1>");
  assert.match(preview.headers.get("Content-Security-Policy")!,/sandbox allow-scripts;/);
  assert.doesNotMatch(preview.headers.get("Content-Security-Policy")!,/allow-same-origin/);

  const missing=await worker.fetch(new Request("https://artifact.arhen.dev/auth/login"),{...env,OWNER_GITHUB_ID:""});
  assert.equal(missing.status,503);
  const login = await request("/auth/login?next="+encodeURIComponent(priv));
  const cookie = login.headers.getSetCookie()[0].split(";")[0];
  const state = new URL(login.headers.get("Location")!).searchParams.get("state");
  const callback = "/auth/callback?code=test&state="+state;
  const withCookie = (Cookie:string)=>({headers:{Cookie}});
  assert.equal((await request(callback)).status,403);
  assert.equal((await request(callback+"X",withCookie(cookie))).status,403);
  let id = 123;
  t.mock.method(globalThis,"fetch",async (url:string,opts:{redirect:string;body:string})=>{
    if (url === "https://github.com/login/oauth/access_token") {
      assert.equal(opts.redirect,"manual");
      const verifier=new URLSearchParams(opts.body).get("code_verifier");
      const challenge=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier!))).toString("base64url");
      assert.equal(challenge,new URL(login.headers.get("Location")!).searchParams.get("code_challenge"));
      return Response.json({access_token:"unused"});
    }
    assert.equal(url,"https://api.github.com/user"); return Response.json({id,login:"arhen"});
  });
  const denied=await request(callback,withCookie(cookie));
  assert.equal(denied.status,403);
  assert.ok(denied.headers.getSetCookie().some(s=>s.startsWith("__Host-session=;") && s.includes("Max-Age=0")));
  id = 15151850;
  const signed = await request(callback,withCookie(cookie));
  assert.equal(signed.headers.get("Location"),priv);
  const session = signed.headers.getSetCookie().find(s=>s.startsWith("__Host-session="));
  assert.ok(session);
  assert.match(session,/HttpOnly; Secure; SameSite=Lax/);
  const signedIn = withCookie(session.split(";")[0]);
  const privateReq=new Request("https://artifact.arhen.dev"+priv+"/preview",signedIn);
  for(const SESSION_SECRET of [undefined,env.GITHUB_CLIENT_SECRET,"b".repeat(64)]) assert.equal((await worker.fetch(privateReq,{...env,SESSION_SECRET})).status,404);
  assert.equal((await worker.fetch(privateReq,{...env,GITHUB_CLIENT_SECRET:"rotated-oauth"})).status,200);
  assert.match(await (await request("/private",signedIn)).text(),/secret.html/);
  assert.equal((await request(priv,signedIn)).status,200);
  const file = await request(priv+"/download",signedIn);
  assert.match(file.headers.get("Content-Disposition")!,/^attachment/);
  assert.match(file.headers.get("Cache-Control")!,/no-store/);
  assert.equal(await file.text(),"<h1>Result</h1>");
  t.mock.method(Date,"now",()=>new Date().getTime()+9*3600e3);
  assert.equal((await request(priv+"/preview",signedIn)).status,404);
});

test("owner-managed private share links",async t=>{
  const store = new Map<string,{key:string;body:unknown;uploaded:Date;customMetadata:Record<string,string>}>();
  const FILES = {
    async put(key:string,body:unknown,opts:{customMetadata:Record<string,string>}){store.set(key,{key,body,uploaded:new Date(Date.now()),customMetadata:opts?.customMetadata ?? {}});},
    async get(key:string){return store.get(key) ?? null;},
    async head(key:string){return store.get(key) ?? null;},
    async delete(key:string){store.delete(key);},
    async list(opts:{prefix?:string;limit?:number;cursor?:string}={}){
      const keys=[...store.keys()].filter(k=>k.startsWith(opts.prefix ?? "")).sort();
      const start=opts.cursor ? Number(opts.cursor) : 0;
      const slice=keys.slice(start,start+(opts.limit ?? 100));
      return {objects:slice.map(k=>store.get(k)),truncated:start+slice.length<keys.length,cursor:String(start+slice.length)};
    }
  };
  const SECRET = "a".repeat(64);
  const env = {OWNER_GITHUB_ID:"15151850",PUBLIC_ORIGIN:"https://artifact.arhen.dev",UPLOAD_TOKEN:"upload-only",GITHUB_CLIENT_ID:"client",GITHUB_CLIENT_SECRET:"test-secret",SESSION_SECRET:SECRET,FILES} as unknown as Env;
  const origin = "https://artifact.arhen.dev";
  const request = (path:string,opts:RequestInit={})=>worker.fetch(new Request(new URL(path,origin),opts),env);
  const session = () => { const exp=String(Date.now()+8*3600e3); return "__Host-session="+exp+"."+createHmac("sha256",SECRET).update("artifact-session:15151850:"+exp).digest("hex"); };
  const form = (path:string,body:string,headers:Record<string,string>={})=>request(path,{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded",Cookie:session(),...headers},body});
  const upload = async (name:string,visibility:string,body:BodyInit)=>{ const r=await request("/api/artifacts?name="+encodeURIComponent(name)+"&visibility="+visibility,{method:"POST",body,headers:{Authorization:"Bearer upload-only"}}); assert.equal(r.status,201); return new URL((await r.json<{url:string}>()).url).pathname; };
  const noStore = (r:Response)=>{ assert.match(r.headers.get("Cache-Control")!,/no-store/); assert.equal(r.headers.get("Referrer-Policy"),"no-referrer"); };

  const a = await upload("alpha.html","private","<h1>Alpha</h1>");
  const b = await upload("beta.html","private","<h1>Beta</h1>");
  const pub = await upload("open.html","public","<h1>Open</h1>");
  assert.match(a,/^\/private\//);

  // Private URLs still require login, even with shares around.
  assert.equal((await request(a)).status,303);
  assert.equal((await request(a+"/preview")).status,404);
  assert.equal((await request(a+"/shares")).status,303);
  assert.equal((await request(a+"/shares",{headers:{Cookie:"__Host-session=invalid"}})).status,303);

  // Library rows link to the share UI; the share UI needs both expiry modes plus never.
  const lib = await (await request("/private",{headers:{Cookie:session()}})).text();
  assert.match(lib,new RegExp(a+"/shares"));
  assert.match(lib,/>Share</);
  const pubLib = await (await request("/public")).text();
  assert.doesNotMatch(pubLib,/\/shares/);
  const manage = await request(a+"/shares",{headers:{Cookie:session()}});
  assert.equal(manage.status,200);
  const manageHtml = await manage.text();
  assert.match(manageHtml,/value="never"/); assert.match(manageHtml,/value="ttl"/); assert.match(manageHtml,/value="at"/);
  assert.match(manageHtml,/name="ttl_value"/); assert.match(manageHtml,/name="ttl_unit"/);
  assert.match(manageHtml,/name="at"/); assert.match(manageHtml,/name="tz"/); assert.match(manageHtml,/>UTC</);
  assert.match(manageHtml,/No active links/);

  // Create/revoke are owner-only and same-origin.
  assert.equal((await form(a+"/shares","mode=never",{Cookie:""})).status,403);
  assert.equal((await form(a+"/shares","mode=never",{Origin:"https://evil.example"})).status,403);
  assert.equal((await request("/shares/"+"0".repeat(64)+"/revoke")).status,405);
  assert.equal((await request(pub+"/shares")).status,404);
  assert.equal((await form(pub+"/shares","mode=never")).status,405);
  assert.equal((await form(a+"/shares","mode=never",{["Content-Type"]:"text/plain"})).status,400);
  assert.equal((await form(a+"/shares","mode=ttl&ttl_value=0&ttl_unit=hours")).status,400);
  assert.equal((await form(a+"/shares","mode=ttl&ttl_value=2&ttl_unit=fortnights")).status,400);
  assert.equal((await form(a+"/shares","mode=at&at=2000-01-01T00%3A00&tz=Z")).status,400);
  assert.equal((await form(a+"/shares","mode=at&at=2030-01-01T00%3A00&tz=")).status,400);

  // Never-expiring link: anonymous read works, private URL stays gated.
  const created = await form(a+"/shares","mode=never");
  assert.equal(created.status,200);
  const createdHtml = await created.text();
  const token = createdHtml.match(/\/s\/([0-9a-f]{64})/)?.[1];
  assert.ok(token);
  assert.match(createdHtml,/copy now/i);
  assert.match(createdHtml,/\/shares\/[0-9a-f]{64}\/revoke/);
  const id = createHash("sha256").update(token).digest("hex");
  assert.ok(store.has("shares/"+id));
  assert.ok(!JSON.stringify([...store.keys()]).includes(token));
  const landing = await request("/s/"+token);
  assert.equal(landing.status,200); noStore(landing);
  const landingHtml = await landing.text();
  assert.match(landingHtml,/sandbox="allow-scripts"/); assert.match(landingHtml,/Back to Artifact/);
  assert.match(landingHtml,new RegExp("/s/"+token+"/preview"));
  const preview = await request("/s/"+token+"/preview");
  assert.equal(await preview.text(),"<h1>Alpha</h1>");
  assert.match(preview.headers.get("Content-Security-Policy")!,/sandbox allow-scripts;/);
  assert.doesNotMatch(preview.headers.get("Content-Security-Policy")!,/allow-same-origin/);
  noStore(preview);
  const download = await request("/s/"+token+"/download");
  assert.match(download.headers.get("Content-Disposition")!,/^attachment/);
  noStore(download);
  assert.equal((await request(a)).status,303);
  assert.match(await (await request(a+"/preview",{headers:{Cookie:session()}})).text(),/Alpha/);

  // Uniform denial: invalid, malformed and tampered links share one response.
  const invalid = await request("/s/"+"0".repeat(64)+"/preview");
  assert.equal(invalid.status,404); noStore(invalid);
  const invalidBody = await invalid.text();
  assert.equal(invalidBody,"Not found.");
  const wrong=token.slice(0,63)+(token.endsWith("0")?"1":"0");
  assert.equal((await request("/s/"+wrong+"/preview")).status,404);
  assert.equal(await (await request("/s/"+wrong+"/preview")).text(),invalidBody);
  assert.equal((await request("/s/short")).status,404);
  assert.equal(await (await request("/s/short")).text(),invalidBody);
  assert.equal((await request("/s/"+token+"/preview",{headers:{Authorization:"Bearer upload-only"}})).status,200);
  assert.equal((await request("/s/"+token+"/shares")).status,404);
  assert.equal((await request("/shares")).status,404);

  // Exact object binding: the link serves only its own file.
  assert.doesNotMatch(await (await request("/s/"+token+"/preview")).text(),/Beta/);

  // Unknown types redirect to download, like direct file URLs.
  const c = await upload("blob.bin","private","binary-bytes");
  const createdBin = await form(c+"/shares","mode=never");
  const binToken = (await createdBin.text()).match(/\/s\/([0-9a-f]{64})/)?.[1];
  assert.ok(binToken);
  const binLanding = await request("/s/"+binToken);
  assert.equal(binLanding.status,303);
  assert.equal(binLanding.headers.get("Location"),"/s/"+binToken+"/download");
  noStore(binLanding);
  const binDl = await request("/s/"+binToken+"/download");
  assert.equal(await binDl.text(),"binary-bytes");
  assert.match(binDl.headers.get("Content-Security-Policy")!,/sandbox/);
  await form("/shares/"+createHash("sha256").update(binToken).digest("hex")+"/revoke","");

  // Public files do not need shares: no share record can point at one.
  assert.ok(![...store.keys()].some(k=>k.startsWith("shares/") && store.get(k)!.customMetadata.target === pub));

  // Duration + explicit-timezone expiry, with an exact expiry edge.
  const t0 = Date.now(); let skew = 0;
  t.mock.method(Date,"now",()=>t0+skew);
  const ttlRes = await form(b+"/shares","mode=ttl&ttl_value=60&ttl_unit=seconds");
  assert.equal(ttlRes.status,200);
  const ttlToken = (await ttlRes.text()).match(/\/s\/([0-9a-f]{64})/)?.[1];
  assert.ok(ttlToken);
  skew = 59*1000;
  assert.equal((await request("/s/"+ttlToken+"/preview")).status,200);
  skew = 60*1000;
  assert.equal((await request("/s/"+ttlToken)).status,404);
  assert.equal(await (await request("/s/"+ttlToken+"/preview")).text(),invalidBody);
  skew = 61*1000;
  assert.equal((await request("/s/"+ttlToken+"/download")).status,404);
  skew = 0;
  const wall = new Date(t0+3*3600e3);
  const p2 = (n:number)=>String(n).padStart(2,"0");
  const local = `${wall.getUTCFullYear()}-${p2(wall.getUTCMonth()+1)}-${p2(wall.getUTCDate())}T${p2(wall.getUTCHours())}:${p2(wall.getUTCMinutes())}`;
  const atRes = await form(b+"/shares","mode=at&at="+encodeURIComponent(local)+"&tz="+encodeURIComponent("+02:00"));
  assert.equal(atRes.status,200);
  const atToken = (await atRes.text()).match(/\/s\/([0-9a-f]{64})/)?.[1];
  assert.ok(atToken);
  const expected = Date.parse(local+":00+02:00");
  skew = expected-t0-120000;
  assert.equal((await request("/s/"+atToken+"/preview")).status,200);
  skew = expected-t0+120000;
  assert.equal((await request("/s/"+atToken+"/preview")).status,404);
  assert.equal(await (await request("/s/"+atToken)).text(),invalidBody);
  skew = 0;

  // Revocation is owner-only, same-origin, and denies uniformly afterwards.
  assert.equal((await request("/shares/"+id+"/revoke",{method:"POST",headers:{Origin:origin}})).status,403);
  assert.equal((await form("/shares/"+id+"/revoke","",{Origin:"https://evil.example"})).status,403);
  const revoke = await form("/shares/"+id+"/revoke","");
  assert.equal(revoke.status,303);
  assert.equal(revoke.headers.get("Location"),a+"/shares");
  assert.ok(!store.has("shares/"+id));
  assert.equal((await request("/s/"+token+"/preview")).status,404);
  assert.equal(await (await request("/s/"+token+"/preview")).text(),invalidBody);
  assert.equal((await request("/s/"+token)).status,404);
  assert.equal((await form("/shares/"+id+"/revoke","")).status,404);
  assert.match(await (await request(a+"/shares",{headers:{Cookie:session()}})).text(),/No active links/);

  // Listing and pagination do not disturb surviving links or revocation.
  const keep = (await form(b+"/shares","mode=never"));
  const keepToken = (await keep.text()).match(/\/s\/([0-9a-f]{64})/)?.[1];
  assert.ok(keepToken);
  const keepId = createHash("sha256").update(keepToken).digest("hex");
  for (let i=0;i<102;i++) await upload("f"+i+".txt","private","x");
  const page1 = await request("/private",{headers:{Cookie:session()}});
  assert.equal(page1.status,200);
  const cursor = (await page1.text()).match(/cursor=([^"&]+)/)?.[1];
  assert.ok(cursor);
  const page2 = await request("/private?cursor="+encodeURIComponent(cursor),{headers:{Cookie:session()}});
  assert.equal(page2.status,200);
  assert.equal((await request("/s/"+keepToken+"/preview")).status,200);
  const listed = await request(b+"/shares",{headers:{Cookie:session()}});
  assert.equal(listed.status,200);
  assert.match(await listed.text(),new RegExp("/shares/"+keepId+"/revoke"));
  const paged = await request(b+"/shares?cursor="+encodeURIComponent(cursor),{headers:{Cookie:session()}});
  assert.equal(paged.status,200);
  const revokeKeep = await form("/shares/"+keepId+"/revoke","");
  assert.equal(revokeKeep.status,303);
  assert.equal((await request("/s/"+keepToken+"/preview")).status,404);
  assert.equal(await (await request("/s/"+keepToken)).text(),invalidBody);

  // Same UI and reads work on non-archive hosts with no CLI changes.
  const plainEnv = {...env,PUBLIC_ORIGIN:"https://selfhost.example"};
  const plainReq = (path:string,opts:RequestInit={})=>worker.fetch(new Request(new URL(path,"https://selfhost.example"),opts),plainEnv);
  assert.equal((await plainReq(a+"/shares",{headers:{Cookie:session()}})).status,200);
  assert.match(await (await plainReq("/private",{headers:{Cookie:session()}})).text(),/>Share</);
  assert.equal(await (await plainReq("/s/"+keepToken)).text(),invalidBody);
  assert.equal(await (await plainReq("/s/"+ttlToken+"/preview")).text(),"<h1>Beta</h1>");
});
