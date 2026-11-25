// Stateless endpoints only (no database): the correction preview is open in this mode.
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";

process.env.NODE_ENV = "test";

describe("api (no database)", () => {
  it("GET /health", async () => {
    const res = await (await buildApp()).inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it("has no data or auth routes without a database", async () => {
    const app = await buildApp();
    expect((await app.inject({ url: "/api/deployments" })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: {} })).statusCode).toBe(404);
  });

  const body = {
    tz: "Asia/Taipei",
    items: [
      { id: "bad", rawWall: "2022-01-22T19:32:02Z" },
      { id: "ok", rawWall: "2026-07-22T10:09:00Z" },
    ],
    input: { method: "ANCHOR", anchorId: "bad", trueWall: "2026-07-15T08:00:00Z" },
  };

  it("previews an anchor correction without saving anything", async () => {
    const res = await (await buildApp()).inject({ method: "POST", url: "/api/corrections/preview", payload: body });
    expect(res.statusCode).toBe(200);
    const j = res.json();
    expect(j.affected.map((a: { id: string }) => a.id)).toEqual(["bad"]);
    expect(j.affected[0].afterUtc).toBe("2026-07-15T00:00:00.000Z");
  });

  it("400 on a malformed body, 422 on an impossible plan", async () => {
    const app = await buildApp();
    const bad = await app.inject({ method: "POST", url: "/api/corrections/preview", payload: { tz: "x" } });
    expect(bad.statusCode).toBe(400);
    const nope = await app.inject({
      method: "POST",
      url: "/api/corrections/preview",
      payload: { ...body, input: { method: "ANCHOR", anchorId: "missing", trueWall: "2026-07-15T08:00:00Z" } },
    });
    expect(nope.statusCode).toBe(422);
  });
});
