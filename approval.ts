import { isArchive } from "./archive.ts";
import { DurableObject } from "cloudflare:workers";
import { configuredOwner, owner, reply, redirect, esc, page, hash } from "./worker.ts";

export interface DeviceRow {
  id: string;
  name: string;
  created: number;
  expires: number;
  revoked: number;
  owner: string;
  origin: string;
  [key: string]: string | number | ArrayBuffer | null;
}

const DEVICES_DDL = "CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, owner TEXT NOT NULL, origin TEXT NOT NULL)";

export class Approvals extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  constructor(ctx: DurableObjectState,env: Env) {
    super(ctx,env);
    this.sql=ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)");
    this.sql.exec(DEVICES_DDL);
  }
  approve(id: string,expires: number) {
    this.sql.exec("DELETE FROM grants WHERE expires<=?",Date.now());
    return !!this.sql.exec("INSERT OR IGNORE INTO grants(id,expires) VALUES (?,?) RETURNING id",id,expires).toArray().length;
  }
  take(id: string) {
    return !!this.sql.exec("UPDATE grants SET used=1 WHERE id=? AND used=0 AND expires>? RETURNING id",id,Date.now()).toArray().length;
  }
  deviceEnroll(id: string,name: string,created: number,expires: number,ownerId: string,origin: string) {
    this.sql.exec(DEVICES_DDL);
    this.sql.exec("DELETE FROM grants WHERE expires<=?",Date.now());
    return !!this.sql.exec("INSERT OR IGNORE INTO devices(id,name,created,expires,owner,origin) VALUES (?,?,?,?,?,?) RETURNING id",id,name,created,expires,ownerId,origin).toArray().length;
  }
  deviceCheck(id: string): DeviceRow | null {
    this.sql.exec(DEVICES_DDL);
    const rows = this.sql.exec<DeviceRow>("SELECT id,name,created,expires,revoked,owner,origin FROM devices WHERE id=?",id).toArray();
    const r = rows[0];
    if (!r || r.revoked || !(r.expires > Date.now())) return null;
    return r;
  }
  deviceList(): DeviceRow[] {
    this.sql.exec(DEVICES_DDL);
    return this.sql.exec<DeviceRow>("SELECT id,name,created,expires,revoked,owner,origin FROM devices ORDER BY created DESC LIMIT 100").toArray();
  }
  deviceRevoke(id: string) {
    this.sql.exec(DEVICES_DDL);
    return !!this.sql.exec("UPDATE devices SET revoked=1 WHERE id=? RETURNING id",id).toArray().length;
  }
}

