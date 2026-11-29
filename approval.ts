import { isArchive } from "./archive.ts";
import { DurableObject } from "cloudflare:workers";
import { owner, reply, redirect, esc, page, hash } from "./worker.ts";

export class Approvals extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  constructor(ctx: DurableObjectState,env: Env) {
    super(ctx,env);
    this.sql=ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)");
  }
  approve(id: string,expires: number) {
    this.sql.exec("DELETE FROM grants WHERE expires<=?",Date.now());
    return !!this.sql.exec("INSERT OR IGNORE INTO grants(id,expires) VALUES (?,?) RETURNING id",id,expires).toArray().length;
  }
  take(id: string) {
    return !!this.sql.exec("UPDATE grants SET used=1 WHERE id=? AND used=0 AND expires>? RETURNING id",id,Date.now()).toArray().length;
  }
}

export async function pairing(req: Request,env: Env,url: URL,createBuild: (name: string,env: Env) => Promise<Response>) {
  const parts=/^\/(approve|api\/claim)\/([0-9a-f]{64})\/(\d{13})\/([a-zA-Z0-9_-]{1,430})$/.exec(url.pathname);
  if (!parts) return reply("Invalid request.",400);
  const [,op,id,end,label]=parts,expires=Number(end);
  if (expires<=Date.now() || expires>Date.now()+610000) return reply("Approval expired or device clock is incorrect. Start again.",410);
  let name;
  try { name=new TextDecoder("utf-8",{fatal:true,ignoreBOM:false}).decode(Uint8Array.from(atob(label.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0))); } catch {return reply("Invalid title.",400);}
  if (!name.trim() || name.length>80 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)) return reply("Invalid title.",400);
  const receipt=await hash(id+"."+end+"."+label);
  const db=env.APPROVALS.get(env.APPROVALS.idFromName("device-approvals"));
  if (op==="api/claim") {
    if(req.method!=="POST")return reply("Method not allowed.",405);
    const limit=await env.CLAIM_LIMIT.limit({key:req.headers.get("CF-Connecting-IP") || "unknown"});
    if(!limit.success)return reply("Slow down.",429,{"Retry-After":"10"});
    const verifier=req.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!verifier || await hash(verifier+"."+end+"."+label)!==id) return reply("Invalid device proof.",401);
    if (!await db.take(receipt)) return reply("Awaiting approval or already claimed.",202,{"Retry-After":"5"});
    return createBuild(name,env);
  }
  if(!await owner(req,env))return req.method==="GET"?redirect("/auth/login?next="+encodeURIComponent(url.pathname)):reply("Not authorized.",403);
  const shelf = isArchive(env) ? "live" : undefined;
  if(req.method==="GET" && shelf)return page("Approve this build?",`<div class="measure"><p>Request from your terminal: <strong>${esc(name)}</strong></p><p>Structure and Design will each receive a one-hour grant to read and edit one new private draft. Neither agent can publish or access other rooms.</p><form method="post"><label>8-character code from your terminal<input name="code" required minlength="8" maxlength="8" pattern="[a-fA-F0-9]{8}" spellcheck="false" autocomplete="off"></label><div class="actions"><button>Approve this build</button><a href="/live">Cancel</a></div></form><p class="meta">Approve only if you started this request.</p></div>`,shelf);
  if(req.method==="GET")return page("Approve a build?",`<p>Request: <strong>${esc(name)}</strong></p><p>This device will receive two one-hour credentials (Structure and Design) to read and edit one new private draft. It cannot publish or access other rooms. Only continue if you started this request.</p><form method="post"><label>Enter the 8-character code shown in your terminal <input name="code" required minlength="8" maxlength="8" autocomplete="off"></label> <button>Approve this build</button></form><p>To decline, close this page.</p>`);
  if(req.method!=="POST" || req.headers.get("Origin")!==url.origin)return reply("Not permitted.",403);
  const n=Number(req.headers.get("Content-Length"));
  if (!n || n>128 || !req.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) return reply("Invalid approval.",400);
  if ((new URLSearchParams(await req.text()).get("code") || "").toLowerCase()!==id.slice(0,8))return reply("Code does not match. Check your terminal.",403);
  if(!await db.approve(receipt,expires))return reply("Already approved. Start a new request if necessary.",409);
  return page("Build approved","<p>Return to the requesting device. You can close this page.</p>",shelf);
}
