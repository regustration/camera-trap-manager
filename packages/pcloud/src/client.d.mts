// Types for the parts of client.mjs that the TypeScript apps use.
export interface PCloudFileMeta {
  fileid: number;
  name: string;
  size: number;
}
export class PCloud {
  constructor(opts: { host?: string; token: string; tokenParam?: string });
  statPath(path: string): Promise<PCloudFileMeta>;
  publicLink(fileId: number | bigint): Promise<{ linkId: number; url: string }>;
  deletePublicLink(linkId: number | bigint): Promise<unknown>;
}
export class PCloudError extends Error {
  method: string;
  result: number;
}
