import test from "node:test";
import assert from "node:assert/strict";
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
  const index = await (await request("/public")).text();
  assert.match(index,/&lt;sample&gt;/); assert.doesNotMatch(index,/secret/);
  assert.match(index,/<body class="library">/);
  for (const origin of ["https://selfhost.example",""]) {
    const other = await worker.fetch(new Request("https://artifact.arhen.dev/"),{...env,PUBLIC_ORIGIN:origin});
    assert.match(await other.text(),/<h1>Public artifacts<\/h1>/);
  }
  assert.equal((await request(priv)).status,303);
  for (const suffix of ["/download","/preview"]) {
    assert.equal((await request(priv+suffix,{headers:{Authorization:"Bearer upload-only"}})).status,404);
    assert.equal((await request(priv+suffix,{headers:{Cookie:"__Host-session=invalid"}})).status,404);
  }
  assert.equal((await request(priv.replace("/private/","/public/"))).status,404);
  const frame=await (await request(pub)).text();
  assert.match(frame,/sandbox="allow-scripts"/); assert.doesNotMatch(frame,/<nav|<header|scenery|Archive/);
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
  assert.equal((await request(callback,withCookie(cookie))).status,403);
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
