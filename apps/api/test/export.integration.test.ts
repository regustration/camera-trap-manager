import { LocalStorage, parseCsv, validateCamtrapDp } from "@ctm/core";
import { strFromU8, unzipSync } from "fflate";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { rebuildEvents } from "../src/services/events.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("Camtrap DP export", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-export-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    const m = (name: string, iso: string, extra: object = {}) =>
      prisma.media.create({
        data: {
          ...plainMedia(w.depA.id, { pcloudPath: `originals/ab/${name}` }),
          originalFilename: name,
          takenAt: new Date(`2026-07-22T${iso}Z`),
          ...extra,
        },
      });
    await m("IMG_0001.MP4", "02:00:00", { mimeType: "video/mp4" });
    await m("IMG_0002.MP4", "02:00:20", { mimeType: "video/mp4" });
    await m("07220012.MOV", "05:00:00");
    await rebuildEvents(prisma, w.depA.id);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
  });

  const url = (kind: "check" | "zip") =>
    `/api/projects/${w.projectA.id}/export/camtrap-dp${kind === "check" ? "/check" : ".zip"}`;
  const post = (u: string, cookie: string | undefined, payload: object = {}) =>
    app.inject({ method: "POST", url: u, payload, headers: cookie ? { cookie } : {} });

  /** Give the deployment what Camtrap DP requires, and tag the first event. */
  async function complete() {
    await prisma.deployment.update({
      where: { id: w.depA.id },
      data: { latitude: 24.5, longitude: 121.2, locationName: "核心樣區", coordinateUncertainty: 50 },
    });
    const sp = await prisma.species.create({
      data: { projectId: w.projectA.id, commonName: "山羌", scientificName: "Muntiacus reevesi" },
    });
    const first = await prisma.event.findFirstOrThrow({ where: { deploymentId: w.depA.id }, orderBy: { startAt: "asc" } });
    await prisma.observation.create({
      data: { eventId: first.id, speciesId: sp.id, observationType: "animal", count: 2, lifeStage: "adult", sex: "female", createdById: w.editor.id },
    });
  }

  it("is available to viewers, and to nobody else", async () => {
    expect((await post(url("check"), undefined)).statusCode).toBe(401);
    expect((await post(url("check"), c.outsider)).statusCode).toBe(404);
    expect((await post(url("zip"), c.outsider)).statusCode).toBe(404);
    expect((await post(url("check"), c.viewer)).statusCode).toBe(200);
  });

  it("explains what is missing before anything is downloaded", async () => {
    const res = (await post(url("check"), c.viewer)).json();
    expect(res.ok).toBe(false);
    expect(res.counts).toMatchObject({ deployments: 1, media: 3, events: 2 });
    expect(res.issues.some((i: { level: string; message: string }) => i.level === "error" && i.message.includes("座標"))).toBe(true);

    const refused = await post(url("zip"), c.viewer);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error).toBe("invalid_package");
    expect(refused.headers["content-type"]).toMatch(/json/);
  });

  it("a complete project exports a zip that passes the official schemas", async () => {
    await complete();
    const check = (await post(url("check"), c.viewer)).json();
    expect(check.ok).toBe(true);
    expect(check.issues.filter((i: { level: string }) => i.level === "error")).toEqual([]);

    const res = await post(url("zip"), c.viewer);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(String(res.headers["content-disposition"])).toMatch(/filename\*=UTF-8''Project-A-camtrap-dp\.zip/);

    const files = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(res.rawPayload))).map(([n, b]) => [n, strFromU8(b)]));
    expect(Object.keys(files).sort()).toEqual(["datapackage.json", "deployments.csv", "media.csv", "observations.csv"]);
    expect(validateCamtrapDp(files).filter((i) => i.level === "error")).toEqual([]);

    const dep = parseCsv(files["deployments.csv"]!).rows[0]!;
    expect(dep).toMatchObject({ deploymentID: w.depA.id, latitude: "24.5", locationName: "核心樣區", cameraID: "cam-a", cameraModel: "BUSHNELL" });
    expect(dep.deploymentStart).toBe("2026-07-01T08:00:00+08:00");

    const media = parseCsv(files["media.csv"]!).rows;
    expect(media.map((m) => m.fileName)).toEqual(["IMG_0001.MP4", "IMG_0002.MP4", "07220012.MOV"]);
    expect(media[0]).toMatchObject({ timestamp: "2026-07-22T10:00:00+08:00", fileMediatype: "video/mp4", filePublic: "false" });
    expect(media[2]!.fileMediatype).toBe("video/quicktime");

    const obs = parseCsv(files["observations.csv"]!).rows;
    expect(obs.map((o) => o.observationType)).toEqual(["animal", "unclassified"]);
    expect(obs[0]).toMatchObject({ scientificName: "Muntiacus reevesi", count: "2", lifeStage: "adult", sex: "female", classifiedBy: "editor" });

    const pkg = JSON.parse(files["datapackage.json"]!);
    expect(pkg.title).toBe("Project A");
    expect(pkg.taxonomic).toEqual([{ scientificName: "Muntiacus reevesi" }]);
    expect(pkg.contributors).toEqual([{ title: "viewer", role: "contact" }]); // the exporting user
    expect(pkg.licenses).toBeUndefined();

    expect(await prisma.auditLog.count({ where: { action: "export.camtrap_dp" } })).toBe(1);
  });

  describe("taxonomic section", () => {
    const exportPkg = async () => {
      const res = await post(url("zip"), c.viewer);
      expect(res.statusCode).toBe(200);
      const files = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(res.rawPayload))).map(([n, b]) => [n, strFromU8(b)]));
      expect(validateCamtrapDp(files).filter((i) => i.level === "error")).toEqual([]); // still valid against the official schema
      return JSON.parse(files["datapackage.json"]!) as { taxonomic: Array<Record<string, unknown>> };
    };
    const link = async (data: { taicolId: string | null; gbifKey: number | null }) => {
      await prisma.species.updateMany({ where: { projectId: w.projectA.id, commonName: "山羌" }, data });
    };
    const catalog = (taicolId: string) =>
      prisma.taxonCatalog.create({
        data: {
          taicolId, rank: "Species", scientificName: "Muntiacus reevesi", commonNameZh: "山羌", aliases: [], className: "Mammalia",
          orderName: "Artiodactyla", familyName: "Cervidae", searchKey: "山羌|muntiacus reevesi",
        },
      });

    it("a species linked to the list carries its GBIF page, rank, classification and Chinese name", async () => {
      await complete();
      await catalog("t0096460");
      await link({ taicolId: "t0096460", gbifKey: 2440946 });
      expect((await exportPkg()).taxonomic).toEqual([
        {
          scientificName: "Muntiacus reevesi",
          taxonID: "https://www.gbif.org/species/2440946",
          taxonRank: "species",
          kingdom: "Animalia",
          phylum: "Chordata",
          class: "Mammalia",
          order: "Artiodactyla",
          family: "Cervidae",
          genus: "Muntiacus",
          vernacularNames: { zho: "山羌" },
        },
      ]);
    });

    it("without a GBIF key the TaiCOL page identifies the taxon, and the check says so", async () => {
      await complete();
      await catalog("t0096460");
      await link({ taicolId: "t0096460", gbifKey: null });
      expect((await exportPkg()).taxonomic[0]).toMatchObject({ taxonID: "https://taicol.tw/taxon/t0096460", class: "Mammalia" });
      const issues = (await post(url("check"), c.viewer)).json().issues as Array<{ level: string; message: string }>;
      expect(issues.some((i) => i.level === "warning" && i.message.includes("TaiCOL"))).toBe(true);
    });

    it("a species added by hand stays a bare scientific name, with a hint to link it", async () => {
      await complete();
      expect((await exportPkg()).taxonomic).toEqual([{ scientificName: "Muntiacus reevesi" }]);
      const issues = (await post(url("check"), c.viewer)).json().issues as Array<{ level: string; message: string }>;
      expect(issues.some((i) => i.level === "warning" && i.message.includes("對應名錄"))).toBe(true);
    });

    it("a GBIF key set by hand (no list entry) still gives a taxonID", async () => {
      await complete();
      await link({ taicolId: null, gbifKey: 6163899 });
      expect((await exportPkg()).taxonomic).toEqual([{ scientificName: "Muntiacus reevesi", taxonID: "https://www.gbif.org/species/6163899" }]);
    });
  });

  it("honours the user's options: title, contributors, licenses, no unclassified rows", async () => {
    await complete();
    const res = await post(url("zip"), c.viewer, {
      title: "山區調查",
      contributors: [{ title: "王小明", role: "principalInvestigator", organization: "某研究所" }],
      samplingDesign: "targeted",
      licenses: [
        { scope: "data", name: "CC-BY-4.0" },
        { scope: "media", name: "CC-BY-NC-4.0" },
      ],
      includeUnclassified: false,
    });
    expect(res.statusCode).toBe(200);
    const files = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(res.rawPayload))).map(([n, b]) => [n, strFromU8(b)]));
    expect(validateCamtrapDp(files).filter((i) => i.level === "error")).toEqual([]);
    const pkg = JSON.parse(files["datapackage.json"]!);
    expect(pkg.project).toMatchObject({ title: "山區調查", samplingDesign: "targeted" });
    expect(pkg.contributors[0]).toMatchObject({ title: "王小明", organization: "某研究所" });
    expect(pkg.licenses).toHaveLength(2);
    expect(parseCsv(files["observations.csv"]!).rows).toHaveLength(1);
  });

  it("flags timestampIssues when the deployment has a suspect or corrected clock", async () => {
    await complete();
    await prisma.media.updateMany({ where: { originalFilename: "07220012.MOV" }, data: { timeStatus: "SUSPECT" } });
    const files = Object.fromEntries(
      Object.entries(unzipSync(new Uint8Array((await post(url("zip"), c.viewer)).rawPayload))).map(([n, b]) => [n, strFromU8(b)]),
    );
    expect(parseCsv(files["deployments.csv"]!).rows[0]!.timestampIssues).toBe("true");
  });

  it("only exports deployments of this project, even if the client asks for others", async () => {
    await complete();
    const res = (await post(url("check"), c.viewer, { deploymentIds: [w.depB.id] })).json();
    expect(res.counts.deployments).toBe(0);
    expect(res.counts.media).toBe(0);
  });

  it("rejects malformed options", async () => {
    expect((await post(url("check"), c.viewer, { samplingDesign: "whenever" })).statusCode).toBe(400);
    expect((await post(url("check"), c.viewer, { deploymentIds: ["not-a-uuid"] })).statusCode).toBe(400);
  });

  it("leaves out media that was removed, and events without media", async () => {
    await complete();
    await prisma.media.updateMany({ where: { originalFilename: "07220012.MOV" }, data: { deletedAt: new Date() } });
    const res = (await post(url("check"), c.viewer)).json();
    expect(res.counts).toMatchObject({ media: 2, events: 1 });
  });
});
