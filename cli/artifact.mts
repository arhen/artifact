#!/usr/bin/env node
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, realpath, rmdir, rm, unlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir, hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { origin, requestBuild, request, checked, loginDevice, logoutDevice, openDevice, parseFileUuid, parseRoomUuid, publishDevice, shareDevice, makePublicDevice, editionTarget, listFiles, deleteFile, uploadDevice, type Build } from "./device.mjs";

const skill=new URL("../skills/artifact/SKILL.md",import.meta.url);
const npmBin=process.platform==="win32"?"npm.cmd":"npm";
const KNOWN_SKILL_SHA256=[
  "bcfd68b6d665e6bb6d5d3c10c53099a19bb9b0890d12fd201398b068be15b716",
  "df05798fc2a0beafe4405966eb12277b69ed6ba2e6b25a6fe23bdb04cba30fbc",
  "c52373c0c95b768a8237fbc6e9b9caee6d6963942a58158c67bd681e90efc909",
  "c92785c59b52fa4e8d9312ba7be9cb781c391aa939c26b550bd341c094dcde8d",
];
function skillRoots() {
  const home=homedir();
  return new Map([
    ["pi",process.env.PI_CODING_AGENT_DIR || join(home,".pi","agent")],
    ["claude",process.env.CLAUDE_CONFIG_DIR || join(home,".claude")],
    ["codex",join(home,".agents")]
  ]);
}
async function setup(targets: string[]) {
  const roots=skillRoots();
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

async function removeSkills() {
  let bundled: Buffer|null=null;
  try {bundled=await readFile(skill);}
  catch{}
  const bundledHash=bundled===null?null:createHash("sha256").update(bundled).digest("hex");
  for(const root of new Set(skillRoots().values())){
    const sdir=join(root,"skills","artifact"),file=join(sdir,"SKILL.md");
    let dd;
    try {dd=await lstat(sdir);}
    catch(e){
      if(e instanceof Error && "code" in e && e.code==="ENOENT"){console.log("No skill:",file);continue;}
      throw e;
    }
    if(dd.isSymbolicLink()){console.log("Kept symlink:",sdir);continue;}
    if(!dd.isDirectory()){console.log("Kept non-directory:",sdir);continue;}
    let st;
    try {st=await lstat(file);}
    catch(e){
      if(e instanceof Error && "code" in e && e.code==="ENOENT"){console.log("No skill:",file);continue;}
      throw e;
    }
    if(st.isSymbolicLink()){console.log("Kept symlink:",file);continue;}
    if(!st.isFile()){console.log("Kept non-file:",file);continue;}
    const hash=createHash("sha256").update(await readFile(file)).digest("hex");
    if(hash!==bundledHash && !KNOWN_SKILL_SHA256.includes(hash)){console.log("Kept modified:",file);continue;}
    await unlink(file);
    console.log("Removed:",file);
    try {await rmdir(sdir);}
    catch(e){if(!(e instanceof Error && "code" in e && (e.code==="ENOENT" || e.code==="ENOTEMPTY" || e.code==="EEXIST")))throw e;}
  }
}
async function globalTarget() {
  const here=dirname(fileURLToPath(import.meta.url));
  const root=basename(here)==="dist"?join(here,".."):here;
  let name: unknown;
  try {name=(JSON.parse(await readFile(join(root,"package.json"),"utf8")) as {name?:unknown}).name;}
  catch{name=undefined;}
  if(name!=="@arhen/artifact")throw Error("Could not locate this package; nothing removed. Remove the global package with: npm uninstall --global @arhen/artifact.");
  let globalRoot: string;
  try {globalRoot=execFileSync(npmBin,["root","-g"],{encoding:"utf8",shell:process.platform==="win32"}).trim();}
  catch{throw Error("Could not find the global npm root; nothing removed. Remove the global package with: npm uninstall --global @arhen/artifact.");}
  const expected=join(globalRoot,"@arhen","artifact");
  let same=false;
  try {same=await realpath(expected)===await realpath(root);}
  catch{same=false;}
  if(!same)throw Error("This command ("+root+") is not the global install ("+expected+"); nothing removed. Run uninstall from the global install, or remove it with: npm uninstall --global @arhen/artifact.");
}
async function uninstall(args: string[]) {
  let remove=false,keep=false;
  for(const a of args){
    if(a==="--remove-skills")remove=true;
    else if(a==="--keep-skills")keep=true;
    else throw Error("See artifact --help.");
  }
  if(remove&&keep)throw Error("See artifact --help.");
  let drop=remove;
  if(!remove&&!keep){
    if(process.stdin.isTTY && process.stdout.isTTY){
      const {createInterface}=await import("node:readline/promises");
      const rl=createInterface({input:process.stdin,output:process.stdout});
      try{
        const answer=(await rl.question("Also remove installed Artifact skills? [y/N]: ")).trim().toLowerCase();
        drop=answer==="y" || answer==="yes";
      }finally{rl.close();}
    }
  }
  await globalTarget();
  if(drop)await removeSkills();
  else console.log("Kept skills.");
  try {execFileSync(npmBin,["uninstall","--global","@arhen/artifact"],{stdio:"inherit",shell:process.platform==="win32"});}
  catch{throw Error("Global removal failed; retry with: npm uninstall --global @arhen/artifact.");}
  console.log("Removed global package @arhen/artifact.");
  console.log("Kept device credentials, room grants and all artifacts.");
}
async function writeGrants(host: string,b: Build) {
  const root=join(homedir(),".artifact-grants");await mkdir(root,{mode:0o700,recursive:true});
  const dir=await mkdtemp(join(root,"room-"));
  try{
    const agents=[];
    for(const [i,a] of b.agents.entries()){
      const file=join(dir,(i+1)+".json");
      await writeFile(file,JSON.stringify({origin:host,room:b.room,token:a.token,expires:a.expires}),{mode:0o600,flag:"wx"});
      agents.push({name:a.name,file,expires:a.expires});
    }
    return {dir,agents};
  }catch(e){await rm(dir,{recursive:true,force:true});throw e;}
}

function help() {
  console.log("artifact login [device name] | logout | start TITLE [--public] | open WATCH_URL | publish WATCH_URL [--public] | upload FILE [--public] | files | update EDITION_URL FILE | delete EDITION_URL | share PRIVATE_URL [--expires-in HOURS|--no-expiry] | make-public PRIVATE_URL | state GRANT_FILE | edit GRANT_FILE < patch.json | presence GRANT_FILE < activity.json | setup [pi claude codex | none] | uninstall [--remove-skills|--keep-skills] | skill");
}

async function main() {
  const [command,...args]=process.argv.slice(2);
  if(command==="setup")return setup(args);
  if(command==="uninstall")return uninstall(args);
  if(command==="skill"){process.stdout.write(await readFile(skill,"utf8"));return;}
  if (!command || command==="--help"){help();return;}
  const host=origin();
  if(command==="login"){
    const name=args.join(" ").trim() || hostname();
    if(!name || name.length>80 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name))throw Error("Supply a device name (1–80 characters).");
    const cred=await loginDevice(host,name);
    console.log("Logged in as \""+(cred.name ?? name)+"\" on "+host+".");
    return;
  }
  if(command==="logout"){
    if(args.length)throw Error("See artifact --help.");
    console.log((await logoutDevice(host))==="logged-out" ? "Logged out on "+host+"." : "Not logged in on "+host+".");
    return;
  }
  if(command==="share"){
    let hours: number|null=24,expiry=false,noexpiry=false;
    const rest: string[]=[];
    for(let i=0;i<args.length;i++){
      const a=args[i];
      if(a==="--no-expiry"){noexpiry=true;hours=null;}
      else if(a==="--expires-in" || a.startsWith("--expires-in=")){
        expiry=true;
        const v=a.startsWith("--expires-in=")?a.slice("--expires-in=".length):args[++i];
        if(v===undefined || !/^\d+$/.test(v) || +v<1 || +v>87600)throw Error("See artifact --help.");
        hours=+v;
      }else rest.push(a);
    }
    if((expiry && noexpiry) || rest.length!==1)throw Error("See artifact --help.");
    console.log((await shareDevice(host,parseFileUuid(rest[0],host),hours)).url);
    return;
  }
  if(command==="make-public"){
    if(args.length!==1)throw Error("See artifact --help.");
    console.log((await makePublicDevice(host,parseFileUuid(args[0],host))).url);
    return;
  }
  if(command==="open"){
    if(args.length!==1)throw Error("See artifact --help.");
    const b=await openDevice(host,parseRoomUuid(args[0],host));
    const {agents}=await writeGrants(host,b);
    console.log(JSON.stringify({watch:host+b.room,published:host+b.published,agents},null,2));
    return;
  }
  if(command==="files" && !args.length){
    console.log(JSON.stringify(await listFiles(host),null,2));return;
  }
  if(command==="delete" && args.length===1){
    const {id,scope}=await editionTarget(host,args[0]);await deleteFile(host,id,scope);console.log("Deleted edition.");return;
  }
  if(command==="update" && args.length===2){
    const edition=await editionTarget(host,args[0],true);
    console.log((await uploadDevice(host,args[1],"private",undefined,edition)).url);return;
  }
  if(command==="upload"){
    const pub=args.includes("--public"),rest=args.filter(a=>a!=="--public");
    if(rest.length!==1)throw Error("See artifact --help.");
    console.log((await uploadDevice(host,rest[0],pub?"public":"private")).url);
    return;
  }
  if(command==="publish"){
    const pub=args.includes("--public"),rest=args.filter(a=>a!=="--public");
    if(rest.length!==1)throw Error("See artifact --help.");
    const {version,latest,url}=await publishDevice(host,parseRoomUuid(rest[0],host),pub?"public":"private");
    console.log("Published version "+version+": "+host+url+"\nLatest: "+host+latest);
    return;
  }
  if(command==="start"){
    const publicLive=args.includes("--public");
    const title=args.filter(a=>a!=="--public").join(" ").trim();
    if(!title || title.length>80 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(title))throw Error("Supply a short draft title (1–80 characters).");
    const b=await requestBuild(host,title,undefined,publicLive);
    const {agents}=await writeGrants(host,b);
    console.log(JSON.stringify({watch:host+b.room,published:host+b.published,agents},null,2));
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