export async function pairing(req: Request,env: Env,url: URL,createBuild: (name: string,env: Env,visibility?: "public"|"private",deviceDigest?: string) => Promise<Response>) {
  const parts=/^\/(approve(?:-public)?|api\/claim(?:-public)?)\/([0-9a-f]{64})\/(\d{13})\/([a-zA-Z0-9_-]{1,430})$/.exec(url.pathname);
  if (!parts) return reply("Invalid request.",400);
  const [,op,id,end,label]=parts,expires=Number(end);
  const isPublic=op==="approve-public" || op==="api/claim-public";
  const audience: "public"|"private" = isPublic ? "public" : "private";
  const prefix=isPublic ? "public-live:" : "";
  if (expires<=Date.now() || expires>Date.now()+610000) return reply("Approval expired or device clock is incorrect. Start again.",410);
  let name;
  try { name=new TextDecoder("utf-8",{fatal:true,ignoreBOM:false}).decode(Uint8Array.from(atob(label.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0))); } catch {return reply("Invalid title.",400);}
  if (!name.trim() || name.length>80 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)) return reply("Invalid title.",400);
  const receipt=await hash(prefix+id+"."+end+"."+label);
  const db=env.APPROVALS.get(env.APPROVALS.idFromName("device-approvals"));
  if (op==="api/claim" || op==="api/claim-public") {
    if(req.method!=="POST")return reply("Method not allowed.",405);
    const limit=await env.CLAIM_LIMIT.limit({key:req.headers.get("CF-Connecting-IP") || "unknown"});
    if(!limit.success)return reply("Slow down.",429,{"Retry-After":"10"});
    const verifier=req.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!verifier || await hash(prefix+verifier+"."+end+"."+label)!==id) return reply("Invalid device proof.",401);
    if (!await db.take(receipt)) return reply("Awaiting approval or already claimed.",202,{"Retry-After":"5"});
    return createBuild(name,env,audience);
  }
  if(!await owner(req,env))return req.method==="GET"?redirect("/auth/login?next="+encodeURIComponent(url.pathname)):reply("Not authorized.",403);
  const shelf = isArchive(env) ? "live" : undefined;
  const draftKind=isPublic ? "public" : "private";
  const watchWarning=isPublic ? "Anyone with the link will be able to watch this live draft. " : "";
  if(req.method==="GET" && shelf)return page(isPublic ? "Approve this public build?" : "Approve this build?",`<div class="measure"><p>Request from your terminal: <strong>${esc(name)}</strong></p><p>${watchWarning}Structure and Design will each receive a one-hour grant to read and edit one new ${draftKind} draft. Neither agent can publish or access other rooms.</p><form method="post"><label>8-character code from your terminal<input name="code" required minlength="8" maxlength="8" pattern="[a-fA-F0-9]{8}" spellcheck="false" autocomplete="off"></label><div class="actions"><button>Approve this${isPublic ? " public" : ""} build</button><a href="/live">Cancel</a></div></form><p class="meta">Approve only if you started this request.${isPublic ? " Nothing is published automatically." : ""}</p></div>`,shelf);
  if(req.method==="GET")return page(isPublic ? "Approve a public build?" : "Approve a build?",`<p>Request: <strong>${esc(name)}</strong></p><p>${watchWarning}This device will receive two one-hour credentials (Structure and Design) to read and edit one new ${draftKind} draft. It cannot publish or access other rooms. Only continue if you started this request.</p><form method="post"><label>Enter the 8-character code shown in your terminal <input name="code" required minlength="8" maxlength="8" autocomplete="off"></label> <button>Approve this${isPublic ? " public" : ""} build</button></form><p>To decline, close this page.${isPublic ? " Nothing is published automatically." : ""}</p>`);
  if(req.method!=="POST" || req.headers.get("Origin")!==url.origin)return reply("Not permitted.",403);
  const n=Number(req.headers.get("Content-Length"));
  if (!n || n>128 || !req.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) return reply("Invalid approval.",400);
  if ((new URLSearchParams(await req.text()).get("code") || "").toLowerCase()!==id.slice(0,8))return reply("Code does not match. Check your terminal.",403);
  if(!await db.approve(receipt,expires))return reply("Already approved. Start a new request if necessary.",409);
  return isPublic ? page("Public build approved","<p>Anyone with the link can now watch this live draft. Return to the requesting device. You can close this page.</p>",shelf) : page("Build approved","<p>Return to the requesting device. You can close this page.</p>",shelf);
}

const deviceTicket = /^\/(approve-device|api\/claim-device)\/([0-9a-f]{64})\/(\d{13})\/([A-Za-z0-9_-]{1,430})$/;

function decodeDeviceName(label: string): string | null {
  let name: string;
  try {
    name = new TextDecoder("utf-8",{fatal:true,ignoreBOM:false}).decode(Uint8Array.from(atob(label.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0)));
  } catch { return null; }
  if (!name.trim() || name.length>80 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)) return null;
  return name;
}

export async function deviceReceipt(env: Env,id: string,end: string,label: string) {
  return hash("device-approval:"+env.OWNER_GITHUB_ID+":"+env.PUBLIC_ORIGIN+":"+id+"."+end+"."+label);
}

