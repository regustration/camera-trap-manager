import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("project statistics", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"viewer" | "outsider", string>;
  let nyDeployment: string;
  let deer: string;
  let boar: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-stats-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  /**
   * depA (Taipei, 2026-07-01 .. 2026-07-11 = 10 camera-days, coordinates set):
   *   deer 07-02 10:00Z, 10:10Z (same visit), 10:50Z (a new visit)   boar 07-03 02:00Z   human 07-04
   * a New York deployment (2026-07-01 .. 2026-07-06 = 5 camera-days): deer 07-02 16:00Z
   */
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = { viewer: await login(app, "viewer@example.com"), outsider: await login(app, "outsider@example.com") };

    await prisma.deployment.update({
      where: { id: w.depA.id },
      data: { latitude: 24.1, longitude: 121.2, locationName: "A 樣區", deploymentEnd: new Date("2026-07-11T00:00:00Z") },
    });
    const cam = await prisma.camera.create({ data: { projectId: w.projectA.id, name: "cam-ny", brand: "BUSHNELL" } });
    nyDeployment = (
      await prisma.deployment.create({
        data: {
          projectId: w.projectA.id,
          cameraId: cam.id,
          timezone: "America/New_York",
          deploymentStart: new Date("2026-07-01T00:00:00Z"),
          deploymentEnd: new Date("2026-07-06T00:00:00Z"),
        },
      })
    ).id;
    deer = (await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌", scientificName: "Muntiacus reevesi" } })).id;
    boar = (await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "野豬" } })).id;

    const event = async (deploymentId: string, at: string, type: string, speciesId?: string, count?: number) => {
      const start = new Date(at);
      const e = await prisma.event.create({ data: { deploymentId, startAt: start, endAt: new Date(start.getTime() + 60_000) } });
      await prisma.observation.create({ data: { eventId: e.id, observationType: type, speciesId: speciesId ?? null, count: count ?? null } });
    };
    await event(w.depA.id, "2026-07-02T10:00:00Z", "animal", deer, 2);
    await event(w.depA.id, "2026-07-02T10:10:00Z", "animal", deer);
    await event(w.depA.id, "2026-07-02T10:50:00Z", "animal", deer);
    await event(w.depA.id, "2026-07-03T02:00:00Z", "animal", boar);
    await event(w.depA.id, "2026-07-04T02:00:00Z", "human");
    await event(nyDeployment, "2026-07-02T16:00:00Z", "animal", deer);
    // another project: must never be counted
    await event(w.depB.id, "2026-07-02T10:00:00Z", "animal");

    for (const [dep, at] of [[w.depA.id, "2026-07-02T10:00:00Z"], [w.depA.id, "2026-07-02T10:10:00Z"], [w.depA.id, "2026-07-20T10:00:00Z"], [nyDeployment, "2026-07-02T16:00:00Z"]] as const) {
      await prisma.media.create({ data: { ...plainMedia(dep), takenAt: new Date(at), cameraTimeRaw: new Date(at) } });
    }
    await prisma.media.create({ data: { ...plainMedia(w.depA.id), takenAt: new Date("2026-07-02T10:30:00Z"), deletedAt: new Date() } }); // deleted: never counted
  });

  const stats = (params: Record<string, string | number> = {}, cookie = c.viewer, project = () => w.projectA.id) =>
    app.inject({ url: `/api/projects/${project()}/stats?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`, headers: { cookie } });

  describe("access", () => {
    it("needs login, hides the project from non-members, lets a viewer read", async () => {
      expect((await app.inject({ url: `/api/projects/${w.projectA.id}/stats` })).statusCode).toBe(401);
      expect((await stats({}, c.outsider)).statusCode).toBe(404);
      expect((await stats()).statusCode).toBe(200);
    });
    it("never counts another project's events or deployments", async () => {
      const s = (await stats()).json();
      expect(s.summary.deployments).toBe(2);
      expect(s.summary.events).toBe(6);
    });
  });

  describe("numbers", () => {
    it("summary: effort, files, events, detections and RAI", async () => {
      const s = (await stats()).json();
      expect(s.summary).toMatchObject({
        deployments: 2,
        cameraDays: 15, // 10 + 5
        files: 4, // the deleted file is not counted
        events: 6,
        taggedEvents: 6,
        humanEvents: 1,
        detections: 4, // deer x2 (one merged), boar, deer at the New York camera
        speciesCount: 2,
      });
      expect(s.summary.rai).toBe(26.7); // 4 / 15 x 100
    });

    it("per species: events vs independent detections, individuals, sites, first and last seen", async () => {
      const s = (await stats()).json();
      const d = s.species.find((x: { name: string }) => x.name === "山羌");
      expect(d).toMatchObject({ scientificName: "Muntiacus reevesi", events: 4, detections: 3, individuals: 5, deployments: 2 });
      expect(d.firstSeen).toBe("2026-07-02T10:00:00.000Z");
      expect(d.lastSeen).toBe("2026-07-02T16:00:00.000Z");
      expect(d.hourly).toHaveLength(24);
      expect(s.species.map((x: { name: string }) => x.name)).toEqual(["山羌", "野豬"]); // most detections first
    });

    it("per deployment: coordinates, effort, richness, top species", async () => {
      const s = (await stats()).json();
      const a = s.deployments.find((x: { id: string }) => x.id === w.depA.id);
      expect(a).toMatchObject({ cameraName: "cam-a", locationName: "A 樣區", latitude: 24.1, longitude: 121.2, cameraDays: 10, files: 3, events: 5, detections: 3, speciesCount: 2, rai: 30 });
      expect(a.top).toEqual([{ name: "山羌", detections: 2 }, { name: "野豬", detections: 1 }]);
      const ny = s.deployments.find((x: { id: string }) => x.id === nyDeployment);
      expect(ny).toMatchObject({ cameraName: "cam-ny", latitude: null, longitude: null, cameraDays: 5, detections: 1 });
    });

    it("local hours: 10:00Z is 18:00 in Taipei, 16:00Z is 12:00 in New York", async () => {
      const s = (await stats()).json();
      expect(s.hourly[18]).toBeGreaterThanOrEqual(2); // the two deer visits in Taipei (10:00Z, 10:50Z -> 18:00 and 18:50)
      expect(s.hourly[12]).toBe(1);
      expect(s.hourly.reduce((a: number, b: number) => a + b, 0)).toBe(4);
    });

    it("monthly series", async () => {
      expect((await stats()).json().monthly).toEqual([{ month: "2026-07", detections: 4 }]);
    });
  });

  describe("filters", () => {
    it("a single deployment", async () => {
      const s = (await stats({ deployment: nyDeployment })).json();
      expect(s.summary).toMatchObject({ deployments: 1, cameraDays: 5, events: 1, detections: 1, files: 1 });
    });

    it("a deployment of another project gives an empty result instead of leaking", async () => {
      const s = (await stats({ deployment: w.depB.id })).json();
      expect(s.summary).toMatchObject({ deployments: 0, events: 0, cameraDays: 0 });
    });

    it("the independence gap changes detections but not events", async () => {
      expect((await stats({ gap: 60 })).json().summary).toMatchObject({ events: 6, detections: 3 });
      expect((await stats({ gap: 5 })).json().summary).toMatchObject({ events: 6, detections: 5 });
    });

    it("a date range clips both the events and the effort", async () => {
      const s = (await stats({ from: "2026-07-03", to: "2026-07-04" })).json();
      // Taipei events on 3 July (boar 02:00Z = 10:00 local) and 4 July (human 02:00Z); nothing in New York (2 July)
      expect(s.summary).toMatchObject({ events: 2, detections: 1, cameraDays: 4 }); // 2 days at each of the Taipei and New York cameras
      expect(s.species.map((x: { name: string }) => x.name)).toEqual(["野豬"]);
      expect(s.summary.files).toBe(0);
    });

    it("dates are days in each deployment's own timezone", async () => {
      // 2026-07-02 16:00Z is 12:00 on the 2nd in New York but 00:00 on the 3rd in Taipei
      const ny = (await stats({ deployment: nyDeployment, from: "2026-07-02", to: "2026-07-02" })).json();
      expect(ny.summary.events).toBe(1);
      expect((await stats({ deployment: nyDeployment, from: "2026-07-03", to: "2026-07-03" })).json().summary.events).toBe(0);
    });
  });

  describe("effort without a deployment end", () => {
    it("falls back to the first and last file", async () => {
      await prisma.deployment.update({ where: { id: w.depA.id }, data: { deploymentStart: null, deploymentEnd: null } });
      const a = (await stats({ deployment: w.depA.id })).json().deployments[0];
      expect(a.cameraDays).toBe(18); // 2 July 10:00Z .. 20 July 10:00Z; the deleted file does not stretch it
    });
  });

  describe("bad input", () => {
    it("rejects bad dates, reversed ranges, bad ids and gaps", async () => {
      for (const bad of [{ from: "2026-02-31" }, { to: "tomorrow" }, { from: "2026-07-05", to: "2026-07-01" }, { deployment: "x" }, { gap: 0 }, { gap: 1441 }, { gap: "abc" }]) {
        expect((await stats(bad as unknown as Record<string, string | number>)).statusCode, JSON.stringify(bad)).toBe(400);
      }
    });
  });

  it("an empty project returns zeros, not an error", async () => {
    const empty = (await prisma.project.create({ data: { name: "Empty" } })).id;
    await prisma.projectMember.create({ data: { projectId: empty, userId: w.viewer.id, role: "VIEWER" } });
    const s = (await stats({}, c.viewer, () => empty)).json();
    expect(s.summary).toMatchObject({ deployments: 0, events: 0, detections: 0, rai: null });
    expect(s.hourly).toHaveLength(24);
    expect(s.species).toEqual([]);
  });
});
