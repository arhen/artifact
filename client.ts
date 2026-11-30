import type { Presence } from "./presence.ts";
import type { DecorationSet } from "@codemirror/view";
import * as Y from "yjs";
import { WebsocketProvider } from "y-partyserver/provider";
import { yCollab } from "y-codemirror.next";
import { EditorView, Decoration, WidgetType } from "@codemirror/view";
import { StateEffect, StateField } from "@codemirror/state";

function $(id: string): HTMLElement | null {
  return document.getElementById(id);
}
function need<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

const base = location.pathname.replace(/\/workbench$/, "");
const editing = location.pathname.endsWith("/workbench");
const publicWatch = !editing && !!document.querySelector('#live-presence[data-public-watch]');
const doc = new Y.Doc();
const source = doc.getText("source");
const provider = new WebsocketProvider(location.origin.replace(/^http/, "ws") + base, "sync", doc, {
  disableBc: true,
  connect: false,
});

const assigned=new Map<string,string>();
const palette = ["#80441b", "#833787", "#256448", "#25599b", "#9a3453", "#525919"];
function ink(a: Presence): string {
  const n = parseInt(a.id.slice(0, 4), 16);
  const existing=assigned.get(a.id);if(existing)return existing;
  const start=Number.isFinite(n)?n%palette.length:0,used=new Set(assigned.values());
  const color=palette.map((_,i)=>palette[(start+i)%palette.length]).find(c=>!used.has(c)) ?? palette[start];
  assigned.set(a.id,color);return color;
}
function active(list: Presence[]): Presence[] {
  const now = Date.now();
  return list.filter(a => a.until > now);
}

const frame=need<HTMLIFrameElement>("preview")!;
let rendering=false,dirty=false,watchdog=0,revision=0;
function render(){
  if(!dirty || rendering || !provider.synced)return;
  dirty=false;
  rendering=true;
  // A live iframe needs its own response CSP: srcdoc would inherit the editor's script restrictions.
  frame.src=base+"/render?revision="+(++revision);
  watchdog=window.setTimeout(settle,3000);
}
function settle(){
  clearTimeout(watchdog);
  rendering=false;
  render();
}
function scheduleRender(){dirty=true;render();}
function previewFrame(){return frame;}

// Presence overlay. Same selectors both modes so smoke/tests agree:
// pins live in #pins as .pin (pointer-events-none), status without location
// stays honest text (no faked mouse).
type Geo = Map<string, { x: number; y: number } | null>;
let agents: Presence[] = [];
let lastGeo: Geo = new Map();
let paintQueued = false;
function schedulePaint(): void {
  if (paintQueued) return;
  paintQueued = true;
  if (document.hidden || typeof requestAnimationFrame !== "function") {
    queueMicrotask(() => {
      paintQueued = false;
      paint();
    });
  } else {
    requestAnimationFrame(() => {
      paintQueued = false;
      paint();
    });
  }
}

function pinsBox(): HTMLElement | null {
  return $("pins") || $("live-pins");
}
function statusBox(): HTMLElement | null {
  // Workbench uses #agents; watch uses #live-status (fallback to #agents).
  return editing ? $("agents") : $("live-status") || $("agents");
}
function connBox(): HTMLElement | null {
  return editing ? $("connection") : $("live-conn") || $("connection");
}

function toPx(
  x: number | null,
  y: number | null,
  box: HTMLElement,
): { left: number; top: number } | null {
  if (x === null || y === null) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const w = box.clientWidth || 1;
  const h = box.clientHeight || 1;
  // Normalized 0..1 (current protocol).
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) return { left: x * w, top: y * h };
  // Legacy pixel fallback (old server geometry): accept if inside box.
  if (x >= 0 && y >= 0 && x <= w && y <= h) return { left: x, top: y };
  return null;
}

