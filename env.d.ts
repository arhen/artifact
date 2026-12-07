// The installed Workers types predate the Images text overlay API; this is the subset the share card uses.
interface CardImages {
  input(stream: ReadableStream<Uint8Array>): ImageTransformer;
  text(content: string, options: {font?:{url:string}; color?: string; size?: number}): ImageTransformer;
}
interface Env {
  ROOMS: DurableObjectNamespace;
  IMAGES?: CardImages;
  APPROVALS: DurableObjectNamespace<import("./approval.ts").Approvals>;
  FILES: R2Bucket;
  CLAIM_LIMIT: RateLimit;
  PUBLIC_ORIGIN: string;
  OWNER_GITHUB_ID: string;
  UPLOAD_TOKEN: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  SESSION_SECRET?: string;
}
declare module "*.png?inline" { const url:string; export default url; }
declare module "*.ttf?inline" { const url:string; export default url; }
declare module "virtual:preview-geometry" {
  const script: string;
  export default script;
}
declare module "virtual:live-client" {
  const script: string;
  export default script;
  export const clientPath: string;
}
