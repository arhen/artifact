// Sandbox geometry reporter. Runs inside the sandboxed preview iframe.
// It has no token and no control over the parent: it only resolves requested
// element IDs to true normalized coordinates and posts them back.
// Parent overlays are pointer-events-none and ephemeral. Never send source,
// credentials, or tokens here; the parent never posts them to the frame either
// (the frame can navigate itself, so wildcard posts must stay non-sensitive).
window.addEventListener("message", event => {
  if (event.source !== parent) return;
  const data = event.data;
  if (!data || typeof data !== "object" || !Array.isArray(data.targets)) return;
  const vw = window.innerWidth || 1;
  const vh = window.innerHeight || 1;
  const points = [];
  for (const target of data.targets.slice(0, 32)) {
    if (!Array.isArray(target)) continue;
    const [key, id] = target;
    if (typeof key !== "string" || typeof id !== "string") continue;
    if (!key || key.length > 64 || !id || id.length > 128) continue;
    const el = document.getElementById(id);
    if (!el) {
      // Honest miss: no element, no fake position.
      points.push([key, null, null]);
      continue;
    }
    const r = el.getBoundingClientRect();
    // True geometry: a stable anchor near the element's top-left, normalized
    // to 0..1 so the parent overlay (which matches the iframe box) can place
    // a named pin without knowing frame pixels.
    const x = (r.left + Math.min(12, r.width / 2)) / vw;
    const y = (r.top + Math.min(12, r.height / 2)) / vh;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      points.push([key, null, null]);
      continue;
    }
    points.push([key, Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]);
  }
  parent.postMessage({ v: 1, points }, "*");
});
