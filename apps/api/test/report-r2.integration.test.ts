import { LocalStorage } from "@ctm/core";
import type { ReportStore } from "@ctm/services";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("report copy in R2", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let cookie: string;
  let id: string;
  let projectId: string;
  let online: Set<string>;
  let fail: boolean;

  const store: ReportStore = {
    async put(token) {
      if (fail) throw new Error("offline");
      online.add(token);
    },
    async remove(token) {
      if (fail) throw new Error("offline");
      online.delete(token);
    },
  };
  const build = (s: ReportStore | null) =>
    buildApp({ prisma, storage: new LocalStorage(root), reports: { share: null, viewerUrl: "https://filedn.com/x/index.html", store: s } });
  const post = (action: string, to = app) => to.inject({ method: "POST", url: `/api/reports/${id}/viewer/${action}`, headers: { cookie } });
  const row = () => prisma.report.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-report-r2-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    const w = await makeWorld(prisma);
    projectId = w.projectA.id;
    online = new Set();
    fail = false;
    app = await build(store);
    cookie = await login(app, "admin@example.com");
    const made = await app.inject({ method: "POST", url: `/api/projects/${projectId}/reports`, headers: { cookie }, payload: {} });
    id = made.json().id;
  });

  it("is not marked published when the upload fails", async () => {
    fail = true;
    expect((await post("publish")).statusCode).toBe(502);
    expect((await row()).publicToken).toBeNull();
  });

  it("follows publish, rotate and unpublish", async () => {
    expect((await post("publish")).statusCode).toBe(200);
    const first = (await row()).publicToken!;
    expect([...online]).toEqual([first]);
    expect((await post("rotate")).statusCode).toBe(200);
    const second = (await row()).publicToken!;
    expect(second).not.toBe(first);
    expect([...online]).toEqual([second]);
    expect((await post("unpublish")).statusCode).toBe(200);
    expect(online.size).toBe(0);
    expect((await row()).publicRemoteAt).toBeNull();
  });

  it("stays published while the copy cannot be deleted", async () => {
    await post("publish");
    fail = true;
    expect((await post("unpublish")).statusCode).toBe(502);
    expect((await post("unpublish", await build(null))).statusCode).toBe(503);
    expect((await app.inject({ method: "DELETE", url: `/api/reports/${id}`, headers: { cookie } })).statusCode).toBe(502);
    expect((await row()).publicToken).not.toBeNull();
  });
});
