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
  let revokeCalls: number[];
  let failRevoke: boolean;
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
    async revoke(linkId) {
      if (failRevoke) throw new Error("pcloud down");
      revokeCalls.push(linkId);
    },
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
    revokeCalls = [];
    failRevoke = false;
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
  const del = (id: string, cookie: string) => app.inject({ method: "DELETE", url: `/api/reports/${id}`, headers: { cookie } });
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

  it("lists the actual reporting period without sending private draft content or snapshots", async () => {
    const url = `/api/projects/${w.projectA.id}/reports`;
    const created = await post(url, c.editor, { from: "2026-07-01", to: "2026-07-31" });
    const response = await app.inject({ method: "GET", url, headers: { cookie: c.editor } });
    const [row] = response.json().reports;
    expect(row).toMatchObject({ id: created.json().id, periodFrom: "2026-07-01", periodTo: "2026-07-31" });
    expect(row).not.toHaveProperty("bodyText");
    expect(row).not.toHaveProperty("snapshot");
  });

  it("previews unselected charts on a draft and only includes saved choices in the published report", async () => {
    const created = await post(`/api/projects/${w.projectA.id}/reports`, c.editor, { charts: [] });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const url = `/api/reports/${id}`;
    const browse = () => app.inject({ method: "GET", url: `${url}?includeUnselectedCharts=1`, headers: { cookie: c.editor } });
    const excluded = (await browse()).json();
    expect(excluded.chartKeys).toEqual([]);
    expect(excluded.charts).toHaveLength(8);
    expect(excluded.speciesTable.length).toBeGreaterThan(0);
    expect((await get(id)).json()).toMatchObject({ chartKeys: [], charts: [], speciesTable: [] });

    const patch = await app.inject({ method: "PATCH", url, headers: { cookie: c.editor }, payload: { charts: ["monthly"] } });
    expect(patch.json().chartKeys).toEqual(["monthly"]);
    const included = (await get(id)).json();
    expect(included.charts).toEqual(excluded.charts.filter((chart: { key: string }) => chart.key === "monthly"));
    expect((await post(`${url}/publish`, c.admin)).statusCode).toBe(200);
    expect((await browse()).json()).toMatchObject({ chartKeys: ["monthly"], charts: included.charts, speciesTable: [] });
    // Three thumbnails and one chart; none of the unselected preview charts are uploaded.
    expect(notionCalls.filter((call) => call.path === "/v1/file_uploads")).toHaveLength(4);
  });

  it("uses OI and its own independence gap when asked, and the metric can be changed later", async () => {
    const created = await post(`/api/projects/${w.projectA.id}/reports`, c.editor, { metric: "OI", gap: 60, charts: ["deployments", "speciesTable"] });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    let r = (await get(id)).json();
    expect(r.metric).toBe("OI");
    expect(r.independenceMin).toBe(60);
    expect(r.bodyText).toContain("OI");
    expect(r.needsReview).toBe(false);
    const snapshotAt = r.snapshotAt;
    expect(r.charts.map((x: { key: string }) => x.key)).toEqual(["deployments"]);
    expect(r.charts[0].svg).toContain("OI（次/1000小時）");
    const patch = await app.inject({ method: "PATCH", url: `/api/reports/${id}`, headers: { cookie: c.editor }, payload: { metric: "RAI" } });
    expect(patch.statusCode).toBe(200);
    r = (await get(id)).json();
    expect(r.metric).toBe("RAI");
    expect(r.needsReview).toBe(true);
    await app.inject({ method: "PATCH", url: `/api/reports/${id}`, headers: { cookie: c.editor }, payload: { reviewed: true } });
    expect((await get(id)).json()).toMatchObject({ needsReview: false, snapshotAt, bodyText: r.bodyText });
    expect(r.charts[0].svg).toContain("RAI（次/100台日）");
    const bad = await post(`/api/projects/${w.projectA.id}/reports`, c.editor, { metric: "XYZ" });
    expect(bad.statusCode).toBe(400);
  });

  it("re-runs the statistics on demand, keeping the edited text unless a new one is asked for", async () => {
    const id = await draft();
    await app.inject({ method: "PATCH", url: `/api/reports/${id}`, headers: { cookie: c.editor }, payload: { bodyText: "我的內文" } });
    const before = (await get(id)).json();
    // data that arrives after the draft was made: a new tagged event
    const at = new Date("2026-07-23T10:00:00Z");
    const ev = await prisma.event.create({ data: { deploymentId: w.depA.id, startAt: at, endAt: new Date(at.getTime() + 60_000) } });
    await prisma.media.create({
      data: { ...plainMedia(w.depA.id, { sha256: "sha-late", pcloudPath: "originals/late.mov" }), originalFilename: "late.mov", takenAt: at, cameraTimeRaw: at, eventId: ev.id },
    });
    await prisma.observation.create({ data: { eventId: ev.id, speciesId: sp.boar, observationType: "animal" } });
    expect((await get(id)).json().summary).toEqual(before.summary); // a snapshot: nothing moved yet

    expect((await post(`/api/reports/${id}/refresh`, c.editor, {})).statusCode).toBe(200);
    const kept = (await get(id)).json();
    expect(kept.summary).not.toEqual(before.summary);
    expect(kept.bodyText).toBe("我的內文");
    expect(kept.needsReview).toBe(true);
    expect(Date.parse(kept.snapshotAt)).toBeGreaterThan(Date.parse(before.snapshotAt));
    expect(kept.independenceMin).toBe(before.independenceMin);
    expect(kept.items).toHaveLength(before.items.length);

    expect((await post(`/api/reports/${id}/refresh`, c.editor, { regenerateText: true })).statusCode).toBe(200);
    expect((await get(id)).json().bodyText).toContain("Project A");
    expect((await get(id)).json().needsReview).toBe(false);

    expect((await post(`/api/reports/${id}/refresh`, c.outsider, {})).statusCode).toBeGreaterThanOrEqual(403);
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

  it("offers rated files with no animal as the category 其他, never picks them by itself, and accepts them", async () => {
    const mk = async (name: string, type: string | null) => {
      const at = new Date("2026-07-25T10:00:00Z");
      const ev = await prisma.event.create({ data: { deploymentId: w.depA.id, startAt: at, endAt: new Date(at.getTime() + 60_000) } });
      const m = await prisma.media.create({
        data: { ...plainMedia(w.depA.id, { sha256: `sha-${name}`, pcloudPath: `originals/${name}.mov` }), originalFilename: `${name}.mov`, takenAt: at, cameraTimeRaw: at, eventId: ev.id, rating: 3 },
      });
      if (type) await prisma.observation.create({ data: { eventId: ev.id, observationType: type } });
      return m.id;
    };
    const human = await mk("person", "human");
    const bare = await mk("untagged", null);
    const id = await draft();
    // the first draft stays animals only
    expect((await get(id)).json().items.map((i: { mediaId: string }) => i.mediaId)).not.toContain(human);

    const cands = (await app.inject({ method: "GET", url: `/api/reports/${id}/candidates`, headers: { cookie: c.editor } })).json().candidates as Array<{ mediaId: string; speciesId: string | null; speciesName: string }>;
    expect(cands.find((x) => x.mediaId === human)).toMatchObject({ speciesId: null, speciesName: "其他" });
    expect(cands.find((x) => x.mediaId === bare)).toMatchObject({ speciesId: null, speciesName: "其他" });

    // files already in the report come too, flagged, once each; the species filter counts them
    expect(cands.find((x) => x.mediaId === media.d5)).toMatchObject({ featured: true, speciesName: "山羌" });
    expect(cands.find((x) => x.mediaId === human)).toMatchObject({ featured: false });
    expect(cands.filter((x) => x.mediaId === media.d5)).toHaveLength(1);
    // the species filter lists every species with rated files, and narrows the list to one of them
    const filtered = (await app.inject({ method: "GET", url: `/api/reports/${id}/candidates?species=other`, headers: { cookie: c.editor } })).json();
    expect(filtered.candidates.map((x: { mediaId: string }) => x.mediaId).sort()).toEqual([bare, human].sort());
    expect(filtered.filters).toEqual(expect.arrayContaining([{ key: "other", name: "其他", count: 2 }, { key: sp.deer, name: "山羌", count: 4 }, { key: sp.boar, name: "山豬", count: 1 }]));
    const deerOnly = (await app.inject({ method: "GET", url: `/api/reports/${id}/candidates?species=${sp.deer}`, headers: { cookie: c.editor } })).json();
    expect(deerOnly.candidates).toHaveLength(4);
    expect(new Set(deerOnly.candidates.map((x: { speciesName: string }) => x.speciesName))).toEqual(new Set(["山羌"]));

    const put = await app.inject({ method: "PUT", url: `/api/reports/${id}/items`, headers: { cookie: c.editor }, payload: { items: [{ mediaId: human, speciesId: null }, { mediaId: media.d2, speciesId: sp.deer }] } });
    expect(put.statusCode).toBe(200);
    const items = (await get(id)).json().items as Array<{ mediaId: string; speciesName: string }>;
    expect(items.map((i) => [i.mediaId, i.speciesName])).toEqual([[human, "其他"], [media.d2, "山羌"]]);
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

  it("deletes a draft with its featured list; an outsider cannot", async () => {
    const id = await draft();
    expect((await del(id, c.outsider)).statusCode).toBe(404);
    expect((await del(id, c.editor)).statusCode).toBe(200);
    expect(await prisma.report.count({ where: { id } })).toBe(0);
    expect(await prisma.reportItem.count({ where: { reportId: id } })).toBe(0);
    expect((await get(id)).statusCode).toBe(404);
    expect(await prisma.auditLog.count({ where: { action: "report.delete", entityId: id } })).toBe(1);
    expect(notionCalls.filter((r) => r.method === "PATCH")).toHaveLength(0);
  });

  it("deleting a published report takes it back first: links revoked, Notion page trashed, ADMIN only", async () => {
    const id = await draft();
    await post(`/api/reports/${id}/publish`, c.admin);
    expect((await del(id, c.editor)).statusCode).toBe(403);
    expect(await prisma.report.count({ where: { id } })).toBe(1);
    expect((await del(id, c.admin)).statusCode).toBe(200);
    expect(revokeCalls).toHaveLength(4);
    expect(notionCalls.find((r) => r.method === "PATCH" && r.path === "/v1/pages/page-1")?.json).toEqual({ in_trash: true });
    expect(await prisma.report.count({ where: { id } })).toBe(0);
  });

  it("keeps the report when taking it back fails, so the delete can be retried", async () => {
    const id = await draft();
    await post(`/api/reports/${id}/publish`, c.admin);
    failRevoke = true;
    expect((await del(id, c.admin)).statusCode).toBe(502);
    expect(await prisma.report.count({ where: { id } })).toBe(1);
    expect(notionCalls.some((r) => r.method === "PATCH" && r.path === "/v1/pages/page-1")).toBe(false);
    failRevoke = false;
    expect((await del(id, c.admin)).statusCode).toBe(200);
    expect(await prisma.report.count({ where: { id } })).toBe(0);
  });

  it("deletes a failed publish that already shared files, revoking them (ADMIN only)", async () => {
    const id = await draft();
    const order = (await prisma.reportItem.findMany({ where: { reportId: id }, orderBy: { sortOrder: "asc" } })).map((i) => i.mediaId);
    failLinkFor = order[2]!;
    await post(`/api/reports/${id}/publish`, c.admin);
    expect((await prisma.report.findUniqueOrThrow({ where: { id } })).status).toBe("FAILED");
    expect((await del(id, c.editor)).statusCode).toBe(403);
    expect((await del(id, c.admin)).statusCode).toBe(200);
    expect(revokeCalls).toHaveLength(2);
    expect(await prisma.report.count({ where: { id } })).toBe(0);
  });

  it("unshare revokes the links, trashes the Notion page and returns a draft that can be published again", async () => {
    const id = await draft();
    await post(`/api/reports/${id}/publish`, c.admin);
    const res = await post(`/api/reports/${id}/unshare`, c.admin);
    expect(res.json()).toMatchObject({ revoked: 4, notionTrashed: true, status: "DRAFT" });
    expect(notionCalls.find((r) => r.method === "PATCH" && r.path === "/v1/pages/page-1")?.json).toEqual({ in_trash: true });
    expect(await prisma.reportItem.count({ where: { reportId: id, OR: [{ shareUrl: { not: null } }, { notionUploadId: { not: null } }] } })).toBe(0);
    expect((await get(id)).json()).toMatchObject({ status: "DRAFT", editable: true, notionUrl: null });
    linkCalls = [];
    expect((await post(`/api/reports/${id}/publish`, c.admin)).statusCode).toBe(200);
    expect(linkCalls).toHaveLength(4); // a new publish starts over
  });
});
