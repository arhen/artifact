import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open as fsOpen, rename, rm, writeFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

export interface AgentGrant { name: string; token: string; expires: number }
export interface Build { room: string; published: string; agents: AgentGrant[] }
function isRecord(v: unknown): v is Record<string,unknown> {return typeof v==="object" && v!==null;}
function isGrant(v: unknown): v is AgentGrant {
  return isRecord(v) && typeof v.name==="string" && typeof v.token==="string" && /^[a-f0-9-]{36}$/.test(v.token) && Number.isSafeInteger(v.expires);
}
export function origin() {
  const s=process.env.ARTIFACT_ORIGIN;
  if(!s)throw Error("Set ARTIFACT_ORIGIN to the HTTPS origin of your artifact host.");
  const u=new URL(s);
  if (u.origin!==s || (u.protocol!=="https:" && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(s))) throw Error("Use an HTTPS origin without a path (HTTP only for loopback development).");
  return s;
}

export async function request(host: string,path: string,{token,method="GET",data,signal}: {token?:string; method?:string; data?:unknown; signal?:AbortSignal}={}) {
  const url=new URL(path,host);
  if(url.origin!==host)throw Error("Refusing to send a credential to a different host.");
  return fetch(url,{method,redirect:"error",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000),
    headers:{...(token?{Authorization:"Bearer "+token}:{}),...(data!==undefined?{"Content-Type":"application/json"}:{})},body:JSON.stringify(data)});
}

export async function checked(r: Response) {
  if(!r.ok)throw Error("Artifact server returned HTTP "+r.status);
  return r.json();
}

const UUID="[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const uuidRe=new RegExp("^"+UUID+"$");
const DEVICE_TOKEN_RE=/^ad1_[a-f0-9]{64}$/;
interface DeviceCredential { origin: string; token: string; expires: number; name?: string }

function deviceDir() {return join(homedir(),".artifact-devices");}
function deviceFile(host: string) {return join(deviceDir(),createHash("sha256").update(host).digest("hex")+".json");}

async function deviceDirStat() {
  try {return await lstat(deviceDir());}
  catch(e){if(e instanceof Error && "code" in e && e.code==="ENOENT")return null;throw e;}
}

function checkDirSafe(st: {isSymbolicLink(): boolean; uid: number; mode: number}) {
  if(st.isSymbolicLink() || (process.getuid && (st.uid!==process.getuid() || st.mode&0o077)))throw Error("Device directory is not private and owner-only. Fix its permissions or remove it and run: artifact login.");
}

async function readBounded(f: FileHandle,limit: number): Promise<Buffer> {
  const chunks: Buffer[]=[];
  let n=0;
  const buf=Buffer.alloc(65536);
  for(;;){
    const {bytesRead}=await f.read(buf,0,buf.length,null);
    if(!bytesRead)break;
    n+=bytesRead;
    if(n>limit)throw Error("limit");
    chunks.push(Buffer.from(buf.subarray(0,bytesRead)));
  }
  return Buffer.concat(chunks);
}

function checkDevice(v: unknown,host: string): DeviceCredential {
  if(!isRecord(v) || v.origin!==host || typeof v.token!=="string" || !DEVICE_TOKEN_RE.test(v.token) || !Number.isSafeInteger(v.expires))throw Error("Device credential is corrupt. Run: artifact logout, then artifact login.");
  return {origin:host,token:v.token,expires:v.expires as number,...(typeof v.name==="string" ? {name:v.name} : {})};
}

async function loadDeviceCredential(host: string): Promise<DeviceCredential|null> {
  const dst=await deviceDirStat();
  if(!dst)return null;
  checkDirSafe(dst);
  const file=deviceFile(host);
  try {if((await lstat(file)).isSymbolicLink())throw Error("Device credential is a symlink. Remove it and run: artifact login.");}
  catch(e){if(e instanceof Error && "code" in e && e.code==="ENOENT")return null;throw e;}
  const f=await fsOpen(file,constants.O_RDONLY|(constants.O_NOFOLLOW || 0));
  try{
    const stat=await f.stat();
    if(!stat.isFile() || (process.getuid && (stat.uid!==process.getuid() || stat.mode&0o077)))throw Error("Device credential is not a private, owner-only file. Remove it and run: artifact login.");
    let v: unknown;
    try {v=JSON.parse((await readBounded(f,2048)).toString("utf8"));}
    catch(e){if(e instanceof Error && e.message==="limit")throw Error("Device credential is corrupt. Remove it and run: artifact login.");throw Error("Device credential is corrupt. Remove it and run: artifact login.");}
    return checkDevice(v,host);
  }finally{await f.close();}
}

