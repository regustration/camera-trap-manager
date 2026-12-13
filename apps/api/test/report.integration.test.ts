import { LocalStorage } from "@ctm/core";
import { NotionPublisher, type NotionRequest } from "@ctm/services";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import type { ShareProvider } from "../src/services/report-share.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("report", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "outsider", string>;
  let notionCalls: NotionRequest[];
  let linkCalls: string[];
  let failLinkFor: string | null;
  let sp: { deer: string; boar: string };
  const media: Record<string, string> = {};

  const fakeNotion = () =>
    new NotionPublisher(
      async (req) => {
        notionCalls.push(req);
        if (req.path === "/v1/file_uploads") return { id: `up-${notionCalls.length}` };
        if (req.path === "/v1/pages") return { id: "page-1", url: "https://notion.so/page-1" };
        return {};
      },
      { token: "t", parentPageId: "p" },
    );
  const fakeShare: ShareProvider = {
    async link(m) {
      linkCalls.push(m.id);
      if (m.id === failLinkFor) throw new Error("pcloud down");
      return { linkId: linkCalls.length, url: `https://u.pcloud.link/${m.id}` };
    },
    async revoke() {},
  };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-report-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  const build = (reports?: Parameters<typeof buildApp>[0] extends infer D ? (D extends { reports?: infer R } ? R : never) : never) =>
    buildApp({ prisma, storage: new LocalStorage(root), reports });

  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    notionCalls = [];
    linkCalls = [];
    failLinkFor = null;
    app = await build({ notion: fakeNotion(), share: fakeShare });
    c = { admin: await login(app, "admin@example.com"), editor: await login(app, "editor@example.com"), outsider: await login(app, "outsider@example.com") };
    const deer = await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌" } });
    const boar = await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山豬" } });
    sp = { deer: deer.id, boar: boar.id };
    // deer: ratings 3,3,2,1 + one unrated; boar: one rated 1
    const specs: Array<[string, string, number | null]> = [
      ["d5", sp.deer, 3],
      ["d4", sp.deer, 3],
      ["d3", sp.deer, 2],
      ["d2", sp.deer, 1],
      ["dn", sp.deer, null],
      ["b1", sp.boar, 1],
    ];
    for (const [i, [name, speciesId, rating]] of specs.entries()) {
      const at = new Date(`2026-07-22T1${i}:00:00Z`);
      const ev = await prisma.event.create({ data: { deploymentId: w.depA.id, startAt: at, endAt: new Date(at.getTime() + 60_000) } });
      const m = await prisma.media.create({
        data: { ...plainMedia(w.depA.id, { sha256: `sha-${name}`, pcloudPath: `originals/${name}.mov` }), originalFilename: `${name}.mov`, takenAt: at, cameraTimeRaw: at, eventId: ev.id, rating },
      });
      media[name] = m.id;
      await prisma.observation.create({ data: { eventId: ev.id, speciesId, observationType: "animal" } });
      if (name !== "d3") await prisma.mediaThumbnail.create({ data: { mediaId: m.id, bytes: Buffer.from("jpg") } });
    }
  });

  const post = (url: string, cookie: string, payload?: object, remoteAddress?: string) =>
    app.inject({ method: "POST", url, headers: { cookie }, payload, remoteAddress });
  const draft = async () => {
    const res = await post(`/api/projects/${w.projectA.id}/reports`, c.editor, {});
    expect(res.statusCode).toBe(201);
    return res.json().id as string;
  };
  const get = (id: string, cookie = c.editor) => app.inject({ method: "GET", url: `/api/reports/${id}`, headers: { cookie } });

  it("drafts the best 3 rated files per species and skips unrated ones", async () => {
    const id = await draft();
    const r = (await get(id)).json();
    expect(r.status).toBe("DRAFT");
    expect(r.items.map((i: { filename: string }) => i.filename).sort()).toEqual(["b1.mov", "d3.mov", "d4.mov", "d5.mov"]);
    expect(r.bodyText).toContain("Project A");
    expect(r.charts).toHaveLength(8);
    expect(r.chartKeys).toEqual(["overview", "species", "deployments", "monthly", "trend", "hourly", "accumulation", "effort", "speciesTable"]);
    expect(r.metric).toBe("RAI");
  });

  it("lets the person choose which charts the report has, at creation and later", async () => {
    const created = await post(`/api/projects/${w.projectA.id}/reports`, c.editor, { charts: ["hourly", "species"] });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    let r = (await get(id)).json();
    expect(r.chartKeys).toEqual(["species", "hourly"]);
    expect(r.charts.map((x: { key: string }) => x.key)).toEqual(["species", "hourly"]);
    expect(r.speciesTable).toEqual([]);
    const patch = await app.inject({ method: "PATCH", url: `/api/reports/${id}`, headers: { cookie: c.editor }, payload: { charts: ["speciesTable"] } });
    expect(patch.statusCode).toBe(200);
    r = (await get(id)).json();
    expect(r.charts).toEqual([]);
    expect(r.speciesTable.length).toBeGreaterThan(0);
    const bad = await post(`/api/projects/${w.projectA.id}/reports`, c.editor, { charts: ["nope"] });
    expect(bad.statusCode).toBe(400);
  });

  it("uses OI and its own independence gap when asked, and the metric can be changed later", async () => {
    const created = await post(`/api/projects/${w.projectA.id}/reports`, c.editor, { metric: "OI", gap: 60, charts: ["deployments", "speciesTable"] });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    let r = (await get(id)).json();
    expect(r.metric).toBe("OI");
    expect(r.independenceMin).toBe(60);
    expect(r.bodyText).toContain("OI");
    expect(r.charts.map((x: { key: string }) => x.key)).toEqual(["deployments"]);
    expect(r.charts[0].svg).toContain("OI（次/1000小時）");
    const patch = await app.inject({ method: "PATCH", url: `/api/reports/${id}`, headers: { cookie: c.editor }, payload: { metric: "RAI" } });
    expect(patch.statusCode).toBe(200);
    r = (await get(id)).json();
    expect(r.metric).toBe("RAI");
    expect(r.charts[0].svg).toContain("RAI（次/100台日）");
    const bad = await post(`/api/projects/${w.projectA.id}/reports`, c.editor, { metric: "XYZ" });
    expect(bad.statusCode).toBe(400);
  });

  it("lets an editor change the text and the featured list, but only with this project's files", async () => {
    const id = await draft();
    const patch = await app.inject({ method: "PATCH", url: `/api/reports/${id}`, headers: { cookie: c.editor }, payload: { bodyText: "我的內文" } });
    expect(patch.statusCode).toBe(200);
    const put = await app.inject({
      method: "PUT",
      url: `/api/reports/${id}/items`,
      headers: { cookie: c.editor },
      payload: { items: [{ mediaId: media.d2, speciesId: sp.deer }] },
    });
    expect(put.statusCode).toBe(200);
    const r = (await get(id)).json();
    expect(r.bodyText).toBe("我的內文");
    expect(r.items).toHaveLength(1);
    const other = await prisma.media.create({ data: { ...plainMedia(w.depB.id), originalFilename: "o.mov" } });
    const bad = await app.inject({ method: "PUT", url: `/api/reports/${id}/items`, headers: { cookie: c.editor }, payload: { items: [{ mediaId: other.id, speciesId: null }] } });
    expect(bad.statusCode).toBe(422);
  });

  it("publishes: links the originals, uploads thumbnails and charts, creates the Notion page", async () => {
    const id = await draft();
    const res = await post(`/api/reports/${id}/publish`, c.admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().notionUrl).toBe("https://notion.so/page-1");
    expect(linkCalls).toHaveLength(4);
    const r = (await get(id)).json();
    expect(r.status).toBe("PUBLISHED");
    expect(r.editable).toBe(false);
    const page = notionCalls.find((x) => x.path === "/v1/pages")!;
    const json = JSON.stringify(page.json);
    expect(json).toContain(`https://u.pcloud.link/${media.d5}`);
    // 8 charts + 3 thumbnails (d3 has none)
    expect(notionCalls.filter((x) => x.path === "/v1/file_uploads")).toHaveLength(11);
    expect(await prisma.auditLog.count({ where: { action: "report.publish" } })).toBe(1);
    // Published reports are frozen and cannot be published twice.
    expect((await post(`/api/reports/${id}/publish`, c.admin)).statusCode).toBe(409);
  });

  it("marks a failed publish and resumes without relinking finished files", async () => {
    const id = await draft();
    const first = (await get(id)).json().items[0].mediaId as string;
    const order = (await prisma.reportItem.findMany({ where: { reportId: id }, orderBy: { sortOrder: "asc" } })).map((i) => i.mediaId);
    failLinkFor = order[2]!;
    const bad = await post(`/api/reports/${id}/publish`, c.admin);
    expect(bad.statusCode).toBe(502);
    expect((await get(id)).json().status).toBe("FAILED");
    expect(first).toBe(order[0]);
    failLinkFor = null;
    linkCalls = [];
    const ok = await post(`/api/reports/${id}/publish`, c.admin);
    expect(ok.statusCode).toBe(200);
    expect(linkCalls).toHaveLength(2); // only the two that had no link yet
  });

  it("needs ADMIN to publish, hides the project from outsiders, and answers 503 when not configured", async () => {
    const id = await draft();
    expect((await post(`/api/reports/${id}/publish`, c.editor)).statusCode).toBe(403);
    expect((await get(id, c.outsider)).statusCode).toBe(404);
    const bare = await build({ notion: null, share: null });
    const cookie = await login(bare, "admin@example.com");
    const res = await bare.inject({ method: "POST", url: `/api/reports/${id}/publish`, headers: { cookie } });
    expect(res.statusCode).toBe(503);
    expect((await prisma.report.findUniqueOrThrow({ where: { id } })).status).toBe("DRAFT");
  });

  it("is local only: 403 from another address, no routes at all without report deps", async () => {
    const remote = await post(`/api/projects/${w.projectA.id}/reports`, c.editor, {}, "10.0.0.5");
    expect(remote.statusCode).toBe(403);
    const plain = await build(undefined);
    const cookie = await login(plain, "editor@example.com");
    const res = await plain.inject({ method: "POST", url: `/api/projects/${w.projectA.id}/reports`, headers: { cookie }, payload: {} });
    expect(res.statusCode).toBe(404);
  });

  it("revokes the links on unshare", async () => {
    const id = await draft();
    await post(`/api/reports/${id}/publish`, c.admin);
    const res = await post(`/api/reports/${id}/unshare`, c.admin);
    expect(res.json().revoked).toBe(4);
    expect(await prisma.reportItem.count({ where: { reportId: id, shareUrl: { not: null } } })).toBe(0);
  });
});
