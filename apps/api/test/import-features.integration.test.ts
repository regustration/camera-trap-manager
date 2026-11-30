// Import features that a server does not run are not registered (404, even for an administrator), and the web app
// learns about them from /api/auth/me. See docs/split-architecture.md §7.2.
import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("import features per server", () => {
  let root: string;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  const ID = "00000000-0000-4000-8000-000000000000";

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-features-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
  });

  const build = (features?: { inbox: boolean; upload: boolean }) =>
    buildApp({ prisma, storage: new LocalStorage(root) }, features ? { features } : {});

  const inboxCalls = (app: Awaited<ReturnType<typeof build>>, cookie: string) => [
    app.inject({ url: `/api/projects/${w.projectA.id}/inbox`, headers: { cookie } }),
    app.inject({ method: "POST", url: `/api/import-batches/${ID}/assign`, headers: { cookie }, payload: { deploymentId: w.depA.id } }),
  ];
  const uploadCalls = (app: Awaited<ReturnType<typeof build>>, cookie: string) => [
    app.inject({ method: "POST", url: `/api/deployments/${w.depA.id}/import-batches`, headers: { cookie } }),
    app.inject({
      method: "PUT",
      url: `/api/import-batches/${ID}/files?name=a.mp4`,
      headers: { cookie, "content-type": "application/octet-stream" },
      payload: "x",
    }),
    app.inject({ method: "POST", url: `/api/import-batches/${ID}/finish`, headers: { cookie } }),
  ];
  const statuses = async (calls: Array<Promise<{ statusCode: number }>>) => (await Promise.all(calls)).map((r) => r.statusCode);

  it("a public server (both off): every inbox and upload call is 404, even for a project administrator", async () => {
    const app = await build({ inbox: false, upload: false });
    const admin = await login(app, "admin@example.com");
    expect(await statuses(inboxCalls(app, admin))).toEqual([404, 404]);
    expect(await statuses(uploadCalls(app, admin))).toEqual([404, 404, 404]);
    expect(await prisma.importBatch.count()).toBe(0); // nothing was created through the closed routes
  });

  it("tells the web app what is off, so it can hide the pages", async () => {
    const off = await build({ inbox: false, upload: false });
    const me = await off.inject({ url: "/api/auth/me", headers: { cookie: await login(off, "admin@example.com") } });
    expect(me.json().capabilities).toEqual({ inbox: false, upload: false });

    const inboxOnly = await build({ inbox: true, upload: false });
    const me2 = await inboxOnly.inject({ url: "/api/auth/me", headers: { cookie: await login(inboxOnly, "admin@example.com") } });
    expect(me2.json().capabilities).toEqual({ inbox: true, upload: false });
  });

  it("the inbox can be on while web upload is off, and the other way round", async () => {
    const inboxOnly = await build({ inbox: true, upload: false });
    const a = await login(inboxOnly, "admin@example.com");
    expect((await inboxCalls(inboxOnly, a)[0]!).statusCode).toBe(200);
    expect(await statuses(uploadCalls(inboxOnly, a))).toEqual([404, 404, 404]);

    const uploadOnly = await build({ inbox: false, upload: true });
    const b = await login(uploadOnly, "admin@example.com");
    expect(await statuses(inboxCalls(uploadOnly, b))).toEqual([404, 404]);
    expect((await uploadCalls(uploadOnly, b)[0]!).statusCode).toBe(201);
  });

  it("an app built without options runs both, and reports it", async () => {
    const app = await build();
    const admin = await login(app, "admin@example.com");
    expect((await inboxCalls(app, admin)[0]!).statusCode).toBe(200);
    expect((await uploadCalls(app, admin)[0]!).statusCode).toBe(201);
    const me = await app.inject({ url: "/api/auth/me", headers: { cookie: admin } });
    expect(me.json().capabilities).toEqual({ inbox: true, upload: true });
  });

  it("with the features on, editors and viewers are still refused (administrators only)", async () => {
    const app = await build({ inbox: true, upload: true });
    for (const who of ["editor@example.com", "viewer@example.com"]) {
      const cookie = await login(app, who);
      expect((await inboxCalls(app, cookie)[0]!).statusCode, `inbox ${who}`).toBe(403);
      expect((await uploadCalls(app, cookie)[0]!).statusCode, `upload ${who}`).toBe(403);
    }
  });

  it("does not touch what a public server is for: media and tagging routes stay available", async () => {
    const app = await build({ inbox: false, upload: false });
    const editor = await login(app, "editor@example.com");
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie: editor } })).statusCode).toBe(200);
    expect((await app.inject({ url: `/api/projects/${w.projectA.id}/dashboard`, headers: { cookie: editor } })).statusCode).toBe(200);
  });
});