const pins=new Map<string,HTMLElement>();
function updatePins(roster: Presence[]): void {
  const box=pinsBox();if(!box)return;
  const shown=new Set<string>(),placed:{x:number;y:number}[]=[];
  for(const a of roster){
    const at=a.pointer ?? (a.target ? lastGeo.get(a.id) : undefined);
    if(!at)continue;
    const p=toPx(at.x,at.y,box);if(!p)continue;
    let pin=pins.get(a.id);
    if(!pin){pin=document.createElement("span");pin.className="pin";pin.textContent=a.name;pin.style.setProperty("--ink",ink(a));box.append(pin);pins.set(a.id,pin);}
    let y=p.top;
    for(const prev of placed)if(Math.abs(prev.x-p.left)<45 && Math.abs(prev.y-y)<20)y=prev.y+22;
    const x=Math.max(0,Math.min(p.left,box.clientWidth-pin.offsetWidth)),top=Math.max(0,Math.min(y+9,box.clientHeight-pin.offsetHeight));
    pin.style.transform="translate3d("+x+"px,"+top+"px,0)";
    placed.push({x:p.left,y});shown.add(a.id);
  }
  for(const [id,pin] of pins)if(!shown.has(id)){pin.remove();pins.delete(id);}
}

function updateStatus(roster: Presence[]): void {
  const box = statusBox();
  if (!box) return;
  box.replaceChildren();
  if (!roster.length) {
    box.textContent = editing ? "No active agents" : "";
    return;
  }
  for (const a of roster) {
    const hasPin = !!(a.pointer || (a.target && lastGeo.get(a.id)));
    const item = document.createElement(editing ? "span" : "div");
    if (!editing) item.className = "live-agent";
    item.style.setProperty("--ink", ink(a));
    let label = a.name + " · " + a.status;
    if (editing && caretPos(a) !== null && view) {
      try {
        label += " · line " + view.state.doc.lineAt(caretPos(a)!).number;
      } catch {
        // stale caret after large edit; honest status without line
      }
    } else if (!editing && !hasPin && a.caret) {
      const pos=caretPos(a);if(pos!==null)label+=" · line "+source.toString().slice(0,pos).split("\n").length;
    } else if (!hasPin && a.target) {
      label += " · @#" + a.target;
    }
    item.textContent = label;
    box.append(item);
  }
}

function caretPos(a: Presence): number | null {
  if (!a.caret) return null;
  try {
    const anchor = Y.createAbsolutePositionFromRelativePosition(a.caret, doc);
    if (!anchor || anchor.type !== source) return null;
    return Math.min(source.length, anchor.index);
  } catch {
    return null;
  }
}

// Editor carets (workbench only). Change-detected to avoid flicker.
let view: EditorView | undefined;
class Caret extends WidgetType {
  constructor(readonly a: Presence) {
    super();
  }
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "caret";
    el.style.setProperty("--ink", ink(this.a));
    el.textContent = this.a.name;
    return el;
  }
}
const cursors = StateEffect.define<DecorationSet>();
const markers = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, tr) => tr.effects.find(e => e.is(cursors))?.value ?? value.map(tr.changes),
  provide: f => EditorView.decorations.from(f),
});
let lastCaretKey = "";
function updateCarets(roster: Presence[]): void {
  if (!view) return;
  const marks: { pos: number; a: Presence }[] = [];
  for (const a of roster) {
    const pos = caretPos(a);
    if (pos !== null) marks.push({ pos, a });
  }
  marks.sort((x, y) => x.pos - y.pos);
  const key = marks.map(m => m.a.id + ":" + m.pos).join(",");
  if (key === lastCaretKey) return;
  lastCaretKey = key;
  view.dispatch({
    effects: cursors.of(
      Decoration.set(
        marks.map(m => Decoration.widget({ widget: new Caret(m.a), side: 1 }).range(m.pos)),
        true,
      ),
    ),
  });
}

function requestTargets(roster: Presence[]): void {
  // Non-sensitive only: agent ids + requested element ids. Never source,
  // tokens, or credentials (frame can navigate itself; "*" is required for
  // opaque-origin frames, so payload must stay public).
  const targets = roster
    .filter(a => a.target)
    .map(a => [a.id, a.target] as [string, string])
    .slice(0, 32);
  if (!targets.length) return;
  const f = previewFrame();
  if (!f) return;
  try {
    f.contentWindow?.postMessage({ v: 1, targets }, "*");
  } catch {
    // cross-origin frame mid-navigation; honest miss until next load
  }
}

function paint(): void {
  const roster = active(agents);
  updatePins(roster);
  updateStatus(roster);
  if (editing) updateCarets(roster);
  requestTargets(roster);
}