export async function devicePairing(req: Request,env: Env,url: URL) {
  const parts = deviceTicket.exec(url.pathname);
  if (!parts) return reply("Invalid request.",400);
  const [,op,id,end,label] = parts, expires = Number(end);
  if (!Number.isSafeInteger(expires) || expires<=Date.now() || expires>Date.now()+610000) return reply("Approval expired or device clock is incorrect. Start again.",410);
  const name = decodeDeviceName(label);
  if (!name) return reply("Invalid device name.",400);
  if (!configuredOwner(env) || !env.PUBLIC_ORIGIN) return reply("Device sign-in is not configured.",503);
  const receipt = await deviceReceipt(env,id,end,label);
  const db = env.APPROVALS.get(env.APPROVALS.idFromName("device-approvals"));
  if (op==="api/claim-device") {
    if (req.method!=="POST") return reply("Method not allowed.",405);
    try {
      const limit = await env.CLAIM_LIMIT.limit({key:req.headers.get("CF-Connecting-IP") || "unknown"});
      if (!limit.success) return reply("Slow down.",429,{"Retry-After":"10"});
    } catch { return reply("Slow down.",429,{"Retry-After":"10"}); }
    const verifier = req.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!verifier || await hash("device-login:"+verifier+"."+end+"."+label)!==id) return reply("Invalid device proof.",401);
    if (!await db.take(receipt)) return reply("Awaiting approval or already claimed.",202,{"Retry-After":"5"});
    const raw = Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
    const token = "ad1_"+raw;
    const now = Date.now(), dexp = now+90*24*3600*1000;
    const digest = await hash(token);
    const ok = await db.deviceEnroll(digest,name,now,dexp,env.OWNER_GITHUB_ID,env.PUBLIC_ORIGIN);
    if (!ok) return reply("Device enrollment failed.",500);
    return reply(JSON.stringify({token,expires:dexp}),201,{"Content-Type":"application/json"});
  }
  if (!await owner(req,env)) return req.method==="GET" ? redirect("/auth/login?next="+encodeURIComponent(url.pathname)) : reply("Not authorized.",403);
  const shelf = isArchive(env) ? "live" : undefined;
  const consent = `<div class="measure"><p>Machine sign-in request: <strong>${esc(name)}</strong></p>`
    +`<p>Approved, this machine can create drafts and publish its own drafts privately or publicly without more approvals. It can also list its own files, upload and delete individual editions, manage preview links and move its own private items to Public. It cannot share or delete others, read your other private files, or change this library.</p>`
    +`<form method="post"><label>8-character code from your terminal<input name="code" required minlength="8" maxlength="8" pattern="[a-fA-F0-9]{8}" spellcheck="false" autocomplete="off"></label><div class="actions"><button>Approve this machine</button><a href="/private/devices">Cancel</a></div></form>`
    +`<p class="meta">Approve only if you started this request. Sign-in lasts 90 days and can be revoked at any time.</p></div>`;
  const plain = `<p>Machine sign-in request: <strong>${esc(name)}</strong></p>`
    +`<p>Approved, this machine can create drafts and publish its own drafts privately or publicly without more approvals. It can also list its own files, upload and delete individual editions, manage preview links and move its own private items to Public. It cannot share or delete others, read your other private files, or change this library.</p>`
    +`<form method="post"><label>Enter the 8-character code shown in your terminal <input name="code" required minlength="8" maxlength="8" autocomplete="off"></label> <button>Approve this machine</button></form><p>To decline, close this page.</p>`;
  if (req.method==="GET") return page("Approve this machine?",shelf ? consent : plain,shelf);
  if (req.method!=="POST" || req.headers.get("Origin")!==url.origin) return reply("Not permitted.",403);
  const n = Number(req.headers.get("Content-Length"));
  if (!n || n>128 || !req.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) return reply("Invalid approval.",400);
  if ((new URLSearchParams(await req.text()).get("code") || "").toLowerCase()!==id.slice(0,8)) return reply("Code does not match. Check your terminal.",403);
  if (!await db.approve(receipt,expires)) return reply("Already approved. Start a new request if necessary.",409);
  return page("Machine approved","<p>This machine is signed in for 90 days. Return to the requesting device. You can close this page. Revoke at any time from Private devices.</p>",shelf);
}
