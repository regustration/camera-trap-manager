import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

interface Item {
  id: string;
  originalFilename: string;
  cameraName: string;
  timezone: string;
  observations: Array<{ type: string; speciesName: string | null; count: number | null }>;
}

describe.skipIf(!up)("project media search", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"viewer" | "outsider", string>;
  let ids: Record<string, string>; // filename -> media id
  let deer: string;
  let boar: string;
  let nyDeployment: string;
  let nyCamera: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-search-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  /**
   * Project A has two deployments: depA (Asia/Taipei, camera cam-a) and a second one in America/New_York.
   *   taipei-2330   2026-07-22 15:30Z  = 23:30 on the 22nd in Taipei     deer (event 1)
   *   taipei-0030   2026-07-22 16:30Z  = 00:30 on the 23rd in Taipei     boar (event 2)
   *   taipei-human  2026-07-23 02:00Z                                    human (event 3)
   *   taipei-blank  2026-07-24 02:00Z                                    only "unclassified" (event 4)
   *   taipei-bare   2026-07-25 02:00Z                                    no event at all, status SUSPECT
   *   ny-1130       2026-07-22 15:30Z  = 11:30 on the 22nd in New York   deer (event 5)
   *   ny-1230       2026-07-22 16:30Z  = 12:30 on the 22nd in New York   (no event)
   */
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = { viewer: await login(app, "viewer@example.com"), outsider: await login(app, "outsider@example.com") };

    nyCamera = (await prisma.camera.create({ data: { projectId: w.projectA.id, name: "cam-ny", brand: "BROWNING" } })).id;
    nyDeployment = (
      await prisma.deployment.create({
        data: { projectId: w.projectA.id, cameraId: nyCamera, timezone: "America/New_York", locationName: "紐約樣區" },
      })
    ).id;
    deer = (await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌" } })).id;
    boar = (await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "野豬" } })).id;

    const event = async (deploymentId: string, at: string, obs: Array<{ type: string; species?: string; count?: number }>) => {
      const e = await prisma.event.create({ data: { deploymentId, startAt: new Date(at), endAt: new Date(at) } });
      for (const o of obs) {
        await prisma.observation.create({
          data: { eventId: e.id, observationType: o.type, speciesId: o.species ?? null, count: o.count ?? null },
        });
      }
      return e.id;
    };
    const media = async (name: string, deploymentId: string, at: string, over: object = {}, eventId?: string) => {
      const m = await prisma.media.create({
        data: { ...plainMedia(deploymentId), originalFilename: name, takenAt: new Date(at), cameraTimeRaw: new Date(at), eventId, ...over },
      });
      ids[name] = m.id;
      return m;
    };
    ids = {};
    const e1 = await event(w.depA.id, "2026-07-22T15:30:00Z", [{ type: "animal", species: deer, count: 2 }]);
    const e2 = await event(w.depA.id, "2026-07-22T16:30:00Z", [{ type: "animal", species: boar }]);
    const e3 = await event(w.depA.id, "2026-07-23T02:00:00Z", [{ type: "human" }]);
    const e4 = await event(w.depA.id, "2026-07-24T02:00:00Z", [{ type: "unclassified" }]);
    const e5 = await event(nyDeployment, "2026-07-22T15:30:00Z", [{ type: "animal", species: deer }]);
    await media("taipei-2330.MOV", w.depA.id, "2026-07-22T15:30:00Z", {}, e1);
    await media("taipei-0030.MOV", w.depA.id, "2026-07-22T16:30:00Z", {}, e2);
    await media("taipei-human.MOV", w.depA.id, "2026-07-23T02:00:00Z", {}, e3);
    await media("taipei-blank.MOV", w.depA.id, "2026-07-24T02:00:00Z", {}, e4);
    await media("taipei-bare.MOV", w.depA.id, "2026-07-25T02:00:00Z", { timeStatus: "SUSPECT" });
    await media("ny-1130.MOV", nyDeployment, "2026-07-22T15:30:00Z", { thumbnail: { create: { bytes: Buffer.from("x") } }, proxyPath: "proxies/aa/x.mp4" }, e5);
    await media("ny-1230.MOV", nyDeployment, "2026-07-22T16:30:00Z");
    await media("gone.MOV", w.depA.id, "2026-07-22T15:30:00Z", { deletedAt: new Date() }); // soft-deleted: never listed
    await media("other-project.MOV", w.depB.id, "2026-07-22T15:30:00Z"); // another project: never listed
  });

  const search = async (params: Record<string, string | number> = {}, cookie = c.viewer, project = () => w.projectA.id) => {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    return app.inject({ url: `/api/projects/${project()}/media?${qs}`, headers: { cookie } });
  };
  const names = async (params: Record<string, string | number> = {}) =>
    ((await search(params)).json().items as Item[]).map((i) => i.originalFilename).sort();

  describe("access", () => {
    it("needs login, hides the project from non-members", async () => {
      expect((await app.inject({ url: `/api/projects/${w.projectA.id}/media` })).statusCode).toBe(401);
      expect((await search({}, c.outsider)).statusCode).toBe(404);
    });
    it("a viewer may search", async () => {
      expect((await search()).statusCode).toBe(200);
    });
    it("never lists deleted files or another project's files", async () => {
      const all = await names({ limit: 200 });
      expect(all).not.toContain("gone.MOV");
      expect(all).not.toContain("other-project.MOV");
      expect(all).toHaveLength(7);
    });
    it("a deployment or camera id from another project matches nothing instead of leaking", async () => {
      expect((await search({ deployment: w.depB.id })).json().total).toBe(0);
      const campB = (await prisma.camera.findFirstOrThrow({ where: { projectId: w.projectB.id } })).id;
      expect((await search({ camera: campB })).json().total).toBe(0);
    });
    it("does not expose storage keys", async () => {
      expect((await search({ limit: 200 })).body).not.toMatch(/thumbs\/|proxies\/|originals\//);
    });
  });

  describe("ordering and paging", () => {
    it("newest first by default, oldest first on request", async () => {
      const desc = ((await search({ limit: 200 })).json().items as Item[]).map((i) => i.originalFilename);
      expect(desc[0]).toBe("taipei-bare.MOV");
      const asc = ((await search({ limit: 200, order: "asc" })).json().items as Item[]).map((i) => i.originalFilename);
      expect(asc.slice(0, 2).sort()).toEqual(["ny-1130.MOV", "taipei-2330.MOV"].sort()); // same instant
      expect(asc.at(-1)).toBe("taipei-bare.MOV");
    });

    it("pages through every file exactly once, with a stable total", async () => {
      const seen: string[] = [];
      for (let offset = 0; offset < 7; offset += 3) {
        const body = (await search({ limit: 3, offset, order: "asc" })).json();
        expect(body.total).toBe(7);
        expect(body.items.length).toBe(Math.min(3, 7 - offset));
        seen.push(...(body.items as Item[]).map((i) => i.id));
      }
      expect(new Set(seen).size).toBe(7); // no repeats, no gaps, even for files with the same takenAt
      expect((await search({ limit: 3, offset: 9 })).json().items).toEqual([]);
    });
  });

  describe("dates are calendar days in the deployment's own timezone", () => {
    it("22 July: the Taipei file at 23:30 and both New York files, not the Taipei file at 00:30 on the 23rd", async () => {
      expect(await names({ from: "2026-07-22", to: "2026-07-22" })).toEqual(
        ["ny-1130.MOV", "ny-1230.MOV", "taipei-2330.MOV"].sort(),
      );
    });
    it("23 July picks up the Taipei file that is still the 22nd in UTC terms of the day before", async () => {
      expect(await names({ from: "2026-07-23", to: "2026-07-23" })).toEqual(["taipei-0030.MOV", "taipei-human.MOV"].sort());
    });
    it("open-ended ranges, and a range with nothing in it", async () => {
      expect(await names({ from: "2026-07-24" })).toEqual(["taipei-bare.MOV", "taipei-blank.MOV"]);
      expect(await names({ to: "2026-07-21" })).toEqual([]);
    });
    it("rejects an impossible date or a reversed range", async () => {
      expect((await search({ from: "2026-02-31" })).statusCode).toBe(400);
      expect((await search({ from: "22/07/2026" })).statusCode).toBe(400);
      const rev = await search({ from: "2026-07-25", to: "2026-07-22" });
      expect(rev.statusCode).toBe(400);
      expect(rev.json().message).toMatch(/日期/);
    });
  });

  describe("camera, deployment, status, name", () => {
    it("narrows by camera and by deployment", async () => {
      expect(await names({ camera: nyCamera })).toEqual(["ny-1130.MOV", "ny-1230.MOV"]);
      expect(await names({ deployment: nyDeployment })).toEqual(["ny-1130.MOV", "ny-1230.MOV"]);
      expect(await names({ deployment: w.depA.id })).toHaveLength(5);
    });
    it("filters by time status", async () => {
      expect(await names({ status: "SUSPECT" })).toEqual(["taipei-bare.MOV"]);
    });
    it("matches the file name anywhere in it, ignoring case", async () => {
      expect(await names({ q: "HUMAN" })).toEqual(["taipei-human.MOV"]);
      expect(await names({ q: "ny-" })).toEqual(["ny-1130.MOV", "ny-1230.MOV"]);
    });
    it("treats % and _ in the search text literally, not as wildcards", async () => {
      expect(await names({ q: "%" })).toEqual([]);
      expect(await names({ q: "ny_1130" })).toEqual([]); // "_" must not match the "-" in ny-1130
      expect(await names({ q: "\\" })).toEqual([]);
      // ...but a real "_" or "%" in a name still matches itself
      await prisma.media.update({ where: { id: ids["taipei-bare.MOV"]! }, data: { originalFilename: "IMG_0022 100%.MP4" } });
      expect(await names({ q: "img_0022" })).toEqual(["IMG_0022 100%.MP4"]);
      expect(await names({ q: "100%" })).toEqual(["IMG_0022 100%.MP4"]);
    });
  });

  describe("species and tagging", () => {
    it("by species, across deployments", async () => {
      expect(await names({ species: deer })).toEqual(["ny-1130.MOV", "taipei-2330.MOV"]);
      expect(await names({ species: boar })).toEqual(["taipei-0030.MOV"]);
    });
    it("by several species: any of them matches", async () => {
      expect(await names({ species: `${deer},${boar}` })).toEqual(["ny-1130.MOV", "taipei-0030.MOV", "taipei-2330.MOV"]);
      expect((await search({ species: `${deer},nope` })).statusCode).toBe(400);
      expect((await search({ species: `${deer},` })).statusCode).toBe(400);
    });
    it("by observation type", async () => {
      expect(await names({ type: "human" })).toEqual(["taipei-human.MOV"]);
      expect(await names({ type: "animal" })).toHaveLength(3);
    });
    it("tagged = something real was recorded; untagged = no event, or only the 'unclassified' placeholder", async () => {
      expect(await names({ tagged: "tagged" })).toEqual(["ny-1130.MOV", "taipei-0030.MOV", "taipei-2330.MOV", "taipei-human.MOV"]);
      expect(await names({ tagged: "untagged" })).toEqual(["ny-1230.MOV", "taipei-bare.MOV", "taipei-blank.MOV"]);
    });
    it("tagged and untagged together account for every file", async () => {
      const t = (await search({ tagged: "tagged" })).json().total;
      const u = (await search({ tagged: "untagged" })).json().total;
      expect(t + u).toBe((await search()).json().total);
    });
    it("combines filters (species + date + camera)", async () => {
      expect(await names({ species: deer, from: "2026-07-22", to: "2026-07-22", camera: nyCamera })).toEqual(["ny-1130.MOV"]);
      expect(await names({ species: deer, camera: w.depA.cameraId })).toEqual(["taipei-2330.MOV"]);
    });
    it("a species id from another project matches nothing", async () => {
      const foreign = (await prisma.species.create({ data: { projectId: w.projectB.id, commonName: "外來種" } })).id;
      expect(await names({ species: foreign })).toEqual([]);
    });
    it("returns each file's observations and camera/location/timezone for display", async () => {
      const items = (await search({ species: deer })).json().items as Item[];
      const taipei = items.find((i) => i.originalFilename === "taipei-2330.MOV")!;
      expect(taipei).toMatchObject({ cameraName: "cam-a", timezone: "Asia/Taipei" });
      expect(taipei.observations).toEqual([{ type: "animal", speciesName: "山羌", count: 2 }]);
      expect(items.find((i) => i.originalFilename === "ny-1130.MOV")).toMatchObject({ cameraName: "cam-ny", timezone: "America/New_York", hasThumb: true, hasProxy: true });
    });
  });

  describe("bad input", () => {
    it("rejects malformed ids, enums and limits", async () => {
      for (const bad of [{ deployment: "nope" }, { species: "1" }, { type: "cat" }, { tagged: "maybe" }, { status: "BAD" }, { limit: 0 }, { limit: 201 }, { offset: -1 }, { order: "sideways" }]) {
        expect((await search(bad as unknown as Record<string, string | number>)).statusCode, JSON.stringify(bad)).toBe(400);
      }
    });
  });
});
