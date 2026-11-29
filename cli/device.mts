import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export interface AgentGrant { name: string; token: string; expires: number }
interface Build { room: string; published: string; agents: AgentGrant[] }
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

export async function requestBuild(host: string,name: string,signal?: AbortSignal): Promise<Build> {
  let res;
  if (process.env.ARTIFACT_UPLOAD_TOKEN) {
    res=await request(host,"/api/builds?"+new URLSearchParams({name}),{method:"POST",token:process.env.ARTIFACT_UPLOAD_TOKEN,signal});
  } else {
    const verifier=randomBytes(32).toString("hex"),end=Date.now()+600000,label=Buffer.from(name).toString("base64url");
    const id=createHash("sha256").update(verifier+"."+end+"."+label).digest("hex");
    const ticket=id+"/"+end+"/"+label;
    console.error("Approve on your device: "+host+"/approve/"+ticket+"\nTerminal code: "+id.slice(0,8).toUpperCase()+" (expires in 10 minutes)");
    while(Date.now()<end) {
      res=await request(host,"/api/claim/"+ticket,{method:"POST",token:verifier,signal});
      if(res.status!==202 && res.status!==429)break;
      await res.body?.cancel();
      await delay(res.status===429?10000:5000,undefined,{signal});
    }
  }
  if(res?.status!==201)throw Error("Build not created (approval expired, consumed, or denied; HTTP "+(res?.status ?? "none")+").");
  const build:unknown=await res.json();
  if(!isRecord(build) || typeof build.room!=="string" || !/^\/live\/[a-f0-9-]{36}$/.test(build.room) || build.published!==build.room.replace("/live/","/published/") || !Array.isArray(build.agents) || build.agents.length!==2 || !build.agents.every(isGrant))throw Error("Unexpected grant response.");
  return {room:build.room,published:build.published,agents:build.agents};
}
