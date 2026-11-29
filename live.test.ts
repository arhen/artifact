import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdtemp, rm, writeFile, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("two live agents, isolated watchers, durable drafts and immutable releases",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"artifact-room-"));
  const secret=createHash("sha256").update(crypto.randomUUID()).digest("hex"),expiry=Date.now()+600000,origin="https://artifact.arhen.dev";
  const Cookie="__Host-session="+expiry+"."+createHmac("sha256",secret).update("artifact-session:15151850:"+expiry).digest("hex");
  const opts={...convertV4MiniflareOptions({modules:true,scriptPath:".cloudflare/output/v0/workers/default/bundle/index.js",compatibilityDate:"2026-10-19",durableObjects:{APPROVALS:{className:"Approvals",useSQLite:true},ROOMS:{className:"LiveRoom",useSQLite:true}},r2Buckets:["FILES"],ratelimits:{CLAIM_LIMIT:{namespace_id:"1001",simple:{limit:60,period:60}}},bindings:{OWNER_GITHUB_ID:"15151850",PUBLIC_ORIGIN:origin,SESSION_SECRET:secret,GITHUB_CLIENT_SECRET:"test-oauth",UPLOAD_TOKEN:"launcher-test"}}),resourcePersistencePath:dir};
  let mf=new Miniflare(opts);
  t.after(async()=>{await mf.dispose();await rm(dir,{recursive:true,force:true});});
  const req=(path:string,method="GET",headers:Record<string,string>={},data?:unknown)=>mf.dispatchFetch(origin+path,{method,headers,redirect:"manual",body:data===undefined?undefined:JSON.stringify(data)});
  const human={Cookie,Origin:origin};
  assert.equal((await req("/live")).status,303);
  const create=await req("/live?name=Test","POST",human);
  const room=create.headers.get("location");assert.ok(room);assert.match(room,/^\/live\//);
  const watch=await (await req(room,"GET",human)).text();
  assert.match(watch,/sandbox="allow-scripts"/);assert.doesNotMatch(watch,/<nav|<header|Workbench|scenery/);
  assert.equal((await req(room+"/content")).status,404);
  const desk=await (await req(room+"/workbench","GET",human)).text();
  assert.match(desk,/<h2>Workbench<\/h2>/);
  for(const id of ["preview","editor","agents","invite","credential","release","history","notice"])assert.ok(desk.includes('id="'+id+'"'));
  assert.equal((await req(room+"/render")).status,404);
  assert.equal((await req(room+"/sync","GET",{Cookie,Origin:"https://else.invalid",Upgrade:"websocket"})).status,403);
  const tok=async (name:string)=>{
    const res=await req(room+"/token","POST",human,{name});assert.equal(res.status,201,await res.clone().text());
    return {Authorization:"Bearer "+(await res.json() as {token:string}).token};
  };
  const a=await tok("Claude"),b=await tok("Codex");
  const other=(await req("/live","POST",human)).headers.get("location");
  assert.equal((await req(other+"/state","GET",a)).status,401);
  assert.equal((await req(room+"/render","GET",a)).status,404);
  assert.equal((await req(room+"/publish","POST",a,{visibility:"public"})).status,404);
  const sockets=[];
  for(let i=0;i<2;i++){
    const r=await req(room+"/sync","GET",{...human,Upgrade:"websocket"});
    assert.equal(r.status,101);
    const ws=r.webSocket;assert.ok(ws);ws.accept();const seen:unknown[]=[];
    ws.addEventListener("message",e=>seen.push(e.data));sockets.push({ws,seen});
  }
  const edit=(hdr:Record<string,string>,find:string,replace:string,target?:string)=>req(room+"/edit","POST",hdr,{find,replace,target});
  assert.equal((await edit(a,"","<h1 id=t>Title</h1><p>Body</p>","t")).status,200);
  const updates=await Promise.all([edit(a,"Title","Hello","t"),edit(b,"Body","World")]);
  assert.deepEqual(updates.map(r=>r.status),[200,200]);
  assert.equal((await edit(b,"Title","Stale")).status,409);
  const source="<h1 id=t>Hello</h1><p>World</p>";
  assert.equal((await (await req(room+"/state","GET",a)).json() as {source:string}).source,source);
  assert.equal((await req(room+"/presence","POST",b,{pointer:{x:2,y:0}})).status,400);
  assert.equal((await req(room+"/presence","POST",b,{status:"Reviewing",pointer:{x:0.4,y:0.7}})).status,200);
  for(const {ws,seen} of sockets){
    for(let i=0;i<50 && !seen.some(s=>typeof s==="string" && s.includes("Reviewing"));i++)await new Promise(r=>setTimeout(r,10));
    assert.ok(seen.some(s=>typeof s!=="string"));
    assert.ok(seen.some(s=>typeof s==="string" && s.includes("Claude") && s.includes("Reviewing")));ws.close();
  }
  const content=await req(room+"/content","GET",human);
  assert.equal(await content.text(),source);assert.match(content.headers.get("Content-Security-Policy")!,/sandbox allow-scripts/);
  const post=(visibility:string,src:string)=>req(room+"/publish","POST",human,{visibility,expected:createHash("sha256").update(src).digest("hex")});
  assert.equal((await post("public","stale")).status,409);
  const v1=await (await post("public",source)).json() as {latest:string;url:string};
  const current=await req(v1.latest);assert.equal(current.status,303,JSON.stringify(v1)+" "+await current.clone().text());const path1=current.headers.get("location");assert.ok(path1);assert.match(path1,/^\/public\//);
  assert.equal((await edit(b,"World","Next")).status,200);
  assert.equal(await (await req(path1+"/preview")).text(),source);
  const next=source.replace("World","Next");
  assert.equal((await post("private",next)).status,409);
  const v2=await (await post("public",next)).json() as {version:number};
  assert.equal(v2.version,2);
  assert.equal((await req(v1.url)).headers.get("location"),path1);
  assert.notEqual((await req(v1.latest)).headers.get("location"),path1);
  await mf.dispose();mf=new Miniflare(opts);
  assert.equal((await (await req(room+"/state","GET",a)).json() as {source:string}).source,next);
  assert.equal((await (await req(room+"/versions","GET",human)).json() as unknown[]).length,2);

  await t.test("an ordinary CLI needs owner approval and stores only room-scoped grants",async ()=>{
    const api=(await mf.ready).origin;
    function cli(args:string[],input?:string) {
      const env:NodeJS.ProcessEnv={...process.env,HOME:dir,ARTIFACT_ORIGIN:api};delete env.ARTIFACT_UPLOAD_TOKEN;
      const child=spawn(process.execPath,["cli/dist/artifact.mjs",...args],{env,stdio:"pipe"});
      let out="",err="";child.stdout.on("data",s=>out+=s);child.stderr.on("data",s=>err+=s);
      child.stdin.end(input);const done=new Promise(resolve=>child.once("close",resolve));
      return {child,done,out:()=>out,err:()=>err};
    }
    const c=cli(["start","Browser approval"]);
    try{
      for(let i=0;i<100 && !c.err().includes("Terminal code:");i++)await delay(25);
      const approval=new URL(c.err().match(/Approve on your device: (\S+)/)![1]).pathname;
      const code=c.err().match(/Terminal code: (\w{8})/)![1];
      assert.equal((await req(approval)).status,303);
      assert.equal((await req(approval,"GET",human)).status,200);
      const send=(headers:Record<string,string>,value:string)=>mf.dispatchFetch(origin+approval,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",...headers},body:"code="+value,redirect:"manual"});
      assert.equal((await send({Origin:origin},code)).status,403);
      assert.equal((await send({...human,Origin:"https://other.invalid"},code)).status,403);
      assert.equal((await send(human,"wrong")).status,403);
      assert.equal((await req(approval.replace("/approve/","/api/claim/"),"POST",{Authorization:"Bearer "+"0".repeat(64)})).status,401);
      assert.equal((await send(human,code)).status,200);
      assert.equal((await send(human,code)).status,409);
      let timer;
      try{assert.equal(await Promise.race([c.done,new Promise(resolve=>{timer=setTimeout(()=>resolve(-1),12000);})]),0,c.err());}finally{clearTimeout(timer);}
      const result=JSON.parse(c.out());
      assert.ok(!c.out().includes('"token"'));
      const file=result.agents[0].file;
      if(process.getuid)assert.equal((await stat(file)).mode&0o077,0);
      const e=cli(["edit",file],JSON.stringify({find:"",replace:"Approved edit"}));assert.equal(await e.done,0,e.err());
      const s=cli(["state",file]);assert.equal(await s.done,0,s.err());assert.equal(JSON.parse(s.out()).source,"Approved edit");
      assert.equal((await req(new URL(result.published).pathname)).status,404);
    }finally{if(c.child.exitCode===null)c.child.kill();await c.done;}
  });
  await t.test("one approval admits exactly one claimant",async ()=>{
    const verifier="a".repeat(64), label=Buffer.from("Separate room").toString("base64url"),end=Date.now()+600000;
    const id=createHash("sha256").update(verifier+"."+end+"."+label).digest("hex"),ticket=id+"/"+end+"/"+label;
    const claim=()=>req("/api/claim/"+ticket,"POST",{Authorization:"Bearer "+verifier});
    assert.equal((await claim()).status,202);
    assert.equal((await req("/approve/"+id+"/1000000000000/"+label,"GET",human)).status,410);
    const ok=await mf.dispatchFetch(origin+"/approve/"+ticket,{method:"POST",headers:{...human,"Content-Type":"application/x-www-form-urlencoded"},body:"code="+id.slice(0,8)});
    assert.equal(ok.status,200);
    assert.deepEqual((await Promise.all([claim(),claim()])).map(r=>r.status).sort(),[201,202]);
  });

  if(process.env.ARTIFACT_BENCH==="1")await t.test("measure concurrent edits with two watchers",async ()=>{
    const watchers=[];
    for(let i=0;i<2;i++){const {webSocket}=await req(room+"/sync","GET",{...human,Upgrade:"websocket"});assert.ok(webSocket);webSocket.accept();watchers.push(webSocket);}
    try{
      assert.equal((await edit(a,next,"x".repeat(65536)+" left:0; right:0;")).status,200);
      const samples:number[]=[],start=performance.now();
      await Promise.all(([[a,"left"],[b,"right"]] as const).map(async([actor,key])=>{
        for(let i=0;i<100;i++){
          const before=performance.now();
          assert.equal((await edit(actor,key+":"+i+";",key+":"+(i+1)+";")).status,200);
          samples.push(performance.now()-before);
        }
      }));
      const duration=performance.now()-start;samples.sort((a,b)=>a-b);
      assert.ok((await (await req(room+"/state","GET",a)).json() as {source:string}).source.endsWith("left:100; right:100;"));
      t.diagnostic("Local workerd, 64KiB, 2 writers/2 sockets, 200 edit ACKs: p50="+samples[99].toFixed(1)+"ms p95="+samples[189].toFixed(1)+"ms, "+(200000/duration).toFixed(0)+" edits/s");
    }finally{for(const ws of watchers)ws.close();}
  });

  await t.test("same-title launches stream privately by default and can opt out",async ()=>{
    assert.equal((await req("/api/builds?name=Demo","POST",a)).status,401);
    const gate=join(dir,"release"),api=(await mf.ready).origin;
    await writeFile(join(dir,"pi"),`#!/usr/bin/env node
const fs=require("node:fs");
const emit=e=>console.log(JSON.stringify(e));
if(process.env.ARTIFACT_UPLOAD_TOKEN)process.exit(12);
const style=process.argv.some(a=>a.startsWith("Write only CSS"));
const partial=style?"main{":"<p>",final=partial+process.env.BUILD_LABEL+(style?"}":"</p>");
emit({type:"message_update",assistantMessageEvent:{type:"text_delta",delta:partial}});
const t=setInterval(()=>{if(fs.existsSync(process.env.TEST_GATE)){clearInterval(t);emit({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:final}]}});}},25);
`,{mode:0o700});
    function start(label:string,flags:string[]=[]){
      const child=spawn(process.execPath,["cli/dist/build.mjs",...flags,"Same title"],{env:{...process.env,PATH:dir+":"+process.env.PATH,ARTIFACT_UPLOAD_TOKEN:"launcher-test",ARTIFACT_ORIGIN:api,TEST_GATE:gate,BUILD_LABEL:label},stdio:["ignore","pipe","pipe"]});
      let stdout="",stderr="";child.stdout.on("data",s=>stdout+=s);child.stderr.on("data",s=>stderr+=s);
      const done=new Promise(resolve=>child.on("close",resolve));
      return {done,child,out:()=>stdout,err:()=>stderr};
    }
    const builds=[start("FIRST"),start("SECOND"),start("QUIET",["--no-live"])];
    try {
      async function wait(fn:()=>boolean|Promise<boolean>){
        for(let i=0;i<200;i++){if(await fn())return;await delay(25);}
        assert.fail("Timed out waiting for launch: "+builds.map(b=>b.err()).join(" "));
      }
      await wait(()=>builds.every(b=>b.out().includes("Published (after first release):")));
      const paths=builds.map(b=>new URL(b.out().split("\n")[0].slice(7)).pathname);
      assert.equal(new Set(paths).size,3);
      const render=async (path:string)=>(await req(path+"/render","GET",human)).text();
      await wait(async()=> (await render(paths[0])).includes("main{") && (await render(paths[1])).includes("<p>"));
      assert.doesNotMatch(await render(paths[2]),/<main|main\{/);
      assert.ok(builds.every(b=>b.child.exitCode===null));
      for(const path of paths)assert.equal((await req(path.replace("/live/","/published/"))).status,404);
      await writeFile(gate,"go");
      assert.deepEqual(await Promise.all(builds.map(b=>b.done)),[0,0,0],builds.map(b=>b.err()).join(" "));
      for(const [i,label] of ["FIRST","SECOND","QUIET"].entries()){
        const html=await render(paths[i]);
        assert.ok(html.includes("<p>"+label+"</p>") && html.includes("main{"+label+"}"));
        assert.doesNotMatch(html,/<!--html:|\/\*css:/);
        assert.deepEqual(await (await req(paths[i]+"/versions","GET",human)).json(),[]);
      }
    } finally {await writeFile(gate,"stop");for(const b of builds)if(b.child.exitCode===null)b.child.kill();await Promise.all(builds.map(b=>b.done));}
  });
});

test("live collaboration: immediate local preview, named pins, honest status", async t => {
  const dir = await mkdtemp(join(tmpdir(), "artifact-collab-"));
  const secret = createHash("sha256").update(crypto.randomUUID()).digest("hex");
  const expiry = Date.now() + 600000;
  const origin = "https://artifact.arhen.dev";
  const Cookie = "__Host-session=" + expiry + "." + createHmac("sha256", secret).update("artifact-session:15151850:" + expiry).digest("hex");
  const opts = { ...convertV4MiniflareOptions({ modules: true, scriptPath: ".cloudflare/output/v0/workers/default/bundle/index.js", compatibilityDate: "2026-10-19", durableObjects: { APPROVALS: { className: "Approvals", useSQLite: true }, ROOMS: { className: "LiveRoom", useSQLite: true } }, r2Buckets: ["FILES"], bindings: { OWNER_GITHUB_ID: "15151850", PUBLIC_ORIGIN: origin, SESSION_SECRET: secret, GITHUB_CLIENT_SECRET: "test-oauth", UPLOAD_TOKEN: "launcher-test" } }), resourcePersistencePath: dir };
  let mf = new Miniflare(opts);
  t.after(async () => { await mf.dispose(); await rm(dir, { recursive: true, force: true }); });
  const req = (path: string, method = "GET", headers: Record<string, string> = {}, data?: unknown) => mf.dispatchFetch(origin + path, { method, headers, redirect: "manual", body: data === undefined ? undefined : JSON.stringify(data) });
  const human = { Cookie, Origin: origin };
  const room = (await req("/live?name=Pin", "POST", human)).headers.get("location")!;
  assert.match(room, /^\/live\//);

  // Watch viewer: zero chrome, ephemeral overlay, no permanent nav/header.
  const watchRes = await req(room, "GET", human);
  const watch = await watchRes.text();
  assert.match(watch, /sandbox="allow-scripts"/);
  assert.doesNotMatch(watch, /allow-same-origin|allow-top-navigation/);
  assert.doesNotMatch(watch, /<nav|<header|Workbench|scenery/);
  assert.match(watch, /id="pins"/);
  assert.match(watch, /id="live-status"/);
  assert.match(watch, /pointer-events:none/);
  const csp = watchRes.headers.get("Content-Security-Policy")!;
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /connect-src 'self' wss?:/);
  const scriptSrc = watch.match(/<script src="([^"]+)" defer><\/script>/)?.[1];
  assert.ok(scriptSrc);
  const client = await (await req(scriptSrc!, "GET", human)).text();
  // Fast socket-driven local preview: srcdoc + hidden-aware (no 350ms/rAF stall).
  assert.match(client, /srcdoc/);
  assert.match(client, /queueMicrotask/);
  assert.match(client, /document\.hidden/);
  assert.match(client, /targets/);
  assert.match(client, /points/);
  assert.doesNotMatch(client, /\?at=/);
  assert.doesNotMatch(client, /allow-same-origin/);
  // Only non-sensitive wildcard posts: payloads around postMessage must never
  // carry source, tokens, or credentials (frame can navigate itself).
  const hits = [...client.matchAll(/postMessage/g)];
  assert.ok(hits.length >= 2);
  for (const h of hits) {
    const ctx = client.slice(Math.max(0, h.index! - 200), h.index! + 200).toLowerCase();
    assert.doesNotMatch(ctx, /bearer|authorization|__host-session|set-cookie/);
    assert.ok(ctx.includes("targets") || ctx.includes("points") || ctx.includes("broadcast") || ctx.includes("channel"));
  }

  // Tokens for two agents.
  const tok = async (name: string) => ({ Authorization: "Bearer " + (await (await req(room + "/token", "POST", human, { name })).json() as { token: string }).token });
  const a = await tok("Claude"), b = await tok("Codex");
  const state = async (h: Record<string, string>) => (await (await req(room + "/state", "GET", h)).json() as { source: string }).source;
  assert.equal(await state(a), "");
  // Empty draft: content exact empty, render carries sandboxed geometry.
  assert.equal(await (await req(room + "/content", "GET", human)).text(), "");
  const emptyRender = await req(room + "/render", "GET", human);
  assert.match(emptyRender.headers.get("Content-Security-Policy")!, /sandbox allow-scripts/);
  assert.match(emptyRender.headers.get("Content-Security-Policy")!, /default-src 'none'/);
  const emptyBody = await emptyRender.text();
  assert.match(emptyBody, /postMessage/);
  assert.match(emptyBody, /targets/);

  // Edit with target + pointer/normalized geometry; status-only typing stays honest.
  assert.equal((await req(room + "/edit", "POST", a, { find: "", replace: "<h1 id=t>Hi</h1>", target: "t" })).status, 200);
  const before = await state(a);
  // Status-only presence (typing, no pointer/target): accepted, source untouched.
  assert.equal((await req(room + "/presence", "POST", b, { status: "Typing" })).status, 200);
  assert.equal(await state(a), before);
  // Both pointer and target together: rejected. Out-of-range pointer: rejected.
  assert.equal((await req(room + "/presence", "POST", b, { pointer: { x: 0.2, y: 0.3 }, target: "t" })).status, 400);
  assert.equal((await req(room + "/presence", "POST", b, { pointer: { x: 2, y: 0 } })).status, 400);
  // Normalized pointer accepted; target accepted.
  assert.equal((await req(room + "/presence", "POST", b, { status: "Reviewing", pointer: { x: 0.4, y: 0.7 } })).status, 200);
  assert.equal((await req(room + "/presence", "POST", a, { status: "Editing", target: "t" })).status, 200);
  assert.equal(await state(a), before);
  // Public content stays exact source (no geometry script injected).
  const contentRes = await req(room + "/content", "GET", human);
  const contentText = await contentRes.text();
  assert.equal(contentText, before);
  assert.match(contentRes.headers.get("Content-Security-Policy")!, /sandbox allow-scripts/);
  assert.doesNotMatch(contentText, /postMessage/);
  const renderBody = await (await req(room + "/render", "GET", human)).text();
  assert.ok(renderBody.includes(before));
  assert.match(renderBody, /postMessage/);
});
