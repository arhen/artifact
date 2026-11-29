import type { Presence } from "./presence.ts";
import type { DecorationSet } from "@codemirror/view";
import * as Y from "yjs";
import { WebsocketProvider } from "y-partyserver/provider";
import { yCollab } from "y-codemirror.next";
import { EditorView, Decoration, WidgetType } from "@codemirror/view";
import { StateEffect, StateField } from "@codemirror/state";

// Fast agent collaboration for the live viewer/workbench.
// Design: Yjs doc updates (websocket binary) drive an immediate immutable local
// preview via iframe.srcdoc. Presence (roster) only updates pointer-events-none
// named overlays, never reloads the frame. No 350ms debounce, no serial
// refetch, no timers waited on while hidden, no source/credentials over
// wildcard postMessage (the frame can navigate itself).

function $(id: string): HTMLElement | null {
  return document.getElementById(id);
}
function need<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

const base = location.pathname.replace(/\/workbench$/, "");
const editing = location.pathname.endsWith("/workbench");
const doc = new Y.Doc();
const source = doc.getText("source");
const provider = new WebsocketProvider(location.origin.replace(/^http/, "ws") + base, "sync", doc, {
  disableBc: true,
  connect: false,
});

// Deterministic named color per agent. Ephemeral: derived from id only.
const palette = ["#80441b", "#833787", "#256448", "#25599b", "#9a3453", "#525919"];
function ink(a: Presence): string {
  const n = parseInt(a.id.slice(0, 4), 16);
  return palette[Number.isFinite(n) ? n % palette.length : 0];
}
function active(list: Presence[]): Presence[] {
  const now = Date.now();
  return list.filter(a => a.until > now);
}

// Geometry injected into local snapshots. Keep in sync with geometry.ts.
// Reports true normalized element anchors; never touches source or tokens.
const GEOMETRY =
  "window.addEventListener(\"message\",function(e){" +
  "if(e.source!==parent)return;var d=e.data;" +
  "if(!d||typeof d!==\"object\"||!Array.isArray(d.targets))return;" +
  "var vw=window.innerWidth||1,vh=window.innerHeight||1,out=[];" +
  "for(var i=0;i<d.targets.slice(0,32).length;i++){" +
  "var t=d.targets[i];if(!Array.isArray(t))continue;" +
  "var k=t[0],id=t[1];" +
  "if(typeof k!==\"string\"||typeof id!==\"string\")continue;" +
  "if(!k||k.length>64||!id||id.length>128)continue;" +
  "var el=document.getElementById(id);" +
  "if(!el){out.push([k,null,null]);continue;}" +
  "var r=el.getBoundingClientRect();" +
  "var x=(r.left+Math.min(12,r.width/2))/vw,y=(r.top+Math.min(12,r.height/2))/vh;" +
  "if(!isFinite(x)||!isFinite(y)){out.push([k,null,null]);continue;}" +
  "out.push([k,Math.min(1,Math.max(0,x)),Math.min(1,Math.max(0,y))]);}" +
  "parent.postMessage({v:1,points:out},\"*\");});";
const META =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; " +
  "script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; " +
  "media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none';\">";

function snapshot(src: string): string {
  const m = /^(\s*<!doctype\s+html[^>]*>)?/i.exec(src);
  const prefix = (m && m[1]) || "";
  const rest = src.slice(prefix.length);
  return prefix + META + "<script>" + GEOMETRY + "</script>" + rest;
}

// Hidden-aware scheduling: rAF and timers stall to ~1s in background/headless
// tabs. When hidden, coalesce with microtasks (never throttled) and render
// immediately; when visible, use rAF for frame-bounded coalescing.
let renderQueued = false;
function scheduleRender(): void {
  if (renderQueued) return;
  renderQueued = true;
  if (document.hidden) {
    queueMicrotask(() => {
      renderQueued = false;
      doRender();
    });
  } else if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      renderQueued = false;
      doRender();
    });
  } else {
    queueMicrotask(() => {
      renderQueued = false;
      doRender();
    });
  }
}

let lastSent = "";
function previewFrame(): HTMLIFrameElement | null {
  return need<HTMLIFrameElement>("preview");
}
function doRender(): void {
  // Socket-driven only: Yjs state, never a serial /render fetch. Presence
  // changes never call this, so interactions survive presence updates.
  if (!provider.synced) return;
  const html = snapshot(source.toString());
  if (html === lastSent) return;
  lastSent = html;
  const f = previewFrame();
  if (!f) return;
  try {
    // Immutable local render: new document each content revision, opaque
    // origin via sandbox="allow-scripts", restrictive CSP via META. More edits
    // landing while this load is in flight schedule another render that wins
    // (lastSent guard always compares against latest source).
    (f as HTMLIFrameElement).srcdoc = html;
  } catch {
    f.setAttribute("srcdoc", html);
  }
}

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

// Ensure watch overlay exists even if server markup is cached old.
function ensureWatchOverlay(): void {
  if (editing) return;
  if ($("pins") || $("live-pins")) return;
  const wrap = document.createElement("div");
  wrap.id = "live-presence";
  wrap.setAttribute("aria-hidden", "true");
  const pins = document.createElement("div");
  pins.id = "pins";
  const status = document.createElement("div");
  status.id = "live-status";
  status.setAttribute("role", "status");
  const conn = document.createElement("div");
  conn.id = "live-conn";
  wrap.append(pins, status, conn);
  document.body.append(wrap);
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

function updatePins(roster: Presence[]): void {
  const box = pinsBox();
  if (!box) return;
  const list: HTMLElement[] = [];
  for (const a of roster) {
    let pt: { left: number; top: number } | null = null;
    if (a.pointer && Number.isFinite(a.pointer.x) && Number.isFinite(a.pointer.y)) {
      pt = toPx(a.pointer.x, a.pointer.y, box);
    } else if (a.target) {
      const g = lastGeo.get(a.id);
      if (g) pt = toPx(g.x, g.y, box);
      // Missing geometry (navigated frame, unknown id): no pin, honest.
    }
    // Typing / status-only without pointer/target: no pin at all. Never fake
    // a mouse position; the status line carries the honest activity.
    if (!pt) continue;
    if (pt.left < 0 || pt.top < 0 || pt.left > box.clientWidth || pt.top > box.clientHeight) continue;
    const el = document.createElement("span");
    el.className = "pin";
    el.style.setProperty("--ink", ink(a));
    el.style.left = pt.left + "px";
    el.style.top = pt.top + "px";
    el.textContent = a.name;
    list.push(el);
  }
  box.replaceChildren(...list);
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
    } else if (!hasPin && a.target) {
      label += " · @#" + a.target;
    }
    item.textContent = label;
    box.append(item);
  }
}

function caretPos(a: Presence): number | null {
  if (!a.caret || !view) return null;
  try {
    const anchor = Y.createAbsolutePositionFromRelativePosition(a.caret, doc);
    if (!anchor || anchor.type !== source) return null;
    return Math.min(view.state.doc.length, anchor.index);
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
  ensureWatchOverlay();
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
    (el as HTMLElement).style.display = state === "live" ? "none" : "";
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

if (!editing) ensureWatchOverlay();
previewFrame()?.addEventListener("load", () => {
  // New document (parent render or draft self-nav): re-request targets so
  // target pins resolve against the fresh document. Never auto-reload here;
  // content renders only on Yjs updates, so presence never steals input.
  schedulePaint();
});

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
  // Background tabs stall rAF/timers; state is already current via websocket,
  // so paint/render immediately on return without waiting.
  if (!document.hidden) {
    scheduleRender();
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
provider.connect();
