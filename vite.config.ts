import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { rolldown } from "rolldown";
import { createHash } from "node:crypto";

export default defineConfig({
  plugins: [{
    name: "live-client",
    resolveId(id) { if (id === "virtual:live-client" || id === "virtual:preview-geometry") return "\0"+id; },
    async load(id) {
      const input=id==="\0virtual:live-client" ? "client.ts" : id==="\0virtual:preview-geometry" ? "geometry.ts" : undefined;
      if (!input) return;
      const build = await rolldown({input, platform:"browser", transform:{define:{"process.env.NODE_ENV":JSON.stringify("production")}}});
      try {
        const {output:[chunk]} = await build.generate({format:"iife",minify:true});
        this.addWatchFile(input);
        if (input==="geometry.ts")return "export default "+JSON.stringify(chunk.code);
        const path="/assets/live-"+createHash("sha256").update(chunk.code).digest("hex").slice(0,20)+".js";
        return "export const clientPath="+JSON.stringify(path)+"; export default "+JSON.stringify(chunk.code);
      } finally { await build.close(); }
    }
  },cloudflare()],
});
