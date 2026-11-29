import type { Presence } from "./presence.ts";
import type { DecorationSet } from "@codemirror/view";
import * as Y from "yjs";
import { WebsocketProvider } from "y-partyserver/provider";
import { yCollab } from "y-codemirror.next";
import { EditorView, Decoration, WidgetType } from "@codemirror/view";
import { StateEffect, StateField } from "@codemirror/state";

type Elements = {preview: HTMLIFrameElement; credential: HTMLInputElement; invite: HTMLFormElement; release: HTMLFormElement};
function $<K extends string>(id: K) {
  return document.getElementById(id) as K extends keyof Elements ? Elements[K] : HTMLElement;
}
const base=location.pathname.replace(/\/workbench$/,"");
const doc=new Y.Doc(), source=doc.getText("source");
const provider=new WebsocketProvider(location.origin.replace(/^http/,"ws")+base,"sync",doc,{disableBc:true,connect:false});
const editing = location.pathname.endsWith("/workbench");
let refresh=0,dirty=false;
function preview(){
  dirty=true;
  if(refresh || !provider.synced)return;
  refresh=window.setTimeout(()=>{refresh=0;if(dirty && provider.synced){dirty=false;$("preview").src=base+(editing?"/render":"/content")+"?at="+Date.now();}},350);
}
source.observe(preview);
provider.on("sync",(ready:boolean)=>{if(ready) preview();});

function startWorkbench(){
  provider.awareness.setLocalStateField("user",{name:"Owner",color:"#3567a6",colorLight:"#3567a633"});
  const colors=["#80441b","#833787","#256448","#25599b","#9a3453","#525919"];
  const ink = (a: Presence)=>colors[parseInt(a.id.slice(0,4),16)%colors.length];
  const active=()=>agents.filter(a=>a.until>Date.now());
  let agents: Presence[]=[],view: EditorView | undefined;
  class Caret extends WidgetType {
    constructor(readonly a: Presence){super();}
    toDOM(){const el=document.createElement("span");el.className="caret";el.style.setProperty("--ink",ink(this.a));el.textContent=this.a.name;return el;}
  }
  const cursors=StateEffect.define<DecorationSet>();
  const markers=StateField.define<DecorationSet>({
    create:()=>Decoration.none,
    update:(value,tr)=>tr.effects.find(e=>e.is(cursors))?.value ?? value.map(tr.changes),
    provide:f=>EditorView.decorations.from(f)
  });
  function paint(){
    const roster=active(), el=$("agents");
    el.replaceChildren();
    const marks=[];
    for(const a of roster){
      const anchor=a.caret && Y.createAbsolutePositionFromRelativePosition(a.caret,doc);
      const item=document.createElement("span");item.style.setProperty("--ink",ink(a));
      const pos=anchor?.type===source && view ? Math.min(view.state.doc.length,anchor.index) : null;
      item.textContent=a.name+" · "+a.status+(pos!==null?" · line "+view!.state.doc.lineAt(pos).number:"");
      el.append(item);
      if(pos!==null) marks.push(Decoration.widget({widget:new Caret(a),side:1}).range(pos));
    }
    if(!roster.length) el.textContent="No active agents";
    view?.dispatch({effects:cursors.of(Decoration.set(marks,true))});
    const targets=roster.filter(a=>a.target).map(a=>[a.id,a.target]);
    drawPins([]);
    if(targets.length) $("preview").contentWindow?.postMessage({targets},"*");
  }
  window.addEventListener("message",e=>{
    if(e.source!==$("preview").contentWindow || e.origin!=="null" || !Array.isArray(e.data?.points))return;
    drawPins(e.data.points.slice(0,32));
  });
  function drawPins(points: unknown[]){
    const pins=$("pins"),list=[],roster=active();
    for(const a of roster)if(a.pointer) points.push([a.id,a.pointer.x*pins.clientWidth,a.pointer.y*pins.clientHeight]);
    for(const point of points){
      if(!Array.isArray(point))continue;
      const [id,x,y]=point,a=roster.find(a=>a.id===id && (a.target || a.pointer));
      if(!a || !Number.isFinite(x) || !Number.isFinite(y) || x<0 || y<0 || x>pins.clientWidth || y>pins.clientHeight)continue;
      const el=document.createElement("span");el.className="pin";el.style.setProperty("--ink",ink(a));el.style.left=x+"px";el.style.top=y+"px";el.textContent=a.name;list.push(el);
    }
    pins.replaceChildren(...list);
  }
  $("preview").addEventListener("load",paint);
  provider.on("custom-message",(msg: string)=>{agents=JSON.parse(msg);paint();});
  provider.on("status",({status}: {status:string})=>{if(status!=="connected"){$("connection").textContent="Reconnecting…";agents=[];paint();}});
  provider.on("sync",(ready: boolean)=>{
    $("connection").textContent=ready?"Live":"Reconnecting…";
    if(!ready)return;
    if(!view)view=new EditorView({doc:source.toString(),parent:$("editor"),extensions:[EditorView.lineWrapping,EditorView.contentAttributes.of({"aria-label":"HTML source"}),yCollab(source,provider.awareness),markers]});
  });
  source.observe(()=>queueMicrotask(paint));
  setInterval(()=>{if(agents.length){agents=active();paint();}},1000);

  type Replies = {versions: {n:number; path:string}[]; token: {token:string}; publish: {latest:string;version:number}};
  async function call<K extends keyof Replies>(op: K,body?: unknown): Promise<Replies[K]>{
    const res=await fetch(base+"/"+op,body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    if(!res.ok)throw Error(await res.text());
    return res.json();
  }
  function form(id: "invite" | "release",fn: (data: FormData)=>Promise<void>){const form=$(id); form.addEventListener("submit",async e=>{
    e.preventDefault();const button=e.submitter;if(!(button instanceof HTMLButtonElement))return;button.disabled=true;
    try{await fn(new FormData(form));}catch(err){$("notice").textContent=err instanceof Error ? err.message : "Request failed.";}finally{button.disabled=false;}
  });}
  form("invite",async data=>{
    const {token}=await call("token",{name:data.get("name")});$("credential").value=token;$("issued").hidden=false;$("notice").textContent="Token ready. It can read and edit only this draft for one hour.";
  });
  $("copy").onclick=async()=>{try{await navigator.clipboard.writeText($("credential").value);$("notice").textContent="Room token copied.";}catch{$("credential").type="text";$("credential").select();$("notice").textContent="Copy the selected token manually.";}};
  const visibilitySelect=()=>$("release").elements.namedItem("visibility") as HTMLSelectElement;
  async function history(){
    const rows=await call("versions"), ul=$("history");ul.replaceChildren();
    for(const {n,path} of rows){
      const a=document.createElement("a");a.href="/published/"+base.split("/").pop()+"/v/"+n;a.textContent="Version "+n+" · "+path.split("/")[1];const li=document.createElement("li");li.append(a);ul.append(li);
    }
    if(rows.length){const select=visibilitySelect();select.value=rows[0].path.split("/")[1];select.disabled=true;}
  }
  form("release",async ()=>{
    if(!provider.synced)throw Error("Reconnect before publishing.");
    const visibility=visibilitySelect().value;
    if(visibility==="public" && !confirm("Publish the current draft for anyone to view?"))return;
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(source.toString()));
    const expected=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
    const r=await call("publish",{visibility,expected});await history();
    const a=document.createElement("a");a.href=r.latest;a.textContent="Open published artifact";$("notice").replaceChildren("Published version "+r.version+". ",a);
  });
  history().catch(e=>{$("notice").textContent=e.message;});
}
if(editing) startWorkbench();
provider.connect();
