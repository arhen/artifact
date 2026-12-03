import { YServer } from "y-partyserver";
import type { Connection, ConnectionContext, WSMessage } from "partyserver";
import type { Presence } from "./presence.ts";
import * as Y from "yjs";
import { hash, reply, redirect, sandbox } from "./worker.ts";

const json = (v: unknown,status=200) => reply(JSON.stringify(v),status,{"Content-Type":"application/json"});
const MAX = 128 * 1024;
const enc = new TextEncoder();
const lifetime = 45000;

async function input(req: Request): Promise<Record<string,unknown>> {
  const r = req.body?.getReader();
  if (!r) throw new Error("body");
  const chunks = [];
  let n = 0;
  for (;;) {
    const {value,done} = await r.read();
    if (done) break;
    if ((n += value.byteLength) > MAX*3) { await r.cancel(); throw new Error("size"); }
    chunks.push(value);
  }
  const data = JSON.parse(await new Blob(chunks).text());
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("object");
  return data;
}

import geometry from "virtual:preview-geometry";

function validPointer(p: unknown): p is NonNullable<Presence["pointer"]> {
  return typeof p==="object" && p!==null && "x" in p && "y" in p && [p.x,p.y].every(n=>typeof n==="number" && Number.isFinite(n) && n>=0 && n<=1);
}