async function saveDeviceCredential(host: string,cred: {token: string; expires: number; name?: string}): Promise<void> {
  const dir=deviceDir();
  await mkdir(dir,{mode:0o700,recursive:true});
  if(process.getuid){
    const st=await lstat(dir);
    if(st.isSymbolicLink() || st.uid!==process.getuid())throw Error("Refusing to store a device credential in an unsafe directory.");
    await chmod(dir,0o700);
  }
  const file=deviceFile(host);
  try {if((await lstat(file)).isSymbolicLink())throw Error("Device credential is a symlink. Remove it and run: artifact login.");}
  catch(e){if(!(e instanceof Error && "code" in e && e.code==="ENOENT"))throw e;}
  const tmp=join(dir,".tmp-"+randomBytes(8).toString("hex"));
  await writeFile(tmp,JSON.stringify({origin:host,token:cred.token,expires:cred.expires,...(cred.name!==undefined?{name:cred.name}:{})}),{mode:0o600,flag:"wx"});
  try {await chmod(tmp,0o600);await rename(tmp,file);await chmod(file,0o600);}
  catch(e){await rm(tmp,{force:true});throw e;}
}

async function clearDeviceCredential(host: string): Promise<void> {
  await rm(deviceFile(host),{force:true});
}

function ticketParts(verifier: string,end: number,label: string,purpose: "build"|"device"|"public-live") {
  const id=createHash("sha256").update((purpose==="device"?"device-login:":purpose==="public-live"?"public-live:":"")+verifier+"."+end+"."+label).digest("hex");
  return {id,ticket:id+"/"+end+"/"+label};
}

async function pollClaim(host: string,claimPath: string,ticket: string,verifier: string,end: number,signal?: AbortSignal) {
  let res: Response|undefined;
  while(Date.now()<end) {
    res=await request(host,claimPath+ticket,{method:"POST",token:verifier,signal});
    if(res.status!==202 && res.status!==429)break;
    await res.body?.cancel();
    await delay(res.status===429?10000:5000,undefined,{signal});
  }
  return res;
}

function checkBuild(build: unknown,expectPublic=false): Build {
  if(expectPublic && (!isRecord(build) || build.visibility!=="public"))throw Error("The host did not confirm a public watch URL. No edits were sent.");
  if(!isRecord(build) || typeof build.room!=="string" || !new RegExp("^/live/"+UUID+"$").test(build.room) || build.published!==build.room.replace("/live/","/published/") || !Array.isArray(build.agents) || build.agents.length!==2 || !build.agents.every(isGrant))throw Error("Unexpected grant response.");
  return {room:build.room,published:build.published,agents:build.agents};
}

export async function requestBuild(host: string,name: string,signal?: AbortSignal,publicLive=false): Promise<Build> {
  const path="/api/builds?"+new URLSearchParams(publicLive?{name,visibility:"public"}:{name});
  const device=await loadDeviceCredential(host);
  if(device){
    if(!(device.expires>Date.now()))throw Error("Device credential expired. Run: artifact logout, then artifact login.");
    const res=await request(host,path,{method:"POST",token:device.token,signal});
    if(res.status===401)throw Error("Device credential invalid or revoked. Run: artifact logout, then artifact login. No approval was requested.");
    if(res.status===403)throw Error("Build not permitted for this device. The device credential was kept.");
    if(res.status!==201)throw Error("Build not created (device request denied; HTTP "+res.status+").");
    return checkBuild(await res.json(),publicLive);
  }
  let res;
  if (process.env.ARTIFACT_UPLOAD_TOKEN) {
    res=await request(host,path,{method:"POST",token:process.env.ARTIFACT_UPLOAD_TOKEN,signal});
  } else {
    const verifier=randomBytes(32).toString("hex"),end=Date.now()+600000,label=Buffer.from(name).toString("base64url");
    const {id,ticket}=ticketParts(verifier,end,label,publicLive?"public-live":"build");
    const suffix=publicLive?"-public/":"/";
    console.error("Approve on your device: "+host+"/approve"+suffix+ticket+"\nTerminal code: "+id.slice(0,8).toUpperCase()+" (expires in 10 minutes)");
    res=await pollClaim(host,"/api/claim"+suffix,ticket,verifier,end,signal);
  }
  if(res?.status!==201)throw Error("Build not created (approval expired, consumed, or denied; HTTP "+(res?.status ?? "none")+").");
  return checkBuild(await res.json(),publicLive);
}