function setConn(state: "live" | "waiting"): void {
  const el = connBox();
  if (!el) return;
  if (editing) {
    el.textContent = state === "live" ? "Live" : "Reconnecting…";
  } else {
    el.textContent = state === "live" ? "" : "Reconnecting…";
    el.style.display = state === "live" ? "none" : "block";
  }
}

window.addEventListener("message", e => {
  const f = previewFrame();
  if (!f || e.source !== f.contentWindow) return;
  // Opaque-origin sandbox reports back with origin "null".
  if (e.origin !== "null") return;
  const data = e.data;
  if (!data || typeof data !== "object" || !Array.isArray(data.points)) return;
  const next: Geo = new Map();
  for (const p of data.points.slice(0, 32)) {
    if (!Array.isArray(p)) continue;
    const [id, x, y] = p;
    if (typeof id !== "string" || !id) continue;
    if ((x === null || (typeof x === "number" && Number.isFinite(x))) && (y === null || (typeof y === "number" && Number.isFinite(y)))) {
      if (x === null || y === null) next.set(id, null);
      else next.set(id, { x, y });
    }
  }
  lastGeo = next;
  // Geometry answered: refresh pins only, never reload the frame.
  const roster = active(agents);
  updatePins(roster);
  updateStatus(roster);
});

new ResizeObserver(schedulePaint).observe(frame);
frame.addEventListener("load", () => {
  lastGeo.clear();
  settle();
  // New document (parent render or draft self-nav): re-request targets so
  // target pins resolve against the fresh document. Never auto-reload here;
  // content renders only on Yjs updates, so presence never steals input.
  schedulePaint();
});

// Read-only live feed for public watch only. Never opens the Yjs writable
// socket or edit history: polls GET base/feed {expected, presence} sequentially
// and reuses the same pin rendering, status text, geometry and CSP as Yjs.
let lastExpected = "";
let feedTimer: number | undefined;
let feedStopped = false;
let feedBusy = false;
async function pollFeedOnce(): Promise<void> {
  try {
    const res = await fetch(base + "/feed", { cache: "no-store" });
    if (!res.ok) { setConn("waiting"); return; }
    const data = (await res.json()) as { expected?: unknown; presence?: unknown };
    if (typeof data.expected !== "string" || !Array.isArray(data.presence)) return;
    agents = data.presence as Presence[];
    const ids = new Set(agents.map(a => a.id));
    for (const id of assigned.keys()) if (!ids.has(id)) assigned.delete(id);
    setConn("live");
    schedulePaint();
    if (data.expected !== lastExpected) {
      lastExpected = data.expected;
      rendering = false;
      dirty = false;
      clearTimeout(watchdog);
      frame.src = base + "/render?revision=" + (++revision);
      watchdog = window.setTimeout(settle, 3000);
      rendering = true;
    }
  } catch {
    setConn("waiting");
  }
}
async function feedLoop(): Promise<void> {
  if (!publicWatch || editing || feedStopped) return;
  if (!document.hidden && !feedBusy) {
    feedBusy = true;
    try { await pollFeedOnce(); } finally { feedBusy = false; }
  }
  if (!publicWatch || editing || feedStopped) return;
  feedTimer = window.setTimeout(feedLoop, 2000);
}
provider.on("sync", (ready: boolean) => {
  setConn(ready ? "live" : "waiting");
  if (!ready) return;
  scheduleRender();
  if (editing && !view) initEditor();
  schedulePaint();
});
provider.on("status", ({ status }: { status: string }) => {
  if (status !== "connected") {
    setConn("waiting");
    agents = [];
    lastGeo = new Map();
    lastCaretKey = "";
    schedulePaint();
  }
});
provider.on("custom-message", (msg: string) => {
  try {
    const next = JSON.parse(msg) as Presence[];
    if (!Array.isArray(next)) return;
    agents = next;
    const ids=new Set(next.map(a=>a.id));for(const id of assigned.keys())if(!ids.has(id))assigned.delete(id);
  } catch {
    return;
  }
  schedulePaint();
});
source.observe(() => {
  scheduleRender();
  schedulePaint();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (publicWatch) {
    if (feedTimer !== undefined) { clearTimeout(feedTimer); feedTimer = undefined; }
    if (!feedBusy) void feedLoop();
    schedulePaint();
  } else {
    render();
    schedulePaint();
  }
});
// TTL prune: cheap, change-triggered only (no flicker, no periodic reload).
// Interval is throttled to ~1s in background; expiry is 45s so granularity is fine.
setInterval(() => {
  if (!agents.length) return;
  const pruned = active(agents);
  if (pruned.length !== agents.length) {
    agents = pruned;
    schedulePaint();
  }
}, 1000);