export class LiveRoom extends YServer {
  declare env: Env;
  agents = new Map<string,Presence>();
  get db() { return this.ctx.storage.sql; }
  get source() { return this.document.getText("source"); }
  async onLoad() {
    this.db.exec("CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY, bytes BLOB NOT NULL)");
    this.db.exec("CREATE TABLE IF NOT EXISTS grants(token TEXT PRIMARY KEY, agent TEXT NOT NULL, expires INTEGER NOT NULL)");
    this.db.exec("CREATE TABLE IF NOT EXISTS versions(n INTEGER PRIMARY KEY, path TEXT NOT NULL)");
    for (const {bytes} of this.db.exec<{bytes:ArrayBuffer}>("SELECT bytes FROM changes ORDER BY id")) Y.applyUpdate(this.document,new Uint8Array(bytes));
    this.document.on("update",update=>{
      this.db.exec("INSERT INTO changes(bytes) VALUES (?)",update);
      const {id} = this.db.exec<{id:number}>("SELECT last_insert_rowid() AS id").one();
      if (id % 128 === 0) {
        const snapshot = Y.encodeStateAsUpdate(this.document);
        if (snapshot.length < 1800000) this.ctx.storage.transactionSync(()=>{
          this.db.exec("DELETE FROM changes");
          this.db.exec("INSERT INTO changes(bytes) VALUES (?)",snapshot);
        });
      }
    });
  }
  roster() {
    for (const [id,p] of this.agents) if (p.until <= Date.now()) this.agents.delete(id);
    return JSON.stringify([...this.agents.values()]);
  }
  onConnect(conn: Connection,ctx: ConnectionContext) {
    super.onConnect(conn,ctx);
    const time = Number(ctx.request.headers.get("X-Session-End"))-Date.now();
    const timer = setTimeout(()=>conn.close(1008,"Session expired"),Math.max(1,time));
    conn.addEventListener("close",()=>clearTimeout(timer),{once:true});
    this.sendCustomMessage(conn,this.roster());
  }
  onMessage(conn: Connection,message: WSMessage) {
    if ((typeof message==="string" ? message.length : message.byteLength) > 1024*1024) return conn.close(1009,"Update too large");
    super.onMessage(conn,message);
  }
  async onRequest(req: Request) {
    const op = new URL(req.url).pathname.slice(1);
    if (op === "content" || op === "render") return reply(op==="content" ? this.source.toString() : this.source.toString().replace(/^(\s*<!doctype\s+html[^>]*>)?/i,(_,doctype)=>(doctype ?? "")+"<script>"+geometry+"</script>"),200,{"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":sandbox});
    if (op === "versions") return json(this.db.exec("SELECT n,path FROM versions ORDER BY n DESC LIMIT 100").toArray());
    if (op === "revision") {
      if (req.method!=="GET") return reply("Method not allowed.",405);
      return json({expected:await hash(this.source.toString())});
    }
    if (op === "feed") {
      if (req.method!=="GET") return reply("Method not allowed.",405);
      for (const [id,p] of this.agents) if (p.until <= Date.now()) this.agents.delete(id);
      const presence = [...this.agents.values()].map(a=>({
        id:a.id,name:a.name,status:a.status,until:a.until,
        ...(a.target!==undefined?{target:a.target}:{}),
        ...(a.pointer!==undefined?{pointer:{x:a.pointer.x,y:a.pointer.y}}:{}),
      }));
      return json({expected:await hash(this.source.toString()),presence});
    }
    if (op.startsWith("published")) {
      const n = op.split("/")[1];
      const rows = n ? this.db.exec<{path:string}>("SELECT path FROM versions WHERE n=?",Number(n)) : this.db.exec<{path:string}>("SELECT path FROM versions ORDER BY n DESC");
      for(const row of rows){
        if(row.path.startsWith("/private/")){
          const moved=row.path.replace("/private/","/public/");
          if(await this.env.FILES.head(moved.slice(1)))return redirect(moved);
        }
        if(!await this.env.FILES.head(row.path.slice(1)))continue;
        if(row.path.startsWith("/private/") && req.headers.get("X-Owner")!=="yes")return redirect("/auth/login?next="+encodeURIComponent("/published/"+this.name+(n?"/v/"+n:"")));
        return redirect(row.path);
      }
      return reply("Not published.",404);
    }

    let agent, key;
    if (["state","edit","presence"].includes(op)) {
      const token = req.headers.get("Authorization")?.match(/^Bearer ([a-f0-9-]{36})$/)?.[1];
      if (token) {
        key = await hash(token);
        agent = this.db.exec<{agent:string}>("SELECT agent FROM grants WHERE token=? AND expires>?",key,Date.now()).toArray()[0]?.agent;
      }
      if (!agent) return reply("Valid room token required.",401);
      if (op === "state") return json({source:this.source.toString()});
    }
    let body;
    try { body = await input(req); } catch { return reply("Expected a bounded JSON object.",400); }
    if (op === "token") {
      if (typeof body.name !== "string" || !/^[\p{L}\p{N} ._-]{1,32}$/u.test(body.name) || !body.name.trim()) return reply("Enter an agent name (1–32 letters, numbers or spaces).",400);
      const token = crypto.randomUUID(), expires = Date.now()+3600000;
      this.db.exec("DELETE FROM grants WHERE expires<=?",Date.now());
      this.db.exec("INSERT INTO grants VALUES (?,?,?)",await hash(token),body.name.trim(),expires);
      return json({token,expires},201);
    }
    if (op === "publish") {
      if (body.visibility!=="private" && body.visibility!=="public") return reply("Choose a visibility.",400);
      if (!this.source.length) return reply("Draft is empty.",409);
      return this.ctx.blockConcurrencyWhile(async ()=>{
        const prev = this.db.exec<{path:string}>("SELECT path FROM versions LIMIT 1").toArray()[0];
        if (prev && prev.path.split("/")[1] !== body.visibility) return reply("Visibility is fixed by the first publication.",409);
        const source=this.source.toString();
        if (body.expected !== await hash(source)) return reply("Draft changed. Review before publishing.",409);
        const key = body.visibility+"/"+crypto.randomUUID();
        const devTag = req.headers.get("X-Device");
        const meta: Record<string,string> = /^[0-9a-f]{64}$/.test(devTag ?? "") ? {name:(req.headers.get("X-Draft-Name") || "Draft")+".html",device:devTag as string} : {name:(req.headers.get("X-Draft-Name") || "Draft")+".html"};
        meta.room=this.name;
        await this.env.FILES.put(key,source,{customMetadata:meta});
        this.db.exec("INSERT INTO versions(path) VALUES (?)","/"+key);
        const {n} = this.db.exec("SELECT last_insert_rowid() AS n").one();
        return json({version:n,latest:"/published/"+this.name,url:"/published/"+this.name+"/v/"+n},201);
      });
    }
    if (!agent || !key) return reply("Not found.",404);
    const {target,status,pointer} = body;
    if (pointer !== undefined && (target !== undefined || !validPointer(pointer))) return reply("Use a target element ID or a normalized pointer {x,y} from 0 to 1.",400);
    if (target !== undefined && (typeof target !== "string" || target.length>128) || status !== undefined && (typeof status !== "string" || status.length>100)) return reply("Invalid marker or activity.",400);
    let caret = this.agents.get(key)?.caret;
    if (op === "edit") {
      const {find,replace} = body, current = this.source.toString();
      if (typeof find !== "string" || typeof replace !== "string") return reply("Expected find and replace strings.",400);
      const at = current.indexOf(find);
      if (at<0 || (!find && current) || (find && current.indexOf(find,at+1)!==-1)) return reply("Text changed or is ambiguous. Read state and retry.",409);
      if (enc.encode(current.slice(0,at)+replace+current.slice(at+find.length)).length>MAX) return reply("Live draft limit: 128 KiB for agent edits.",413);
      this.document.transact(()=>{ if (find) this.source.delete(at,find.length); if (replace) this.source.insert(at,replace); });
      caret = Y.createRelativePositionFromTypeIndex(this.source,at+replace.length);
    }
    this.agents.set(key,{id:key.slice(0,12),name:agent,status:status ?? (op==="edit"?"Edited source":"Working"),target:target ?? (pointer ? undefined : this.agents.get(key)?.target),pointer:pointer ? {x:pointer.x,y:pointer.y} : target===undefined ? this.agents.get(key)?.pointer : undefined,caret,until:Date.now()+lifetime});
    this.broadcastCustomMessage(this.roster());
    return json({ok:true});
  }
}
