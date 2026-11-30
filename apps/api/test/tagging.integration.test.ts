import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { rebuildEvents } from "@ctm/services";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("species and observations", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;
  let eventId: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-tag-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    await prisma.media.create({
      data: { ...plainMedia(w.depA.id), originalFilename: "a.mov", takenAt: new Date("2026-07-22T02:00:00Z"), thumbnail: { create: { bytes: Buffer.from("x") } } },
    });
    await prisma.media.create({
      data: { ...plainMedia(w.depA.id), originalFilename: "b.mov", takenAt: new Date("2026-07-22T02:00:20Z") },
    });
    await rebuildEvents(prisma, w.depA.id);
    eventId = (await prisma.event.findFirstOrThrow({ where: { deploymentId: w.depA.id } })).id;
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
  });

  const get = (url: string, cookie?: string) => app.inject({ url, headers: cookie ? { cookie } : {} });
  const send = (method: "POST" | "PATCH" | "DELETE", url: string, cookie: string | undefined, payload?: object) =>
    app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const speciesUrl = () => `/api/projects/${w.projectA.id}/species`;
  const addSpecies = async (name = "山羌", sci: string | null = "Muntiacus reevesi") =>
    (await send("POST", speciesUrl(), c.editor, { commonName: name, scientificName: sci })).json().id as string;

  describe("species", () => {
    it("viewers read, editors write, outsiders see nothing", async () => {
      expect((await get(speciesUrl())).statusCode).toBe(401);
      expect((await get(speciesUrl(), c.outsider)).statusCode).toBe(404);
      expect((await send("POST", speciesUrl(), c.viewer, { commonName: "x" })).statusCode).toBe(403);

      const created = await send("POST", speciesUrl(), c.editor, { commonName: " 山羌 ", scientificName: "Muntiacus reevesi" });
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({ commonName: "山羌", scientificName: "Muntiacus reevesi", usageCount: 0 });
      expect((await get(speciesUrl(), c.viewer)).json()).toHaveLength(1);
    });

    it("rejects blank and duplicate names", async () => {
      expect((await send("POST", speciesUrl(), c.editor, { commonName: "  " })).statusCode).toBe(400);
      await addSpecies();
      const dup = await send("POST", speciesUrl(), c.editor, { commonName: "山羌" });
      expect(dup.statusCode).toBe(409);
      expect((await send("POST", speciesUrl(), c.editor, { commonName: "水鹿" })).statusCode).toBe(201);
    });

    it("renames, and refuses to delete a species that is in use", async () => {
      const id = await addSpecies("山羌", null);
      expect((await send("PATCH", `/api/species/${id}`, c.editor, { commonName: "山羌", scientificName: "Muntiacus reevesi" })).statusCode).toBe(200);
      expect((await get(speciesUrl(), c.viewer)).json()[0].scientificName).toBe("Muntiacus reevesi");
      expect((await send("PATCH", `/api/species/${id}`, c.viewer, { commonName: "x" })).statusCode).toBe(403);

      await send("POST", `/api/events/${eventId}/observations`, c.editor, { type: "animal", speciesId: id });
      const del = await send("DELETE", `/api/species/${id}`, c.editor);
      expect(del.statusCode).toBe(409);
      expect(del.json().message).toMatch(/1 筆/);
      expect((await get(speciesUrl(), c.viewer)).json()[0].usageCount).toBe(1);

      const spare = await addSpecies("水鹿", null);
      expect((await send("DELETE", `/api/species/${spare}`, c.editor)).statusCode).toBe(200);
    });
  });

  describe("observations", () => {
    const post = (cookie: string, body: object) => send("POST", `/api/events/${eventId}/observations`, cookie, body);

    it("an editor tags an event; the count defaults to 1 and the tagger is recorded", async () => {
      const sp = await addSpecies();
      const res = await post(c.editor, { type: "animal", speciesId: sp, lifeStage: "adult", sex: "female", behavior: " 覓食 " });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        type: "animal",
        speciesName: "山羌",
        scientificName: "Muntiacus reevesi",
        count: 1,
        lifeStage: "adult",
        sex: "female",
        behavior: "覓食",
        taggedBy: "editor",
      });
      const stored = await prisma.observation.findFirstOrThrow();
      expect(stored).toMatchObject({ eventId, observationLevel: "event", classificationMethod: "human", createdById: w.editor.id });
    });

    it("viewers and outsiders cannot tag", async () => {
      const sp = await addSpecies();
      expect((await post(c.viewer, { type: "animal", speciesId: sp })).statusCode).toBe(403);
      expect((await post(c.outsider, { type: "animal", speciesId: sp })).statusCode).toBe(404);
      expect(await prisma.observation.count()).toBe(0);
    });

    it("enforces the animal / non-animal rules", async () => {
      const sp = await addSpecies();
      expect((await post(c.editor, { type: "animal" })).statusCode).toBe(422); // animal needs a species
      expect((await post(c.editor, { type: "blank", speciesId: sp })).statusCode).toBe(422); // only animals have species
      const blank = await post(c.editor, { type: "blank", lifeStage: "adult", sex: "male", behavior: "x" });
      expect(blank.statusCode).toBe(201);
      expect(blank.json()).toMatchObject({ type: "blank", speciesId: null, count: null, lifeStage: null, sex: null, behavior: null });
      expect((await post(c.editor, { type: "animal", speciesId: sp, count: 0 })).statusCode).toBe(400);
      expect((await post(c.editor, { type: "animal", speciesId: sp, lifeStage: "baby" })).statusCode).toBe(400);
      expect((await post(c.editor, { type: "animal", speciesId: sp, sex: "unknown" })).statusCode).toBe(400);
      expect((await post(c.editor, { type: "dragon" })).statusCode).toBe(400);
    });

    it("a species from another project cannot be used (ids from the client are not trusted)", async () => {
      const foreign = await prisma.species.create({ data: { projectId: w.projectB.id, commonName: "別的專案的物種" } });
      expect((await post(c.editor, { type: "animal", speciesId: foreign.id })).statusCode).toBe(422);
      expect((await post(c.editor, { type: "animal", speciesId: "00000000-0000-4000-8000-000000000000" })).statusCode).toBe(422);
      expect(await prisma.observation.count()).toBe(0);
    });

    it("several species in one event, editing and deleting", async () => {
      const a = await addSpecies("山羌", null);
      const b = await addSpecies("水鹿", null);
      const o1 = (await post(c.editor, { type: "animal", speciesId: a, count: 2 })).json().id as string;
      const o2 = (await post(c.editor, { type: "animal", speciesId: b })).json().id as string;

      const changed = await send("PATCH", `/api/observations/${o1}`, c.editor, { type: "animal", speciesId: b, count: 3, comments: "兩大一小" });
      expect(changed.statusCode).toBe(200);
      expect(changed.json()).toMatchObject({ speciesName: "水鹿", count: 3, comments: "兩大一小" });
      expect((await send("PATCH", `/api/observations/${o1}`, c.viewer, { type: "blank" })).statusCode).toBe(403);
      expect((await send("PATCH", `/api/observations/${o1}`, c.outsider, { type: "blank" })).statusCode).toBe(404);

      expect((await send("DELETE", `/api/observations/${o2}`, c.viewer)).statusCode).toBe(403);
      expect((await send("DELETE", `/api/observations/${o2}`, c.editor)).statusCode).toBe(200);
      expect(await prisma.observation.count()).toBe(1);
      expect((await send("DELETE", `/api/observations/${o2}`, c.editor)).statusCode).toBe(404);
    });

    it("writes an audit trail", async () => {
      const sp = await addSpecies();
      const id = (await post(c.editor, { type: "animal", speciesId: sp })).json().id as string;
      await send("PATCH", `/api/observations/${id}`, c.editor, { type: "unknown" });
      await send("DELETE", `/api/observations/${id}`, c.editor);
      const actions = (await prisma.auditLog.findMany({ where: { entity: "Observation" }, orderBy: { createdAt: "asc" } })).map((a) => a.action);
      expect(actions).toEqual(["species.create", "observation.create", "observation.update", "observation.delete"]);
    });
  });

  describe("events list", () => {
    it("returns events with their media, thumbnails flag and observations", async () => {
      const sp = await addSpecies();
      await send("POST", `/api/events/${eventId}/observations`, c.editor, { type: "animal", speciesId: sp, count: 2 });

      const res = await get(`/api/deployments/${w.depA.id}/events`, c.viewer);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.timezone).toBe("Asia/Taipei");
      expect(body.events).toHaveLength(1);
      const e = body.events[0];
      expect(e.media.map((m: { filename: string }) => m.filename)).toEqual(["a.mov", "b.mov"]);
      expect(e.media.map((m: { hasThumb: boolean }) => m.hasThumb)).toEqual([true, false]);
      // what the inline player needs to choose between the 720p copy and the original
      expect(e.media.map((m: { type: string }) => m.type)).toEqual(["VIDEO", "VIDEO"]);
      expect(e.media.map((m: { hasProxy: boolean }) => m.hasProxy)).toEqual([false, false]);
      expect(e.observations).toHaveLength(1);
      expect(e.observations[0]).toMatchObject({ speciesName: "山羌", count: 2 });
      expect(JSON.stringify(body)).not.toMatch(/thumbs\//);
    });

    it("says which clips have a 720p copy and which are photos, without exposing storage keys", async () => {
      const [a, b] = await prisma.media.findMany({ where: { deploymentId: w.depA.id }, orderBy: { takenAt: "asc" } });
      await prisma.media.update({ where: { id: a!.id }, data: { proxyPath: "proxies/ab/a.mp4" } });
      await prisma.media.update({ where: { id: b!.id }, data: { type: "PHOTO" } });
      const body = (await get(`/api/deployments/${w.depA.id}/events`, c.viewer)).json();
      expect(body.events[0].media.map((m: { type: string; hasProxy: boolean }) => [m.type, m.hasProxy])).toEqual([["VIDEO", true], ["PHOTO", false]]);
      expect(JSON.stringify(body)).not.toMatch(/proxies\//);
    });

    it("the 720p copy may be cached by the browser (so a preloaded clip is reused); the original may not", async () => {
      const [a] = await prisma.media.findMany({ where: { deploymentId: w.depA.id }, orderBy: { takenAt: "asc" } });
      const { mkdir, writeFile } = await import("node:fs/promises");
      await mkdir(join(root, "proxies/ab"), { recursive: true });
      await writeFile(join(root, "proxies/ab/a.mp4"), Buffer.alloc(1000, 1));
      await mkdir(join(root, "originals/ab"), { recursive: true });
      await writeFile(join(root, "originals/ab/a.mov"), Buffer.alloc(2000, 2));
      await prisma.media.update({
        where: { id: a!.id },
        data: { proxyPath: "proxies/ab/a.mp4", proxySizeBytes: BigInt(1000), pcloudPath: "originals/ab/a.mov", sizeBytes: BigInt(2000) },
      });
      const proxy = await get(`/api/media/${a!.id}/proxy`, c.viewer);
      expect(proxy.statusCode).toBe(200);
      expect(proxy.headers["cache-control"]).toBe("private, max-age=3600"); // never public: the content is login-protected
      const ranged = await app.inject({ url: `/api/media/${a!.id}/proxy`, headers: { cookie: c.viewer, range: "bytes=0-99" } });
      expect(ranged.statusCode).toBe(206);
      expect(ranged.headers["cache-control"]).toBe("private, max-age=3600");
      expect((await get(`/api/media/${a!.id}/stream`, c.viewer)).headers["cache-control"]).toBeUndefined();
      expect((await get(`/api/media/${a!.id}/proxy`, c.outsider)).statusCode).toBe(404); // still protected
    });

    it("is protected like every other data route", async () => {
      expect((await get(`/api/deployments/${w.depA.id}/events`)).statusCode).toBe(401);
      expect((await get(`/api/deployments/${w.depA.id}/events`, c.outsider)).statusCode).toBe(404);
    });
  });
});
