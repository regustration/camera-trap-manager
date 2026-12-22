import { describe, expect, it } from "vitest";
import worker, { type Env } from "../src/worker.ts";

const TOKEN = "abcdefghijklmnopqrstuv";
const objects: Record<string, [string, string]> = {
  [`reports/${TOKEN}/payload.json`]: ['{"v":1}', "application/json"],
  [`reports/${TOKEN}/thumb/1.jpg`]: ["jpg", "image/jpeg"],
};
const asked: string[] = [];
const env: Env = {
  ORIGINS: "https://filedn.com",
  REPORTS: {
    async get(key) {
      asked.push(key);
      const o = objects[key];
      return o ? { body: new Response(o[0]).body, httpEtag: '"e1"', httpMetadata: { contentType: o[1] } } : null;
    },
  },
};
const get = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  worker.fetch(new Request(`https://x.workers.dev${path}`, { method, headers }), env);

describe("report worker", () => {
  it("serves a report and its thumbnails to the report website only", async () => {
    const r = await get(`/public/reports/${TOKEN}`, { origin: "https://filedn.com" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ v: 1 });
    expect(r.headers.get("access-control-allow-origin")).toBe("https://filedn.com");
    const t = await get(`/public/reports/${TOKEN}/thumb/1`, { origin: "https://example.com" });
    expect(t.headers.get("content-type")).toBe("image/jpeg");
    expect(t.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers 304 for an unchanged copy and 204 to a preflight", async () => {
    expect((await get(`/public/reports/${TOKEN}`, { "if-none-match": '"e1"' })).status).toBe(304);
    expect((await get(`/public/reports/${TOKEN}`, {}, "OPTIONS")).status).toBe(204);
  });

  it("reads nothing but the two kinds of report object", async () => {
    asked.length = 0;
    for (const path of ["/", "/public/reports/", `/public/reports/${TOKEN}/payload.json`, `/public/reports/${TOKEN}/thumb/0`, "/public/reports/short"]) {
      expect((await get(path)).status).toBe(404);
    }
    expect(asked).toEqual([]);
    expect((await get(`/public/reports/${"z".repeat(22)}`)).status).toBe(404);
    expect((await get(`/public/reports/${TOKEN}`, {}, "DELETE")).status).toBe(405);
  });
});