export async function loginDevice(host: string,name: string,signal?: AbortSignal): Promise<DeviceCredential> {
  const existing=await loadDeviceCredential(host);
  if(existing && existing.expires>Date.now())return existing;
  const verifier=randomBytes(32).toString("hex"),end=Date.now()+600000,label=Buffer.from(name).toString("base64url");
  const {id,ticket}=ticketParts(verifier,end,label,"device");
  console.error("Approve on your device: "+host+"/approve-device/"+ticket+"\nTerminal code: "+id.slice(0,8).toUpperCase()+" (enrolls this machine for 90 days; expires in 10 minutes)");
  const res=await pollClaim(host,"/api/claim-device/",ticket,verifier,end,signal);
  if(res?.status!==201)throw Error("Device not enrolled (approval expired, consumed, or denied; HTTP "+(res?.status ?? "none")+").");
  const body:unknown=await res.json();
  if(!isRecord(body) || typeof body.token!=="string" || !DEVICE_TOKEN_RE.test(body.token) || !Number.isSafeInteger(body.expires) || !(body.expires as number>Date.now()))throw Error("Unexpected device response.");
  const current=await loadDeviceCredential(host).catch(()=>null);
  if(current && current.expires>Date.now() && current.token!==body.token){
    let revoked=false;
    try{
      const r=await request(host,"/api/device/logout",{method:"POST",token:body.token,signal});
      await r.body?.cancel();
      revoked=r.ok || r.status===401;
    }catch{}
    console.error("Another login for this host finished first; kept the existing credential."+(revoked?" The unused enrollment was revoked.":" Warning: the unused enrollment may still be active; revoke it from the host if it was not approved here."));
    return current;
  }
  const cred={origin:host,token:body.token,expires:body.expires as number,name};
  await saveDeviceCredential(host,{token:body.token,expires:body.expires as number,name});
  return cred;
}

export async function logoutDevice(host: string,signal?: AbortSignal): Promise<"logged-out"|"not-logged-in"> {
  const cred=await loadDeviceCredential(host);
  if(!cred)return "not-logged-in";
  let res: Response;
  try {res=await request(host,"/api/device/logout",{method:"POST",token:cred.token,signal});}
  catch {throw Error("Could not reach the host; device credential kept. Retry: artifact logout.");}
  if(res.ok || res.status===401){await res.body?.cancel();await clearDeviceCredential(host);return "logged-out";}
  await res.body?.cancel();
  throw Error("Artifact server returned HTTP "+res.status);
}

export function parseFileUuid(input: string,host: string,allowPublic=false): string {
  const s=(input ?? "").trim();
  if(uuidRe.test(s))return s;
  let url: URL;
  if(s.startsWith("/private/") || (allowPublic && s.startsWith("/public/"))){
    try {url=new URL(s,host);} catch {throw Error("Supply a file URL such as "+host+"/private/<id>.");}
  }else{
    try {url=new URL(s);} catch {throw Error("Supply a file URL such as "+host+"/private/<id>.");}
    if(url.username || url.password)throw Error("Refusing a file URL with credentials.");
    if(url.origin!==host)throw Error("File URL must start with the configured origin.");
  }
  if(url.search || url.hash)throw Error("File URL must not include a query or fragment.");
  const m=new RegExp((allowPublic?"^/(?:private|public)/":"^/private/")+"("+UUID+")$").exec(url.pathname);
  if(!m)throw Error("Supply a file URL such as "+host+"/private/<id>.");
  return m[1];
}

export function parseRoomUuid(input: string,host: string): string {
  const s=(input ?? "").trim();
  if(uuidRe.test(s))return s;
  let url: URL;
  if(s.startsWith("/live/")){
    try {url=new URL(s,host);} catch {throw Error("Supply a watch URL such as "+host+"/live/<id>.");}
  }else{
    try {url=new URL(s);} catch {throw Error("Supply a watch URL such as "+host+"/live/<id>.");}
    if(url.username || url.password)throw Error("Refusing a watch URL with credentials.");
    if(url.origin!==host)throw Error("Watch URL must start with the configured origin.");
  }
  const m=new RegExp("^/live/("+UUID+")$").exec(url.pathname);
  if(!m)throw Error("Supply a watch URL such as "+host+"/live/<id>.");
  return m[1];
}

async function requireDevice(host: string): Promise<DeviceCredential> {
  const cred=await loadDeviceCredential(host);
  if(!cred || !(cred.expires>Date.now()))throw Error("Not logged in. Run: artifact login.");
  return cred;
}

function invalidDevice(): Error {
  return Error("Device credential invalid or revoked. Run: artifact logout, then artifact login.");
}

function keptScope(op: string): Error {
  return Error(op+" not permitted for this device. The device credential was kept.");
}

