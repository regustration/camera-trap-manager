// Cloudflare R2 (S3 compatible) for the browser versions of videos (docs/deployment-plan.md, S1). Originals never go there.
// Every request is a presigned URL (AWS Signature V4, query form), so no SDK is needed: the worker uploads with its own
// read/write token, the API only signs GET addresses with a read-only one.
//
//   R2_ACCOUNT_ID, R2_BUCKET
//   R2_WRITE_ACCESS_KEY_ID, R2_WRITE_SECRET_ACCESS_KEY   worker and CLI (upload)
//   R2_READ_ACCESS_KEY_ID,  R2_READ_SECRET_ACCESS_KEY    API (playback)
import { createHash, createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";

export interface PresignInput {
  method: "GET" | "PUT" | "HEAD" | "DELETE";
  /** Full object address without a query. */
  url: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  date: Date;
  expiresSec: number;
  /** Extra query parameters (listing). */
  query?: Record<string, string>;
}

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const hmac = (key: string | Buffer, s: string) => createHmac("sha256", key).update(s).digest();

export function presignUrl(i: PresignInput): string {
  const url = new URL(i.url);
  const stamp = i.date.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const scope = `${stamp.slice(0, 8)}/${i.region}/s3/aws4_request`;
  const query = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${i.accessKeyId}/${scope}`],
    ["X-Amz-Date", stamp],
    ["X-Amz-Expires", String(i.expiresSec)],
    ["X-Amz-SignedHeaders", "host"],
    ...Object.entries(i.query ?? {}),
  ]
    .sort(([a], [b]) => (a! < b! ? -1 : 1)) // the signature needs them in this order
    .map(([k, v]) => `${enc(k!)}=${enc(v!)}`)
    .join("&");
  const request = [i.method, url.pathname, query, `host:${url.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(request)].join("\n");
  const key = [stamp.slice(0, 8), i.region, "s3", "aws4_request"].reduce<string | Buffer>((k, part) => hmac(k, part), `AWS4${i.secretAccessKey}`);
  return `${url.origin}${url.pathname}?${query}&X-Amz-Signature=${hmac(key, toSign).toString("hex")}`;
}

/** What the worker needs. */
export interface ProxyUploader {
  /** Upload a file and confirm the stored size; throws when either fails. */
  upload(localPath: string, key: string, contentType: string): Promise<void>;
}

/** What the API needs. */
export interface ProxySigner {
  playUrl(key: string): string;
}

const HOUR = 3_600_000;
/** A play address is dated to the start of the hour and lasts two, so it stays valid for 1 to 2 hours. */
export const PLAY_EXPIRES_SEC = 7200;

type R2Config = { accountId: string; bucket: string; accessKeyId: string; secretAccessKey: string };
type R2Deps = { fetch?: typeof fetch; now?: () => Date };

export class R2Store implements ProxyUploader, ProxySigner {
  private readonly cfg: R2Config;
  private readonly deps: R2Deps;

  constructor(cfg: R2Config, deps: R2Deps = {}) {
    this.cfg = cfg;
    this.deps = deps;
  }

  private sign(method: PresignInput["method"], key: string, date: Date, expiresSec: number): string {
    const path = key.split("/").map(enc).join("/");
    return presignUrl({
      method,
      url: `https://${this.cfg.accountId}.r2.cloudflarestorage.com/${this.cfg.bucket}/${path}`,
      accessKeyId: this.cfg.accessKeyId,
      secretAccessKey: this.cfg.secretAccessKey,
      region: "auto",
      date,
      expiresSec,
    });
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** The same object gives the same address within an hour, so the browser can reuse what it already downloaded. */
  playUrl(key: string): string {
    return this.sign("GET", key, new Date(Math.floor(this.now().getTime() / HOUR) * HOUR), PLAY_EXPIRES_SEC);
  }

  async upload(localPath: string, key: string, contentType: string): Promise<void> {
    const send = this.deps.fetch ?? fetch;
    const body = await readFile(localPath); // browser versions are small (a few MB)
    const put = await send(this.sign("PUT", key, this.now(), 900), { method: "PUT", body, headers: { "Content-Type": contentType } });
    if (!put.ok) throw new Error(`R2 upload of ${key} failed: HTTP ${put.status} ${(await put.text()).slice(0, 300)}`);
    const head = await send(this.sign("HEAD", key, this.now(), 900), { method: "HEAD" });
    const stored = Number(head.headers.get("content-length"));
    if (!head.ok || stored !== body.length) {
      throw new Error(`R2 upload of ${key} not confirmed: HTTP ${head.status}, ${stored} of ${body.length} bytes`);
    }
  }
}

/** null = not configured (videos are served from this machine as before). Half a configuration is an error. */
export function r2FromEnv(access: "READ" | "WRITE", env: NodeJS.ProcessEnv = process.env): R2Store | null {
  const names = ["R2_ACCOUNT_ID", "R2_BUCKET", `R2_${access}_ACCESS_KEY_ID`, `R2_${access}_SECRET_ACCESS_KEY`];
  const [accountId, bucket, accessKeyId, secretAccessKey] = names.map((n) => env[n]?.trim() ?? "");
  // Account and bucket alone say nothing: one side (API or worker) may be configured and the other not.
  if (!accessKeyId && !secretAccessKey) return null;
  const missing = names.filter((n) => !env[n]?.trim());
  if (missing.length) throw new Error(`R2 is half configured, missing: ${missing.join(", ")}`);
  return new R2Store({ accountId: accountId!, bucket: bucket!, accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey! });
}
