import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import type { ShareProvider } from "../src/services/report-share.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("report website", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;
  let linkCalls: string[];
  let revokeCalls: number[];
  let failLink: boolean;

  const share: ShareProvider = {
    async link(m) {
      if (failLink) throw new Error("pcloud down");
      linkCalls.push(m.id);
      return { linkId: linkCalls.length, url: `https://u.pcloud.link/${m.id}` };
    },
    async revoke(id) {
      revokeCalls.push(id);
    },
  };
  const VIEWER_URL = "https://filedn.com/CODE/report/index.html";
  const build = (reportViewer?: { perMinute?: number; allowLocalhost?: boolean }) =>
    buildApp({ prisma, storage: new LocalStorage(root), reports: { share, viewerUrl: VIEWER_URL } }, { reportViewer });

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-viewer-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    linkCalls = [];
    revokeCalls = [];
    failLink = false;
    app = await build();
    c = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
    // a deployment with coordinates that must never reach the public page
    await prisma.deployment.update({ where: { id: w.depA.id }, data: { latitude: 24.123456, longitude: 121.654321, locationName: "樣區甲" } });
    const deer = await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌" } });
    for (const [i, name] of ["a", "b"].entries()) {
      const at = new Date(`2026-07-22T1${i}:00:00Z`);
      const ev = await prisma.event.create({ data: { deploymentId: w.depA.id, startAt: at, endAt: new Date(at.getTime() + 60_000) } });
      const m = await prisma.media.create({
        data: { ...plainMedia(w.depA.id, { sha256: `sha-${name}`, pcloudPath: `originals/${name}.mov` }), originalFilename: `${name}.mov`, takenAt: at, cameraTimeRaw: at, eventId: ev.id, rating: 3 },
      });
      await prisma.observation.create({ data: { eventId: ev.id, speciesId: deer.id, observationType: "animal" } });
      await prisma.mediaThumbnail.create({ data: { mediaId: m.id, bytes: Buffer.from(`thumb-${name}`) } });
    }
  });

  const call = (method: "GET" | "PUT" | "POST", url: string, cookie?: string, payload?: object, extra: Record<string, string> = {}) =>
    app.inject({ method, url, headers: { ...(cookie ? { cookie } : {}), ...extra }, payload });
  const draft = async () => (await call("POST", `/api/projects/${w.projectA.id}/reports`, c.editor, {})).json().id as string;
  const publish = (id: string, cookie = c.admin) => call("POST", `/api/reports/${id}/viewer/publish`, cookie);
  const tokenOf = async (id: string) => (await prisma.report.findUniqueOrThrow({ where: { id } })).publicToken!;

  it("makes a markdown draft from the report and saves edits", async () => {
    const id = await draft();
    const v = (await call("GET", `/api/reports/${id}/viewer`, c.editor)).json();
    expect(v.isCustom).toBe(false);
    expect(v.markdown).toContain("::chart{key=overview}");
    expect(v.issues).toEqual([]);
    expect(v.state).toMatchObject({ published: false, url: null, viewerConfigured: true });

    const saved = await call("PUT", `/api/reports/${id}/viewer`, c.editor, { markdown: "## 我的報告\n\n共 :stat{key=deployments} 個點位\n\n::chart{key=nope}" });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().issues[0]).toMatchObject({ code: "unknown_chart", line: 5 });
    const again = (await call("GET", `/api/reports/${id}/viewer`, c.editor)).json();
    expect(again.isCustom).toBe(true);
    expect(again.markdown).toContain("我的報告");
  });

  it("does not publish markdown with errors, and makes no pCloud links for it", async () => {
    const id = await draft();
    await call("PUT", `/api/reports/${id}/viewer`, c.editor, { markdown: "::chart{key=nope}" });
    const res = await publish(id);
    expect(res.statusCode).toBe(422);
    expect(res.json().issues[0].code).toBe("unknown_chart");
    expect(linkCalls).toEqual([]);
    expect((await prisma.report.findUniqueOrThrow({ where: { id } })).publicToken).toBeNull();
  });

  it("publishes: a token, pCloud links, and a payload without coordinates", async () => {
    const id = await draft();
    const res = await publish(id);
    expect(res.statusCode).toBe(200);
    const token = await tokenOf(id);
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(res.json().state).toMatchObject({ published: true, rev: 1, url: `${VIEWER_URL}#${token}` });
    expect(linkCalls).toHaveLength(2);

    const pub = await call("GET", `/public/reports/${token}`, undefined, undefined, { origin: "https://filedn.com" });
    expect(pub.statusCode).toBe(200);
    expect(pub.headers["access-control-allow-origin"]).toBe("https://filedn.com");
    expect(pub.headers["cache-control"]).toBe("public, max-age=60");
    const body = pub.json();
    expect(body).toMatchObject({ v: 1, rev: 1, projectName: "Project A", metric: "RAI" });
    expect(body.items).toHaveLength(2);
    expect(body.items[0]).toMatchObject({ id: "m1", species: "山羌", hasThumb: true });
    expect(body.items[0].downloadUrl).toMatch(/^https:\/\/u\.pcloud\.link\//);
    for (const secret of ["24.123456", "121.654321", "Asia/Taipei", w.depA.id, w.projectA.id, "a.mov", "originals/"]) {
      expect(pub.body).not.toContain(secret);
    }
    // and it is cacheable by ETag
    const again = await call("GET", `/public/reports/${token}`, undefined, undefined, { "if-none-match": String(pub.headers.etag) });
    expect(again.statusCode).toBe(304);
  });

  it("serves thumbnails from the database, in payload order", async () => {
    const id = await draft();
    await publish(id);
    const token = await tokenOf(id);
    const t1 = await call("GET", `/public/reports/${token}/thumb/1`);
    expect(t1.statusCode).toBe(200);
    expect(t1.headers["content-type"]).toBe("image/jpeg");
    expect(["thumb-a", "thumb-b"]).toContain(t1.body);
    expect((await call("GET", `/public/reports/${token}/thumb/2`)).statusCode).toBe(200);
    for (const n of ["0", "3", "x", "-1"]) expect((await call("GET", `/public/reports/${token}/thumb/${n}`)).statusCode).toBe(404);
  });

  it("freezes the page: edits show only after publishing again", async () => {
    const id = await draft();
    await publish(id);
    const token = await tokenOf(id);
    expect((await call("GET", `/api/reports/${id}/viewer`, c.editor)).json().upToDate).toBe(true);

    await call("PUT", `/api/reports/${id}/viewer`, c.editor, { markdown: "## 新版本\n\n::chart{key=species}" });
    expect((await call("GET", `/api/reports/${id}/viewer`, c.editor)).json().upToDate).toBe(false);
    expect((await call("GET", `/public/reports/${token}`)).json().markdown).not.toContain("新版本");

    const second = await publish(id);
    expect(second.json().state.rev).toBe(2);
    expect(await tokenOf(id)).toBe(token); // same address
    expect(linkCalls).toHaveLength(2); // links are kept, not made again
    expect((await call("GET", `/public/reports/${token}`)).json()).toMatchObject({ rev: 2, markdown: expect.stringContaining("新版本") });
    expect((await call("GET", `/api/reports/${id}/viewer`, c.editor)).json().upToDate).toBe(true);
  });

  it("unpublish: the address answers 404 at once and the original links are revoked", async () => {
    const id = await draft();
    await publish(id);
    const token = await tokenOf(id);
    const res = await call("POST", `/api/reports/${id}/viewer/unpublish`, c.admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().state.published).toBe(false);
    expect(revokeCalls).toHaveLength(2);
    expect((await call("GET", `/public/reports/${token}`)).statusCode).toBe(404);
    expect((await call("GET", `/public/reports/${token}/thumb/1`)).statusCode).toBe(404);
    expect((await call("POST", `/api/reports/${id}/viewer/unpublish`, c.admin)).statusCode).toBe(409);
    const row = await prisma.report.findUniqueOrThrow({ where: { id } });
    expect(row.publicPayload).toBeNull();
    expect(row.publicMediaIds).toEqual([]);
  });

  it("rotate: the old address stops, the new one works", async () => {
    const id = await draft();
    await publish(id);
    const old = await tokenOf(id);
    const res = await call("POST", `/api/reports/${id}/viewer/rotate`, c.admin);
    expect(res.statusCode).toBe(200);
    const fresh = await tokenOf(id);
    expect(fresh).not.toBe(old);
    expect((await call("GET", `/public/reports/${old}`)).statusCode).toBe(404);
    expect((await call("GET", `/public/reports/${fresh}`)).statusCode).toBe(200);
  });

  it("answers the same 404 for anything that is not a live token", async () => {
    const id = await draft();
    const res = await Promise.all(["short", "x".repeat(22), "a%2F..%2Fb", id].map((t) => call("GET", `/public/reports/${t}`)));
    expect(new Set(res.map((r) => r.statusCode + r.body))).toEqual(new Set(['404{"error":"not_found"}']));
  });

  it("does not offer an editing draft to the public, and shows no list", async () => {
    const id = await draft();
    await call("PUT", `/api/reports/${id}/viewer`, c.editor, { markdown: "## 草稿，還沒發佈" });
    expect((await call("GET", "/public/reports")).statusCode).toBe(404);
    expect((await call("GET", "/public/reports/")).statusCode).toBe(404);
  });

  it("checks who may do what", async () => {
    const id = await draft();
    expect((await publish(id, c.editor)).statusCode).toBe(403); // sharing needs ADMIN
    expect((await publish(id, c.outsider)).statusCode).toBe(404); // a stranger is not told it exists
    expect((await call("GET", `/api/reports/${id}/viewer`, c.viewer)).statusCode).toBe(403);
    expect((await call("PUT", `/api/reports/${id}/viewer`, c.outsider, { markdown: "x" })).statusCode).toBe(404);
    expect((await call("GET", `/api/reports/${id}/viewer`)).statusCode).toBe(401);
    // editing routes only from this machine
    const away = await app.inject({ method: "POST", url: `/api/reports/${id}/viewer/publish`, headers: { cookie: c.admin }, remoteAddress: "10.0.0.5" });
    expect(away.statusCode).toBe(403);
    expect(linkCalls).toEqual([]);
  });

  it("refuses to publish a deleted file and reports a pCloud failure without publishing", async () => {
    const id = await draft();
    failLink = true;
    const bad = await publish(id);
    expect(bad.statusCode).toBe(502);
    expect(await tokenOf(id).catch(() => null)).toBeNull();
    failLink = false;
    const item = await prisma.reportItem.findFirstOrThrow({ where: { reportId: id } });
    await prisma.media.update({ where: { id: item.mediaId }, data: { deletedAt: new Date() } });
    const gone = await publish(id);
    expect(gone.statusCode).toBe(422);
    expect(gone.json().error).toBe("deleted_media");
  });

  it("deleting a report that is on the website takes it down first", async () => {
    const id = await draft();
    await publish(id);
    const token = await tokenOf(id);
    const res = await app.inject({ method: "DELETE", url: `/api/reports/${id}`, headers: { cookie: c.admin } });
    expect(res.statusCode).toBe(200);
    expect(revokeCalls).toHaveLength(2);
    expect((await call("GET", `/public/reports/${token}`)).statusCode).toBe(404);
  });

  it("preview shows the draft payload, with thumbnails for the editor only", async () => {
    const id = await draft();
    const p = await call("GET", `/api/reports/${id}/viewer/preview`, c.editor);
    expect(p.statusCode).toBe(200);
    expect(p.json().payload.items).toHaveLength(2);
    expect(p.body).not.toContain("24.123456");
    expect((await call("GET", `/api/reports/${id}/viewer/thumb/1`, c.editor)).statusCode).toBe(200);
    expect((await call("GET", `/api/reports/${id}/viewer/thumb/1`)).statusCode).toBe(401);
  });

  describe("browser access", () => {
    it("answers the preflight (including the private-network question) for the viewer's origin only", async () => {
      const pre = await app.inject({
        method: "OPTIONS",
        url: "/public/reports/abcdefghijklmnopqrstuv",
        headers: { origin: "https://filedn.com", "access-control-request-method": "GET", "access-control-request-private-network": "true" },
      });
      expect(pre.statusCode).toBe(204);
      expect(pre.headers["access-control-allow-origin"]).toBe("https://filedn.com");
      expect(pre.headers["access-control-allow-private-network"]).toBe("true");
      const other = await app.inject({ method: "OPTIONS", url: "/public/reports/abcdefghijklmnopqrstuv", headers: { origin: "https://evil.example" } });
      expect(other.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("lets localhost pages in only when asked to", async () => {
      const id = await draft();
      await publish(id);
      const token = await tokenOf(id);
      const hdr = { origin: "http://localhost:5174" };
      expect((await call("GET", `/public/reports/${token}`, undefined, undefined, hdr)).headers["access-control-allow-origin"]).toBeUndefined();
      const dev = await build({ allowLocalhost: true });
      const res = await dev.inject({ method: "GET", url: `/public/reports/${token}`, headers: hdr });
      expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5174");
    });

    it("limits how often one address can ask", async () => {
      const limited = await build({ perMinute: 3 });
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await limited.inject({ method: "GET", url: "/public/reports/abcdefghijklmnopqrstuv" })).statusCode);
      expect(codes).toEqual([404, 404, 404, 429, 429]);
    });
  });
});
