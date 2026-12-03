interface Env {
  ROOMS: DurableObjectNamespace;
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
declare module "virtual:preview-geometry" {
  const script: string;
  export default script;
}
declare module "virtual:live-client" {
  const script: string;
  export default script;
  export const clientPath: string;
}
