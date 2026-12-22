import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { R2Store, presignUrl, r2FromEnv } from "../src/object-store.ts";

const cfg = { accountId: "acct", bucket: "videos", accessKeyId: "id", secretAccessKey: "secret" };

describe("presignUrl", () => {
  it("matches the worked example in the AWS Signature V4 documentation", () => {
    const url = presignUrl({
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/test.txt",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      region: "us-east-1",
      date: new Date("2013-05-24T00:00:00Z"),
      expiresSec: 86400,
    });
    expect(new URL(url).searchParams.get("X-Amz-Signature")).toBe("aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
  });
});

describe("R2Store", () => {
  let dir: string;
  let file: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "ctm-r2-"));
    file = join(dir, "proxy.mp4");
    await writeFile(file, "12345");
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const fake = (put: number, storedBytes: number) => {
    const calls: string[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${new URL(url).pathname}`);
      return init.method === "PUT"
        ? new Response(put === 200 ? null : "denied", { status: put })
        : new Response(null, { headers: { "content-length": String(storedBytes) } });
    }) as unknown as typeof fetch;
    return { calls, store: new R2Store(cfg, { fetch: fetcher }) };
  };

  it("uploads, then confirms the size", async () => {
    const { store, calls } = fake(200, 5);
    await store.upload(file, "proxies/ab/x.mp4", "video/mp4");
    expect(calls).toEqual(["PUT /videos/proxies/ab/x.mp4", "HEAD /videos/proxies/ab/x.mp4"]);
  });

  it("fails on a refused upload or a wrong stored size", async () => {
    await expect(fake(403, 5).store.upload(file, "k", "video/mp4")).rejects.toThrow(/HTTP 403/);
    await expect(fake(200, 3).store.upload(file, "k", "video/mp4")).rejects.toThrow(/not confirmed/);
  });

  it("gives the same play address within an hour and a new one after it", () => {
    const at = (iso: string) => new R2Store(cfg, { now: () => new Date(iso) }).playUrl("proxies/ab/x.mp4");
    expect(at("2026-12-22T10:00:01Z")).toBe(at("2026-12-22T10:59:59Z"));
    expect(at("2026-12-22T11:00:00Z")).not.toBe(at("2026-12-22T10:59:59Z"));
  });

  it("is off without keys, and refuses half a configuration", () => {
    expect(r2FromEnv("READ", {})).toBeNull();
    expect(r2FromEnv("READ", { R2_ACCOUNT_ID: "a", R2_BUCKET: "b" })).toBeNull();
    expect(() => r2FromEnv("WRITE", { R2_WRITE_ACCESS_KEY_ID: "x" })).toThrow(/R2_ACCOUNT_ID/);
    expect(r2FromEnv("WRITE", { R2_ACCOUNT_ID: "a", R2_BUCKET: "b", R2_WRITE_ACCESS_KEY_ID: "x", R2_WRITE_SECRET_ACCESS_KEY: "y" })).toBeInstanceOf(R2Store);
  });
});