export async function publishDevice(host: string,uuid: string,visibility: "private"|"public",signal?: AbortSignal): Promise<{version: number; latest: string; url: string}> {
  const cred=await requireDevice(host);
  let rev: Response;
  try {rev=await request(host,"/api/device/rooms/"+uuid+"/revision",{token:cred.token,signal});}
  catch {throw Error("Could not reach the host; nothing was published.");}
  if(rev.status===401)throw invalidDevice();
  if(rev.status===403)throw keptScope("Read");
  if(!rev.ok)throw Error("Artifact server returned HTTP "+rev.status);
  const rb: unknown = await rev.json();
  if(!isRecord(rb) || typeof rb.expected!=="string" || !/^[a-f0-9]{64}$/.test(rb.expected))throw Error("Unexpected revision response.");
  let res: Response;
  try {res=await request(host,"/api/device/rooms/"+uuid+"/publish",{method:"POST",token:cred.token,data:{visibility,expected:rb.expected},signal});}
  catch {throw Error("Publish outcome unknown: the request may have completed. Check versions before publishing again.");}
  if(res.status===409)throw Error("Draft changed. Review before publishing.");
  if(res.status===401)throw invalidDevice();
  if(res.status===403)throw keptScope("Publish");
  if(res.status!==201)throw Error("Artifact server returned HTTP "+res.status);
  const body:unknown=await res.json();
  if(!isRecord(body) || !Number.isSafeInteger(body.version) || (body.version as number)<1 || body.latest!=="/published/"+uuid || body.url!=="/published/"+uuid+"/v/"+body.version)throw Error("Unexpected publish response.");
  return {version:body.version as number,latest:body.latest as string,url:body.url as string};
}

export async function listFiles(host:string) {
  const cred=await requireDevice(host);
  return checked(await request(host,"/api/device/files",{token:cred.token}));
}
export async function editionTarget(host:string,raw:string,allowLatest=false) {
  if(uuidRe.test(raw))return {id:raw,scope:undefined};
  const url=new URL(raw,host);
  if(url.origin===host && !url.username && !url.password && !url.hash && /^\/(public|private)\/series\/[a-f0-9]{64}$/.test(url.pathname)){
    const version=url.searchParams.get("version");
    if(url.search && (url.search!=="?version="+version || (version!=="latest" && !uuidRe.test(version ?? ""))))throw Error("Invalid edition URL.");
    const pinned=version && version!=="latest";
    if(!pinned && !allowLatest)throw Error("Choose an exact edition from artifact files; deletion never targets Latest.");
    const rows=await listFiles(host);
    if(!Array.isArray(rows))throw Error("Unexpected file list.");
    const row=rows.find(r=>isRecord(r) && r.latest===host+url.pathname && (!pinned || r.url===host+"/"+url.pathname.split("/")[1]+"/"+version));
    if(!row || typeof row.url!=="string")throw Error("No matching edition owned by this device.");
    raw=row.url;
  }
  return {id:parseFileUuid(raw,host,true),scope:new URL(raw,host).pathname.split("/")[1]};
}
export async function deleteFile(host:string,id:string,scope?:string) {
  const cred=await requireDevice(host);
  const res=await request(host,"/api/device/files/"+id+(scope?"?visibility="+scope:""),{method:"DELETE",token:cred.token});
  if(res.status!==204)throw Error("Delete failed (HTTP "+res.status+").");
}
const MAX_UPLOAD=8*1024*1024;

