// The copy of published reports in R2, read by the Cloudflare Worker (apps/report-api) so readers do not need this
// machine to be on. The database stays the source of truth: everything here can be uploaded again (`cli upload-reports`).
//
//   reports/<token>/payload.json    what GET /public/reports/:token answers
//   reports/<token>/thumb/<n>.jpg   n-th featured thumbnail (1-based)
//
// Its own private bucket and token, never the bucket of the videos:
//   R2_ACCOUNT_ID, R2_REPORTS_BUCKET, R2_REPORTS_ACCESS_KEY_ID, R2_REPORTS_SECRET_ACCESS_KEY
import type { PrismaClient } from "@ctm/db";
import { presignUrl } from "./object-store.ts";

export interface ReportStore {
  /** Make the copy under `token` exactly this; throws when any part fails (calling again repairs it). */
  put(token: string, payload: unknown, thumbs: Array<{ bytes: Uint8Array; contentType: string } | null>): Promise<void>;
  /** Delete everything under `token`; throws unless all of it is gone. */
  remove(token: string): Promise<void>;
}

type Config = { accountId: string; bucket: string; accessKeyId: string; secretAccessKey: string };

export class R2ReportStore implements ReportStore {
  private readonly cfg: Config;
  private readonly send: typeof fetch;

  constructor(cfg: Config, deps: { fetch?: typeof fetch } = {}) {
    this.cfg = cfg;
    this.send = deps.fetch ?? ((...a) => fetch(...a));
  }

  private async call(method: "GET" | "PUT" | "DELETE", key: string, init: RequestInit = {}, query?: Record<string, string>) {
    const url = presignUrl({
      method,
      url: `https://${this.cfg.accountId}.r2.cloudflarestorage.com/${this.cfg.bucket}${key ? `/${key}` : ""}`,
      accessKeyId: this.cfg.accessKeyId,
      secretAccessKey: this.cfg.secretAccessKey,
      region: "auto",
      date: new Date(),
      expiresSec: 900,
      query,
    });
    const res = await this.send(url, { ...init, method });
    if (!res.ok) throw new Error(`R2 ${method} ${key || "(list)"} failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    return res;
  }

  private async list(prefix: string): Promise<string[]> {
    // A report has at most 200 featured items, well under the 1000 keys one answer holds.
    const xml = await (await this.call("GET", "", {}, { "list-type": "2", prefix })).text();
    if (/<IsTruncated>true<\/IsTruncated>/.test(xml)) throw new Error(`R2 list of ${prefix} is longer than expected`);
    return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]!);
  }

  private object(key: string, body: Uint8Array | string, contentType: string) {
    return this.call("PUT", key, { body: body as BodyInit, headers: { "Content-Type": contentType } });
  }

  async put(token: string, payload: unknown, thumbs: Array<{ bytes: Uint8Array; contentType: string } | null>) {
    const prefix = `reports/${token}/`;
    const keep = new Set([`${prefix}payload.json`]);
    for (const [i, t] of thumbs.entries()) {
      if (!t) continue;
      const key = `${prefix}thumb/${i + 1}.jpg`;
      await this.object(key, t.bytes, t.contentType);
      keep.add(key);
    }
    // Last, so a reader never gets a report whose pictures are not there yet.
    await this.object(`${prefix}payload.json`, JSON.stringify(payload), "application/json; charset=utf-8");
    for (const key of await this.list(prefix)) if (!keep.has(key)) await this.call("DELETE", key);
  }

  async remove(token: string) {
    const prefix = `reports/${token}/`;
    const keys = await this.list(prefix);
    // The report itself first: once it is gone the address is dead, even if a picture then fails.
    keys.sort((a, b) => Number(b.endsWith("payload.json")) - Number(a.endsWith("payload.json")));
    for (const key of keys) await this.call("DELETE", key);
  }
}

/** null = not configured (the report website can then only read from this machine). Half a configuration is an error. */
export function reportStoreFromEnv(env: NodeJS.ProcessEnv = process.env): R2ReportStore | null {
  const names = ["R2_ACCOUNT_ID", "R2_REPORTS_BUCKET", "R2_REPORTS_ACCESS_KEY_ID", "R2_REPORTS_SECRET_ACCESS_KEY"];
  const [accountId, bucket, accessKeyId, secretAccessKey] = names.map((n) => env[n]?.trim() ?? "");
  if (!bucket && !accessKeyId && !secretAccessKey) return null;
  const missing = names.filter((n) => !env[n]?.trim());
  if (missing.length) throw new Error(`R2 reports are half configured, missing: ${missing.join(", ")}`);
  return new R2ReportStore({ accountId: accountId!, bucket: bucket!, accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey! });
}

/** Upload a payload under `token`, with the thumbnails of `mediaIds` (in the order of the featured list). */
export async function putReport(
  deps: { prisma: PrismaClient; store: ReportStore },
  r: { token: string; payload: unknown; mediaIds: string[] },
) {
  const rows = await deps.prisma.mediaThumbnail.findMany({ where: { mediaId: { in: r.mediaIds }, media: { deletedAt: null } } });
  const byId = new Map(rows.map((t) => [t.mediaId, { bytes: t.bytes, contentType: t.contentType }]));
  await deps.store.put(r.token, r.payload, r.mediaIds.map((id) => byId.get(id) ?? null));
}
