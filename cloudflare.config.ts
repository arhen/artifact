import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./entry.ts" with { type: "cf-worker" };

const name = process.env.ARTIFACT_WORKER || "artifact-library";
const domain = process.env.ARTIFACT_DOMAIN;
export default defineConfig({
  worker: {
    name, entrypoint, compatibilityDate: "2026-10-19",
    domains: domain ? [domain] : [], workersDev: false, previewUrls: false,
    exports: { LiveRoom: exports.durableObject({ storage: "sqlite" }), Approvals: exports.durableObject({storage:"sqlite"}) },
    env: {
      ROOMS: bindings.durableObject({ worker:name, exportName:"LiveRoom" }),
      APPROVALS: bindings.durableObject({ worker:name, exportName:"Approvals" }),
      CLAIM_LIMIT: bindings.rateLimit({namespace:"1001",simple:{limit:60,period:60}}),
      FILES: bindings.r2({ name:process.env.ARTIFACT_BUCKET || name+"-files" }),
      IMAGES: bindings.images(),
      PUBLIC_ORIGIN: bindings.text(domain ? "https://"+domain : ""),
      OWNER_GITHUB_ID: bindings.secret(), GITHUB_CLIENT_ID: bindings.secret(),
      GITHUB_CLIENT_SECRET: bindings.secret(), SESSION_SECRET: bindings.secret(), UPLOAD_TOKEN: bindings.secret(),
    },
  },
});