export async function uploadDevice(host: string,file: string,visibility: "private"|"public",signal?: AbortSignal,update?:{id:string;scope?:string}): Promise<{url: string; visibility: string}> {
  const cred=await requireDevice(host);
  const name=basename(file);
  if(!name || name==="." || name===".." || Buffer.byteLength(name)>180 || /[\x00-\x1f\x7f/\\]/.test(name))throw Error("Use a filename (max 180 bytes). Directories cannot be uploaded.");
  let st;
  try {st=await lstat(file);} catch {throw Error("Cannot read "+name+".");}
  if(st.isSymbolicLink() || !st.isFile())throw Error("Upload a regular file, not a link or directory.");
  const f=await fsOpen(file,constants.O_RDONLY|(constants.O_NOFOLLOW || 0));
  let bytes: Buffer;
  try{
    if(!(await f.stat()).isFile())throw Error("Upload a regular file, not a link or directory.");
    try {bytes=await readBounded(f,MAX_UPLOAD);}
    catch(e){throw Error(e instanceof Error && e.message==="limit"?"Limit: 8 MiB.":"Cannot read "+name+".");}
  }finally{await f.close();}
  let res: Response;
  try{
    res=await fetch(new URL(update?"/api/device/files/"+update.id+(update.scope?"?visibility="+update.scope:""):"/api/artifacts?"+new URLSearchParams({name,visibility}),host),{method:update?"PUT":"POST",redirect:"error",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000),headers:{Authorization:"Bearer "+cred.token,"Content-Type":"application/octet-stream","Content-Length":String(bytes.byteLength)},body:new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength) as unknown as NonNullable<NonNullable<Parameters<typeof fetch>[1]>["body"]>});
  }catch{throw Error("Upload outcome unknown: the file may have been stored. Check the library before uploading again.");}
  if(res.status===401)throw invalidDevice();
  if(res.status===403)throw keptScope("Upload");
  if(res.status!==201)throw Error("Upload failed (HTTP "+res.status+").");
  const body:unknown=await res.json();
  if(!isRecord(body) || typeof body.url!=="string")throw Error("Unexpected upload response.");
  let url: URL;
  try {url=new URL(body.url);} catch {throw Error("Unexpected upload response.");}
  if(url.origin!==host || url.username || url.password)throw Error("Unexpected upload response.");
  if(!new RegExp("^/"+(update ? update.scope ?? "(?:public|private)" : visibility)+"/"+UUID+"$").test(url.pathname) || url.search || url.hash)throw Error("Unexpected upload response.");
  if(body.latest!==undefined)console.error("Latest: "+checkLinkUrl(host,body.latest,new RegExp("^/"+url.pathname.split("/")[1]+"/series/[a-f0-9]{64}$")));
  return {url:url.origin+url.pathname,visibility:url.pathname.split("/")[1]};
}

function checkLinkUrl(host: string,raw: unknown,path: RegExp): string {
  if(typeof raw!=="string")throw Error("Unexpected share response.");
  let url: URL;
  try {url=new URL(raw);} catch {throw Error("Unexpected share response.");}
  if(url.origin!==host || url.username || url.password || url.search || url.hash)throw Error("Unexpected share response.");
  if(!path.test(url.pathname))throw Error("Unexpected share response.");
  return url.origin+url.pathname;
}

export async function shareDevice(host: string,uuid: string,hours: number|null,signal?: AbortSignal): Promise<{url: string; expires: number|null}> {
  const cred=await requireDevice(host);
  let res: Response;
  try {res=await request(host,"/api/device/files/"+uuid+"/share",{method:"POST",token:cred.token,data:{hours},signal});}
  catch {throw Error("Share outcome unknown: the link may have been created. Check the library before sharing again.");}
  if(res.status===401)throw invalidDevice();
  if(res.status===403)throw keptScope("Share");
  if(res.status!==201)throw Error("Artifact server returned HTTP "+res.status);
  const body:unknown=await res.json();
  if(!isRecord(body) || (body.expires!==null && !Number.isSafeInteger(body.expires)))throw Error("Unexpected share response.");
  return {url:checkLinkUrl(host,body.url,/^\/s\/[0-9a-f]{64}$/),expires:body.expires as number|null};
}

export async function makePublicDevice(host: string,uuid: string,signal?: AbortSignal): Promise<{url: string}> {
  const cred=await requireDevice(host);
  let res: Response;
  try {res=await request(host,"/api/device/files/"+uuid+"/make-public",{method:"POST",token:cred.token,signal});}
  catch {throw Error("Make-public outcome unknown: the item may have been moved. Check "+host+"/public/"+uuid+" before retrying.");}
  if(res.status===401)throw invalidDevice();
  if(res.status===403)throw keptScope("Make public");
  if(res.status!==200)throw Error("Artifact server returned HTTP "+res.status);
  const body:unknown=await res.json();
  if(!isRecord(body))throw Error("Unexpected share response.");
  return {url:checkLinkUrl(host,body.url,new RegExp("^/public/"+uuid+"$"))};
}

export async function openDevice(host: string,uuid: string,signal?: AbortSignal): Promise<Build> {
  const cred=await requireDevice(host);
  let res: Response;
  try {res=await request(host,"/api/device/rooms/"+uuid+"/open",{method:"POST",token:cred.token,signal});}
  catch {throw Error("Open outcome unknown: the draft may have been reopened. Retrying is safe: artifact open "+host+"/live/"+uuid+".");}
  if(res.status===401)throw invalidDevice();
  if(res.status===403)throw keptScope("Open");
  if(res.status!==201)throw Error("Could not reopen the draft (HTTP "+res.status+").");
  const build=checkBuild(await res.json());
  if(build.room!=="/live/"+uuid)throw Error("Unexpected grant response.");
  return build;
}
