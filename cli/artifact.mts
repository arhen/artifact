#!/usr/bin/env node
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, open, readFile, writeFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { origin, requestBuild, request, checked } from "./device.mjs";

const skill=new URL("../skills/artifact/SKILL.md",import.meta.url);
async function setup(targets: string[]) {
  const home=homedir();
  const roots=new Map([
    ["pi",process.env.PI_CODING_AGENT_DIR || join(home,".pi","agent")],
    ["claude",process.env.CLAUDE_CONFIG_DIR || join(home,".claude")],
    ["codex",join(home,".agents")]
  ]);
  if(!targets.length){
    if(!process.stdin.isTTY || !process.stdout.isTTY){console.log("No skill installed. Use: artifact setup pi|claude|codex (one or more).");return;}
    const {createInterface}=await import("node:readline/promises");
    const rl=createInterface({input:process.stdin,output:process.stdout});
    try{targets=(await rl.question("Install the optional Artifact skill for: pi, claude, codex (space-separated; Enter to skip): ")).trim().split(/[\s,]+/).filter(Boolean);}
    finally{rl.close();}
  }
  if(!targets.length || (targets.length===1 && targets[0]==="none")){console.log("Skipped skill installation.");return;}
  if(targets.some(t=>!roots.has(t)))throw Error("Choose pi, claude, codex, or none. No skill installed.");
  for(const t of new Set(targets)){
    const dir=join(roots.get(t)!,"skills","artifact"),file=join(dir,"SKILL.md");
    await mkdir(dir,{recursive:true});
    try{await copyFile(skill,file,constants.COPYFILE_EXCL);console.log("Installed:",file);}
    catch(e){if(!(e instanceof Error && "code" in e && e.code==="EEXIST"))throw e;console.log("Kept existing:",file);}
  }
  console.log("Reload your harness to discover the skill.");
}

async function main() {
  const [command,...args]=process.argv.slice(2);
  if(command==="setup")return setup(args);
  if(command==="skill"){process.stdout.write(await readFile(skill,"utf8"));return;}
  if (!command || command==="--help"){console.log("artifact start TITLE | state GRANT_FILE | edit GRANT_FILE < patch.json | presence GRANT_FILE < activity.json | setup [pi claude codex | none] | skill");return;}
  const host=origin();
  if(command==="start"){
    const title=args.join(" ").trim();
    if(!title || title.length>80 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(title))throw Error("Supply a short draft title (1–80 characters).");
    const b=await requestBuild(host,title);
    const root=join(homedir(),".artifact-grants");await mkdir(root,{mode:0o700,recursive:true});
    const dir=await mkdtemp(join(root,"room-"));
    try{
      const agents=[];
      for(const [i,a] of b.agents.entries()){
        const file=join(dir,(i+1)+".json");
        await writeFile(file,JSON.stringify({origin:host,room:b.room,token:a.token,expires:a.expires}),{mode:0o600,flag:"wx"});
        agents.push({name:a.name,file,expires:a.expires});
      }
      console.log(JSON.stringify({watch:host+b.room,published:host+b.published,agents},null,2));
    }catch(e){await rm(dir,{recursive:true,force:true});throw e;}
    return;
  }
  if(!["edit","presence","state"].includes(command) || args.length!==1)throw Error("See artifact --help.");
  const f=await open(args[0],constants.O_RDONLY|(constants.O_NOFOLLOW || 0));
  let grant;
  try{
    const stat=await f.stat();
    if(!stat.isFile() || stat.size>2048 || (process.getuid && (stat.uid!==process.getuid() || stat.mode&0o077)))throw Error("Use a private, owner-only grant file.");
    grant=JSON.parse(await f.readFile("utf8"));
  }finally{await f.close();}
  if(grant.origin!==host || !/^\/live\/[a-f0-9-]{36}$/.test(grant.room) || !/^[a-f0-9-]{36}$/.test(grant.token) || !(grant.expires>Date.now()))throw Error("Invalid or expired room grant, or host mismatch.");
  let data;
  if(command!=="state"){
    let n=0;const chunks=[];
    for await(const c of process.stdin){if((n+=c.length)>393216)throw Error("JSON input too large.");chunks.push(c);}
    data=JSON.parse(Buffer.concat(chunks).toString());
  }
  const result=await checked(await request(host,grant.room+"/"+command,{token:grant.token,method:command==="state"?"GET":"POST",data}));
  console.log(JSON.stringify(result));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
