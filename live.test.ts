import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdtemp, rm, writeFile, readFile, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
  await t.test("crawler sees artifact metadata, pinned editions, and only public covers",async()=>{
    async function upload(name:string,body:string,visibility="public"){
      const res=await mf.dispatchFetch(origin+"/api/artifacts?"+new URLSearchParams({name,visibility}),{method:"POST",headers:{Authorization:"Bearer launcher-test"},body});
      assert.equal(res.status,201);
      return res.json() as Promise<{url:string;latest:string}>;
    }
    const head=async(url:string)=>(await (await mf.dispatchFetch(url,{redirect:"manual"})).text()).split("</head>")[0];
    const photo=await upload("chart.png","image fixture");
    const report=await upload("before-after.html",'<title>Artifact</title><h1>Cost &amp; performance</h1><p>Readers wait <strong>less</strong>.</p>');
    const v1=await head(report.url+"?tracking=1");
    assert.ok(v1.includes('<title>Cost &amp; performance</title>'),v1);
    assert.doesNotMatch(v1,/name="description"|og:description|twitter:description/);
    assert.ok(v1.includes('property="og:url" content="'+report.url+'"'));
    assert.ok(v1.includes('name="twitter:card" content="summary_large_image"'));
    const image=v1.match(/property="og:image" content="([^"]+)"/)![1];
    assert.equal(image,report.url+"/card.png");
    const png=await mf.dispatchFetch(image);
    assert.equal(png.headers.get("Content-Type"),"image/png");
    const bytes=new Uint8Array(await png.arrayBuffer());assert.deepEqual([...bytes.slice(0,8)],[137,80,78,71,13,10,26,10]);
    assert.equal(new DataView(bytes.buffer).getUint32(16),1200);
    const updated=await upload("before-after.html",'<meta property="og:title" content="Results &quot;Q4&quot;"><meta name="description" content="New results"><meta property="og:image" content="'+photo.url+'/preview"><title>Ignored</title>');
    const latest=await head(report.latest);
    for(const field of ['<title>Results &quot;Q4&quot;</title>','property="og:url" content="'+report.latest+'"','property="og:image" content="'+updated.url+'/card.png"'])assert.ok(latest.includes(field),latest);
    assert.doesNotMatch(latest,/New results/);
    assert.ok((await head(report.latest+"?version="+new URL(report.url).pathname.split("/").pop())).includes('<title>Cost &amp; performance</title>'));
    const privateReport=await upload("confidential.html","<h1>Restricted</h1>","private");
    assert.equal((await mf.dispatchFetch(privateReport.url,{redirect:"manual"})).status,303);
    const privateView=await mf.dispatchFetch(privateReport.url,{headers:human});
    assert.match(privateView.headers.get("X-Robots-Tag")!,/noindex/);
    assert.doesNotMatch(await privateView.text(),/og:image|Restricted/);
    for(const cover of [privateReport.url+"/preview","https://outside.invalid/cover.png"]){
      const bad=await upload("odd.html",'<meta property="og:image" content="'+cover+'"><title>&lt;img src=x&gt;</title>');
      const h=await head(bad.url);assert.ok(h.includes('&lt;img src=x&gt;'));assert.ok(h.includes('property="og:image" content="'+bad.url+'/card.png"'));assert.ok(!h.includes(cover));
      assert.equal((await mf.dispatchFetch(bad.url+"/card.png")).status,200);
    }
    assert.equal((await mf.dispatchFetch(updated.url,{method:"HEAD"})).status,200);
  });
  const create=await req("/live?name=Test","POST",human);
  const room=create.headers.get("location");assert.ok(room);assert.match(room,/^\/live\//);
  const watch=await (await req(room,"GET",human)).text();
  assert.match(watch,/sandbox="allow-scripts"/);assert.doesNotMatch(watch,/<nav|Workbench|scenery/);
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

  const api=(await mf.ready).origin;
  function cli(args:string[],input?:string) {
    const env:NodeJS.ProcessEnv={...process.env,HOME:dir,ARTIFACT_ORIGIN:api};delete env.ARTIFACT_UPLOAD_TOKEN;
    const child=spawn(process.execPath,["cli/dist/artifact.mjs",...args],{env,stdio:"pipe",timeout:20000});
    let out="",err="";child.stdout.on("data",s=>out+=s);child.stderr.on("data",s=>err+=s);
    child.stdin.end(input);const done=new Promise(resolve=>child.once("close",resolve));
    return {child,done,out:()=>out,err:()=>err};
  }

  await t.test("an ordinary CLI needs owner approval and stores only room-scoped grants",async ()=>{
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
  await t.test("one device sign-in creates and reopens live drafts and publishes without reapproval",async ()=>{
    const login=cli(["login","Fixture machine"]);
    try{
      for(let i=0;i<120 && !login.err().includes("Terminal code:");i++)await delay(25);
      const path=new URL(login.err().match(/https?:\/\/\S+\/approve-device\/\S+/)![0]).pathname;
      const code=login.err().match(/Terminal code: ([A-Fa-f0-9]{8})/)![1];
      assert.equal((await req(path)).status,303);
      const consent=await (await req(path,"GET",human)).text();
      assert.match(consent,/public/i);assert.match(consent,/publish/i);
      const submit=(headers:Record<string,string>,value:string)=>mf.dispatchFetch(origin+path,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",...headers},body:"code="+value,redirect:"manual"});
      assert.equal((await submit({Origin:origin},code)).status,403);
      assert.equal((await submit({...human,Origin:"https://else.invalid"},code)).status,403);
      assert.equal((await submit(human,"wrong")).status,403);
      assert.equal((await submit(human,code)).status,200);
      assert.equal(await login.done,0,login.err());
    }finally{if(login.child.exitCode===null)login.child.kill();await login.done;}
    const run=async(args:string[],input?:string)=>{
      const c=cli(args,input);assert.equal(await c.done,0,c.err());assert.doesNotMatch(c.err(),/Terminal code:/);
      assert.doesNotMatch(c.out()+c.err(),/ad1_[0-9a-f]{64}/);
      return c.out();
    };
    const draftList=async()=>(await req("/live","GET",human)).text();
    const previous=await draftList();
    const file=join(dir,"Fixed report.html");
    for(const visibility of ["private","public"]){
      const flags=visibility==="public"?["--public"]:[];
      const upload=async(text:string)=>{
        await writeFile(file,text);
        const output=await run(["upload",file,...flags]), url=new URL(output.match(/https?:\/\/\S+/)![0]);
        assert.equal(url.origin,api);assert.match(url.pathname,new RegExp("^/"+visibility+"/[a-f0-9-]{36}$"));
        return url.pathname;
      };
      const first=await upload("original"),second=await upload("correction");
      assert.notEqual(first,second);
      assert.equal(await (await req(first+"/preview","GET",human)).text(),"original");
      assert.equal(await (await req(second+"/preview","GET",human)).text(),"correction");
      assert.equal((await req(first+"/preview")).status,visibility==="public"?200:404);
      const listed=JSON.parse(await run(["files"])) as {url:string;latest:string}[];
      const family=listed.find(f=>f.url===api+second)!.latest,path=new URL(family).pathname;
      assert.equal(listed.find(f=>f.url===api+first)!.latest,family);
      const shelf=await (await req(visibility==="private"?"/private":"/public","GET",human)).text();
      assert.equal(shelf.split('href="'+path+'"').length,2,"only one library row per artifact");
      const renamed=join(dir,"renamed.html");await writeFile(renamed,"third");
      const third=new URL((await run(["update",family,renamed])).trim()).pathname;
      const detail=(p:string)=>req(p,"GET",human).then(r=>r.text());
      assert.match(await detail(path),new RegExp('src="'+third+'/preview"'));
      assert.match(await detail(path),/popovertarget="versions"/);
      assert.ok((await detail(path)).includes(`href="${first}"`));
      assert.match(await detail(path+"?version="+first.split("/").pop()),new RegExp('src="'+first+'/preview"'));
      assert.notEqual((await cli(["delete",family]).done),0,"Latest is not a deletion target");
      await run(["delete",family+"?version="+third.split("/").pop()]);
      assert.equal((await req(third+"/download","GET",human)).status,404);
      assert.match(await detail(path),new RegExp('src="'+second+'/preview"'));
      if(visibility==="private"){
        assert.equal((await req(path)).status,303);
        const link=new URL((await run(["share",api+first])).trim());
        assert.equal(await (await req(link.pathname+"/preview")).text(),"original");
        assert.equal((await req(link.pathname+"/download")).status,404);
        const moved=new URL((await run(["make-public",api+first])).trim());
        assert.equal(await (await req(moved.pathname+"/preview")).text(),"original");
        assert.equal((await req(first+"/preview","GET",human)).status,404);
        assert.equal((await req(link.pathname+"/preview")).status,404);
        assert.notEqual(await cli(["update",api+first,renamed]).done,0,"retired private URL cannot publish a public update");
        await run(["delete",moved.href]);assert.equal((await req(moved.pathname+"/preview")).status,404);
      }
    }
    assert.equal(await draftList(),previous,"fixed uploads must not create live drafts");
    for(const visibility of ["private","public"]){
      const publicWatch=visibility==="private"; // Exercise both combinations of watch and release audiences.
      const build=JSON.parse(await run(["start",visibility+" report",...(publicWatch?["--public"]:[])]));
      const draft=new URL(build.watch).pathname,latest=new URL(build.published).pathname;
      const options=visibility==="public"?["--public"]:[];
      assert.equal((await req(latest)).status,404);
      await run(["edit",build.agents[0].file],JSON.stringify({find:"",replace:"version one"}));
      assert.equal((await req(draft)).status,publicWatch?200:303);
      assert.equal((await req(draft+"/content")).status,publicWatch?200:404);
      if(publicWatch){
        assert.equal(await (await req(draft+"/content")).text(),"version one");
        const feed=await (await req(draft+"/feed")).json() as {expected:string;presence:Record<string,unknown>[]};
        assert.equal(feed.expected,createHash("sha256").update("version one").digest("hex"));
        assert.ok(feed.presence.some(a=>a.name==="Structure"));
        assert.ok(feed.presence.every(a=>!Object.hasOwn(a,"token") && !Object.hasOwn(a,"caret")));
        assert.equal((await req(room+"/feed")).status,404);
        assert.match((await req(draft+"/render")).headers.get("Content-Security-Policy")!,/sandbox allow-scripts/);
        assert.equal((await req(draft+"/workbench")).status,303);
        assert.equal((await req(draft+"/sync","GET",{Origin:origin,Upgrade:"websocket"})).status,404);
        for(const op of ["token","publish","edit","presence","state","versions"])assert.ok(!(await req(draft+"/"+op,["versions","state"].includes(op)?"GET":"POST",{Origin:origin})).ok);
      }
      await run(["publish",build.watch,...options]);
      const v1=(await req(latest+"/v/1","GET",human)).headers.get("location");
      assert.ok(v1?.startsWith("/"+visibility+"/"));
      const reopened=JSON.parse(await run(["open",build.watch]));
      assert.equal(reopened.watch,build.watch);assert.notEqual(reopened.agents[0].file,build.agents[0].file);
      await run(["edit",reopened.agents[0].file],JSON.stringify({find:"one",replace:"two"}));
      assert.equal(await (await req(draft+"/content","GET",human)).text(),"version two");
      await run(["publish",build.watch,...options]);
      assert.equal(await (await req(v1+"/preview","GET",human)).text(),"version one");
      const v2=(await req(latest,"GET",human)).headers.get("location");
      assert.ok(v2 && v2!==v1);assert.equal(await (await req(v2+"/preview","GET",human)).text(),"version two");
      if(visibility==="private"){
        assert.equal((await req(v2+"/preview")).status,404);
        const denied=cli(["publish",build.watch,"--public"]);assert.notEqual(await denied.done,0);
        const moved=new URL((await run(["make-public",api+v1])).trim());
        assert.equal((await req(latest+"/v/1")).headers.get("location"),moved.pathname);
        assert.equal(await (await req(moved.pathname+"/preview")).text(),"version one");
        assert.equal((await req(v2+"/preview")).status,404);
      }else {
        await run(["delete",api+v2]);
        assert.equal((await req(latest+"/v/2")).status,404);
        assert.equal((await req(latest)).headers.get("location"),v1);
      }
    }
    const foreign=cli(["publish",api+room,"--public"]);assert.notEqual(await foreign.done,0);
    await run(["logout"]);
    const fresh=cli(["start","Untrusted again"]);
    try{for(let i=0;i<100 && !fresh.err().includes("Terminal code:");i++)await delay(25);assert.match(fresh.err(),/\/approve\//);}
    finally{fresh.child.kill();await fresh.done;}
  });

  await t.test("one approval admits exactly one claimant",async ()=>{
    const verifier="a".repeat(64), label=Buffer.from("Separate room").toString("base64url"),end=Date.now()+600000;
    const id=createHash("sha256").update(verifier+"."+end+"."+label).digest("hex"),ticket=id+"/"+end+"/"+label;
    const claim=()=>req("/api/claim/"+ticket,"POST",{Authorization:"Bearer "+verifier});
    assert.equal((await claim()).status,202);
    assert.equal((await req("/approve/"+id+"/1000000000000/"+label,"GET",human)).status,410);
    const ok=await mf.dispatchFetch(origin+"/approve/"+ticket,{method:"POST",headers:{...human,"Content-Type":"application/x-www-form-urlencoded"},body:"code="+id.slice(0,8)});
    assert.equal(ok.status,200);
    assert.equal((await req("/api/claim-public/"+ticket,"POST",{Authorization:"Bearer "+verifier})).status,401);
    assert.deepEqual((await Promise.all([claim(),claim()])).map(r=>r.status).sort(),[201,202]);
  });

  await t.test("one-shot public live opt-in is disclosed and distinct from private consent",async ()=>{
    const c=cli(["start","Public rehearsal","--public"]);
    try{
      for(let i=0;i<150 && !c.err().includes("Terminal code:");i++)await delay(25);
      const approval=new URL(c.err().match(/Approve on your device: (\S+)/)![1]).pathname;
      assert.ok(approval.startsWith("/approve-public/"));
      const code=c.err().match(/Terminal code: (\w{8})/)![1];
      assert.equal((await req(approval)).status,303);
      assert.match(await (await req(approval,"GET",human)).text(),/anyone/i);
      const ok=await mf.dispatchFetch(origin+approval,{method:"POST",headers:{...human,"Content-Type":"application/x-www-form-urlencoded"},body:"code="+code});assert.equal(ok.status,200);
      assert.equal(await c.done,0,c.err());
      const b=JSON.parse(c.out());assert.equal((await req(new URL(b.watch).pathname)).status,200);
      assert.equal((await req(new URL(b.published).pathname)).status,404);
    }finally{if(c.child.exitCode===null)c.child.kill();await c.done;}
  });

  await t.test("machine publishing is bound to its own rooms and revocable",async ()=>{
    const verifier=createHash("sha256").update(crypto.randomUUID()).digest("hex"),label=Buffer.from("Revocation fixture").toString("base64url"),end=Date.now()+600000;
    const id=createHash("sha256").update("device-login:"+verifier+"."+end+"."+label).digest("hex"),ticket=id+"/"+end+"/"+label;
    const claim=()=>req("/api/claim-device/"+ticket,"POST",{Authorization:"Bearer "+verifier});
    assert.equal((await claim()).status,202);
    const consent=await mf.dispatchFetch(origin+"/approve-device/"+ticket,{method:"POST",headers:{...human,"Content-Type":"application/x-www-form-urlencoded"},body:"code="+id.slice(0,8)});
    assert.equal(consent.status,200);
    const claims=await Promise.all([claim(),claim()]);
    assert.deepEqual(claims.map(r=>r.status).sort(),[201,202]);
    const {token,expires}=await claims.find(r=>r.status===201)!.json() as {token:string;expires:number};
    assert.match(token,/^ad1_[a-f0-9]{64}$/);assert.ok(expires>Date.now() && expires<=Date.now()+90*86400_000);
    const device={Authorization:"Bearer "+token};
    const created=await req("/api/builds?name=DeviceTest","POST",device);assert.equal(created.status,201);
    const own=await created.json() as {room:string;agents:{token:string}[]};
    const ops=(r:string)=>"/api/device/rooms/"+r.split("/").pop();
    const base=ops(own.room);
    assert.equal((await req(own.room,"GET",device)).status,303);
    assert.equal((await req(own.room+"/workbench","GET",device)).status,303);
    assert.equal((await req(own.room+"/content","GET",device)).status,404);
    assert.equal((await req("/api/artifacts?name=x.html","POST",device,"sample")).status,201);
    assert.equal((await req("/private","GET",device)).status,303);
    for(const creds of [a,human,{Authorization:"Bearer launcher-test"}]){
      assert.ok(!(await req(base+"/revision","GET",creds)).ok);
      assert.ok(!(await req(base+"/open","POST",creds)).ok);
    }
    for(const op of ["revision","open","publish"])assert.ok(!(await req(ops(room)+"/"+op,op==="revision"?"GET":"POST",device)).ok);
    const foreign=await req("/api/artifacts?name=OwnerOnly.html","POST",{Authorization:"Bearer launcher-test"},"private");
    const fileId=new URL((await foreign.json() as {url:string}).url).pathname.split("/").pop();
    for(const op of ["share","make-public"])assert.equal((await req("/api/device/files/"+fileId+"/"+op,"POST",device,{hours:24})).status,404);
    const endpoint="/api/device/files/"+fileId;
    for(const method of ["DELETE","PUT"]){
      assert.equal((await req(endpoint,method,device)).status,404);
      assert.equal((await req(endpoint,method,a)).status,401);
    }
    assert.equal((await req("/api/device/files","GET",human)).status,401);
    assert.doesNotMatch(await (await req("/api/device/files","GET",device)).text(),/OwnerOnly|Fixed report/);
    const grant={Authorization:"Bearer "+own.agents[0].token};
    assert.equal((await req(own.room+"/edit","POST",grant,{find:"",replace:"first"})).status,200);
    const stamp=await (await req(base+"/revision","GET",device)).json() as {expected:string};
    assert.equal(stamp.expected,createHash("sha256").update("first").digest("hex"));
    assert.equal((await req(own.room+"/edit","POST",grant,{find:"first",replace:"edited"})).status,200);
    assert.equal((await req(base+"/publish","POST",device,{visibility:"public",...stamp})).status,409);
    const management=await req("/private/devices","GET",human);
    assert.equal(management.status,200);const list=await management.text();
    assert.match(list,/Revocation fixture/);assert.ok(!list.includes(token));
    assert.ok(!(await req("/private/devices","GET",device)).ok);
    const revokePath=list.match(/action="([^"]+\/revoke)"/)?.[1];assert.ok(revokePath);
    assert.equal((await req(revokePath,"POST",{...human,Origin:"https://else.invalid"})).status,403);
    assert.equal((await req(revokePath,"POST",human)).status,303);
    assert.ok(!(await req("/api/builds?name=Revoked","POST",device)).ok);
    assert.ok(!(await req("/api/artifacts?name=blocked.html","POST",device,"sample")).ok);
    for(const op of ["revision","open","publish"])assert.ok(!(await req(base+"/"+op,op==="revision"?"GET":"POST",device)).ok);
    assert.deepEqual(await (await req(own.room+"/versions","GET",human)).json(),[]);
    assert.equal((await req(own.room+"/state","GET",grant)).status,200);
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

  await t.test("only explicit live builds stream; default and --no-live save local files without a host",async ()=>{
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
      const child=spawn(process.execPath,[resolve("cli/dist/build.mjs"),...flags,"Same title"],{cwd:dir,env:{...process.env,HOME:dir,PATH:dir+":"+process.env.PATH,ARTIFACT_UPLOAD_TOKEN:"launcher-test",ARTIFACT_ORIGIN:flags.some(f=>f.startsWith("--live"))?api:"",TEST_GATE:gate,BUILD_LABEL:label},stdio:["ignore","pipe","pipe"]});
      let stdout="",stderr="";child.stdout.on("data",s=>stdout+=s);child.stderr.on("data",s=>stderr+=s);
      const done=new Promise(resolve=>child.on("close",resolve));
      return {done,child,out:()=>stdout,err:()=>stderr};
    }
    const builds=[start("FIRST",["--live"]),start("SECOND",["--live=public"]),start("LOCAL"),start("QUIET",["--no-live"])];
    try {
      async function wait(fn:()=>boolean|Promise<boolean>){
        for(let i=0;i<200;i++){if(await fn())return;await delay(25);}
        assert.fail("Timed out waiting for launch: "+builds.map(b=>b.err()).join(" "));
      }
      await wait(()=>builds.slice(0,2).every(b=>b.out().includes("Published (after first release):")));
      const paths=builds.slice(0,2).map(b=>new URL(b.out().split("\n")[0].slice(7)).pathname);
      assert.equal(new Set(paths).size,2);
      const render=async (path:string)=>(await req(path+"/render","GET",human)).text();
      await wait(async()=> (await render(paths[0])).includes("main{") && (await render(paths[1])).includes("<p>"));
      assert.equal((await req(paths[0]+"/render")).status,404);
      assert.ok((await (await req(paths[1]+"/render")).text()).includes("<p>"));
      assert.ok(builds.every(b=>b.child.exitCode===null));
      for(const path of paths)assert.equal((await req(path.replace("/live/","/published/"))).status,404);
      await writeFile(gate,"go");
      assert.deepEqual(await Promise.all(builds.map(b=>b.done)),[0,0,0,0],builds.map(b=>b.err()).join(" "));
      for(const [i,label] of ["FIRST","SECOND","LOCAL","QUIET"].entries()){
        const out=builds[i].out();
        const html=i<2 ? await render(paths[i]) : await readFile(out.match(/^Local file: (.+)$/m)![1],"utf8");
        if(i>=2)assert.doesNotMatch(out,/Watch:|Published \(after/);
        assert.ok(html.includes("<p>"+label+"</p>") && html.includes("main{"+label+"}"));
        assert.doesNotMatch(html,/<!--html:|\/\*css:/);
        if(i<2)assert.deepEqual(await (await req(paths[i]+"/versions","GET",human)).json(),[]);
      }
    } finally {await writeFile(gate,"stop");for(const b of builds)if(b.child.exitCode===null)b.child.kill();await Promise.all(builds.map(b=>b.done));}
  });
});

test("live collaboration: isolated preview, named pins, honest status", async t => {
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

  // The hosted return bar is outside the sandbox and the presence layer.
  const watchRes = await req(room, "GET", human);
  const watch = await watchRes.text();
  assert.match(watch, /sandbox="allow-scripts"/);
  assert.doesNotMatch(watch, /allow-same-origin|allow-top-navigation/);
  assert.match(watch,/Back to Artifact/); assert.doesNotMatch(watch, /<nav|Workbench|scenery/);
  assert.match(watch, /id="pins"/);
  assert.match(watch, /id="live-status"/);
  assert.match(watch, /pointer-events:none/);
  const csp = watchRes.headers.get("Content-Security-Policy")!;
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /connect-src 'self' wss?:/);
  const scriptSrc = watch.match(/<script src="([^"]+)" defer><\/script>/)?.[1];
  assert.ok(scriptSrc);
  assert.equal((await req(scriptSrc)).status,200);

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
