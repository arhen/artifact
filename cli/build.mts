#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { origin as getOrigin, requestBuild, request, checked, uploadDevice, publishDevice } from "./device.mjs";

async function main() {
  const args=process.argv.slice(2);
  const mode=["--live","--live=private","--live=public","--no-live"].includes(args[0]) ? args.shift() : undefined;
  if(args[0]?.startsWith("--") && args[0]!=="--help")throw Error("Unknown build option. See artifact-build --help.");
  const brief=args.join(" ").trim();
  if (!brief || brief==="--help") {
    console.log('Usage: artifact-build [--no-live | --live | --live=public] "What to create"\nNew artifacts only. For revisions, edit the existing file or use artifact update / artifact open.\nDefault: build locally. --live lets the owner watch; --live=public lets anyone with the URL watch. Neither mode publishes automatically.');
    if (!brief) process.exitCode=1;
    return;
  }
  if (Buffer.byteLength(brief)>16384) throw Error("Brief exceeds 16 KiB.");
  const interactive=process.stdin.isTTY && process.stdout.isTTY;
  async function ask(question:string){
    if(!interactive)return "";
    const rl=createInterface({input:process.stdin,output:process.stderr});
    try{return (await rl.question(question)).trim().toLowerCase();}finally{rl.close();}
  }
  const audience=mode ? (mode==="--no-live"?"local":mode==="--live=public"?"public":"private")
    : (await ask("Build locally, or let people watch the draft? [local/private/public; Enter = local] ") || "local");
  if(!["local","private","public"].includes(audience))throw Error("Choose local, private, or public. No build started.");
  const live=audience!=="local";
  const origin=live ? getOrigin() : "";
  const controller=new AbortController();
  for (const signal of ["SIGINT","SIGTERM"]) process.once(signal,()=>controller.abort());
  async function post(path: string,token: string,data: unknown) {
    return checked(await request(origin,path,{method:"POST",token,data,signal:controller.signal}));
  }
  const name=brief.replace(/\s+/g," ").slice(0,80);
  const build=live ? await requestBuild(origin,name,controller.signal,audience==="public") : undefined;
  const room=build?.room ?? "";
  if(build)console.log("Watch: "+origin+room+"\nPublished (after first release): "+origin+build.published);
  const anchors=["<!--html:"+crypto.randomUUID()+"-->","/*css:"+crypto.randomUUID()+"*/"];
  const initial='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Artifact</title><style>'+anchors[1]+'</style><body id="canvas"><main id="artifact">'+anchors[0]+'</main></body></html>';
  if(build)await post(room+"/edit",build.agents[0].token,{find:"",replace:initial,status:"Preparing the canvas",target:"artifact"});
  const cwd=await mkdtemp(join(tmpdir(),"artifact-build-"));
  const env={...process.env};
  for(const k of ["ARTIFACT_UPLOAD_TOKEN","UPLOAD_TOKEN","ROOM_TOKEN","GITHUB_CLIENT_SECRET","SESSION_SECRET"]) delete env[k];
  const run=async (name:string,i:number)=>{
    const token=build?.agents[i].token ?? "";
    const target=i===0?"artifact":"canvas",marker=anchors[i];
    const task=i===0?"Create the semantic HTML content and any inline JavaScript inside main#artifact. Return only the fragment, no wrapper or style tag. Start with a descriptive h1 and a short paragraph summarizing what the reader will learn; these also provide the link preview. Use standard semantic elements that a separate stylesheet can target.":"Write only CSS for the requested artifact. Another agent is writing semantic HTML in main#artifact inside body#canvas. Style semantic elements and responsive layouts; do not rely on invented classes. No style tags.";
    let buffer="",written="",last=0,finalText: string | undefined;
    const presence=(status: string)=>post(room+"/presence",token,{target,status});
    if(live)await presence("Starting "+name.toLowerCase());
    const args=["-p","--mode","json","--no-session","--no-tools","--no-extensions","--no-mcp","--no-skills","--no-context-files","--no-prompt-templates","--no-approve"];
    if(process.env.ARTIFACT_MODEL)args.push("--model",process.env.ARTIFACT_MODEL);
    const child=spawn("pi",[...args,"--system-prompt",task+" Return source only, no markdown fences or commentary. No external resources.","--","Build request: "+brief],{cwd,env,stdio:["ignore","pipe","inherit"],signal:controller.signal});
    const exit=new Promise(resolve=>{child.once("error",err=>resolve(err.message));child.once("close",code=>resolve(code));});
    const timer=live && setInterval(()=>{presence("Working on "+name.toLowerCase()).catch(()=>{});},15000);
    async function flush(){
      if (!buffer)return;
      await post(room+"/edit",token,{find:marker,replace:buffer+marker,target,status:"Writing "+name.toLowerCase()});
      written+=buffer;buffer="";last=Date.now();
    }
    try {
      child.stdout.setEncoding("utf8");
      let lines="";
      for await (const chunk of child.stdout){
        lines+=chunk;
        let cut;
        while ((cut=lines.indexOf("\n"))>=0) {
          const line=lines.slice(0,cut).trimEnd();lines=lines.slice(cut+1);
          if (!line)continue;
          const event=JSON.parse(line);
          const delta=event.assistantMessageEvent;
          if (live && event.type==="message_update" && delta?.type==="text_delta") {
            buffer+=delta.delta;
            if (Date.now()-last>=500) await flush();
          }
          if (event.type==="message_end" && event.message?.role==="assistant") {
            if (event.message.stopReason!=="stop") throw Error(name+" stopped: "+event.message.stopReason);
            finalText=event.message.content.filter((x: {type:string})=>x.type==="text").map((x: {text:string})=>x.text).join("").trim().replace(/^```(?:html|css|javascript)?\s*\n([\s\S]*?)\n```$/i,"$1");
          }
        }
      }
      const code=await exit;
      if (code!==0 || !finalText)throw Error(name+" did not finish successfully ("+code+").");
      if(live){
        const append=finalText.startsWith(written);
        await post(room+"/edit",token,{find:append?marker:written+marker,replace:append?finalText.slice(written.length):finalText,target,status:"Finished"});
      }
      return finalText;
    } finally {if(timer)clearInterval(timer);if(child.exitCode===null)child.kill();}
  };
  try {
    const runs=["Structure","Design"].map((name,i)=>run(name,i).catch(e=>{controller.abort();throw e;}));
    const results=await Promise.allSettled(runs);
    const failure=results.filter(r=>r.status==="rejected").find(r=>r.reason?.name!=="AbortError") || results.find(r=>r.status==="rejected");
    if(failure)throw failure.reason;
    if(!live){
      const parts=results.map(r=>{if(r.status==="rejected")throw r.reason;return r.value;});
      const source=initial.replace(anchors[0],()=>parts[0]).replace(anchors[1],()=>parts[1]);
      const file=join(await mkdtemp(join(process.cwd(),"artifact-")),"artifact.html");
      await writeFile(file,source,{mode:0o600,flag:"wx"});
      console.log("Local file: "+file);
      const choice=await ask("Upload this file? [private/public/Enter to keep local] ");
      if(choice==="private" || choice==="public")console.log((await uploadDevice(getOrigin(),file,choice,controller.signal)).url);
      else console.log("Not uploaded. Use artifact upload FILE for private, or add --public.");
    }else{
      console.log("Live draft finished. Nothing has been published.");
      const choice=await ask("Publish this draft? [private/public/Enter to keep draft] ");
      if(choice==="private" || choice==="public"){
        try{console.log(origin+(await publishDevice(origin,room.slice("/live/".length),choice,controller.signal)).url);}
        catch(e){console.error("Review the room in the owner workbench: "+origin+room+"/workbench");throw e;}
      }else console.log("To publish later, choose private or public: artifact publish WATCH_URL [--public].");
    }
  } finally {await rm(cwd,{recursive:true,force:true});}
}
main().catch(e=>{console.error("Build failed:",e.message);process.exitCode=1;});