function initEditor(): void {
  const parent = need<HTMLElement>("editor");
  if (!parent || view) return;
  provider.awareness.setLocalStateField("user", { name: "Owner", color: "#3567a6", colorLight: "#3567a633" });
  view = new EditorView({
    doc: source.toString(),
    parent,
    extensions: [
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ "aria-label": "HTML source" }),
      yCollab(source, provider.awareness),
      markers,
    ],
  });
}

function startWorkbench(): void {
  provider.awareness.setLocalStateField("user", { name: "Owner", color: "#3567a6", colorLight: "#3567a633" });

  type Replies = { versions: { n: number; path: string }[]; token: { token: string }; publish: { latest: string; version: number } };
  async function call<K extends keyof Replies>(op: K, body?: unknown): Promise<Replies[K]> {
    const res = await fetch(base + "/" + op, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw Error(await res.text());
    return res.json();
  }
  function form(id: "invite" | "release", fn: (data: FormData) => Promise<void>): void {
    const f = need<HTMLFormElement>(id);
    if (!f) return;
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const button = e.submitter;
      if (!(button instanceof HTMLButtonElement)) return;
      button.disabled = true;
      try {
        await fn(new FormData(f));
      } catch (err) {
        const n = $("notice");
        if (n) n.textContent = err instanceof Error ? err.message : "Request failed.";
      } finally {
        button.disabled = false;
      }
    });
  }
  form("invite", async data => {
    const { token } = await call("token", { name: data.get("name") });
    const cred = need<HTMLInputElement>("credential");
    if (cred) cred.value = token;
    const issued = $("issued");
    if (issued) issued.hidden = false;
    const notice = $("notice");
    if (notice) notice.textContent = "Token ready. It can read and edit only this draft for one hour.";
  });
  const copy = $("copy");
  if (copy)
    copy.onclick = async () => {
      const notice = $("notice");
      try {
        const cred = need<HTMLInputElement>("credential");
        if (!cred) return;
        await navigator.clipboard.writeText(cred.value);
        if (notice) notice.textContent = "Room token copied.";
      } catch {
        const cred = need<HTMLInputElement>("credential");
        if (cred) {
          cred.type = "text";
          cred.select();
        }
        if (notice) notice.textContent = "Copy the selected token manually.";
      }
    };
  const visibilitySelect = (): HTMLSelectElement | null => {
    const r = need<HTMLFormElement>("release");
    return (r?.elements.namedItem("visibility") as HTMLSelectElement) ?? null;
  };
  async function history(): Promise<void> {
    const rows = await call("versions");
    const ul = $("history");
    if (!ul) return;
    ul.replaceChildren();
    for (const { n, path } of rows) {
      const a = document.createElement("a");
      a.href = "/published/" + base.split("/").pop() + "/v/" + n;
      a.textContent = "Version " + n + " · " + path.split("/")[1];
      const li = document.createElement("li");
      li.append(a);
      ul.append(li);
    }
    if (rows.length) {
      const select = visibilitySelect();
      if (select) {
        select.value = rows[0].path.split("/")[1];
        select.disabled = true;
      }
    }
  }
  form("release", async () => {
    if (!provider.synced) throw Error("Reconnect before publishing.");
    const select = visibilitySelect();
    const visibility = select?.value ?? "private";
    if (visibility === "public" && !confirm("Publish the current draft for anyone to view?")) return;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source.toString()));
    const expected = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
    const r = await call("publish", { visibility, expected });
    await history();
    const notice = $("notice");
    if (notice) {
      notice.replaceChildren();
      notice.append("Published version " + r.version + ". ");
      const a = document.createElement("a");
      a.href = r.latest;
      a.textContent = "Open published artifact";
      notice.append(a);
    }
  });
  history().catch(e => {
    const notice = $("notice");
    if (notice) notice.textContent = (e as Error).message;
  });
}

if (editing) startWorkbench();
if (publicWatch) {
  setConn("waiting");
  void feedLoop();
} else {
  provider.connect();
}
