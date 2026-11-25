import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("cameras and deployments", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-manage-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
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
  const camerasUrl = () => `/api/projects/${w.projectA.id}/cameras`;
  const deploymentsUrl = () => `/api/projects/${w.projectA.id}/deployments`;
  const addCamera = async (name = "核心-01") =>
    (await send("POST", camerasUrl(), c.editor, { name, brand: "BUSHNELL", model: "Trophy Cam HD", serial: "SN1", overlayName: "CORE_CAM" })).json().id as string;
  const deploymentBody = (cameraId: string, over: object = {}) => ({
    cameraId,
    locationName: "核心樣區",
    latitude: 24.5,
    longitude: 121.2,
    coordinateUncertainty: 50,
    cameraHeight: 0.5,
    cameraTilt: -5,
    detectionDistance: 8,
    baitUse: false,
    habitat: "闊葉林",
    timezone: "Asia/Taipei",
    startLocal: "2026-07-01T08:00",
    endLocal: "2026-10-01T08:00",
    ...over,
  });

  describe("cameras", () => {
    it("viewers list, editors write, outsiders see nothing", async () => {
      expect((await get(camerasUrl())).statusCode).toBe(401);
      expect((await get(camerasUrl(), c.outsider)).statusCode).toBe(404);
      expect((await send("POST", camerasUrl(), c.viewer, { name: "x", brand: "BUSHNELL" })).statusCode).toBe(403);
      expect((await send("POST", camerasUrl(), c.outsider, { name: "x", brand: "BUSHNELL" })).statusCode).toBe(404);

      const res = await send("POST", camerasUrl(), c.editor, { name: " 核心-01 ", brand: "BUSHNELL", model: "", overlayName: "CORE_CAM" });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ name: "核心-01", brand: "BUSHNELL", model: null, overlayName: "CORE_CAM", deploymentCount: 0 });

      const list = (await get(camerasUrl(), c.viewer)).json();
      expect(list.map((x: { name: string }) => x.name)).toEqual(["cam-a", "核心-01"]);
      expect(list.find((x: { name: string }) => x.name === "cam-a").deploymentCount).toBe(1);
      expect(JSON.stringify(list)).not.toMatch(/projectId/);
    });

    it("rejects blank and duplicate names; renames; refuses to delete a camera with deployments", async () => {
      expect((await send("POST", camerasUrl(), c.editor, { name: "  ", brand: "BUSHNELL" })).statusCode).toBe(400);
      expect((await send("POST", camerasUrl(), c.editor, { name: "x" })).statusCode).toBe(400);
      const id = await addCamera();
      expect((await send("POST", camerasUrl(), c.editor, { name: "核心-01", brand: "BROWNING" })).statusCode).toBe(409);

      const other = await addCamera("核心-02");
      expect((await send("PATCH", `/api/cameras/${other}`, c.editor, { name: "核心-01", brand: "BROWNING" })).statusCode).toBe(409);
      expect((await send("PATCH", `/api/cameras/${id}`, c.editor, { name: "核心-01", brand: "BUSHNELL", serial: "SN2" })).statusCode).toBe(200);
      expect((await send("PATCH", `/api/cameras/${id}`, c.viewer, { name: "x", brand: "y" })).statusCode).toBe(403);
      expect((await send("PATCH", `/api/cameras/${id}`, c.outsider, { name: "x", brand: "y" })).statusCode).toBe(404);

      await send("POST", deploymentsUrl(), c.editor, deploymentBody(id));
      const del = await send("DELETE", `/api/cameras/${id}`, c.editor);
      expect(del.statusCode).toBe(409);
      expect(del.json().message).toMatch(/1 個布設/);
      expect((await send("DELETE", `/api/cameras/${other}`, c.viewer)).statusCode).toBe(403);
      expect((await send("DELETE", `/api/cameras/${other}`, c.editor)).statusCode).toBe(200);
    });
  });

  describe("deployments", () => {
    it("creates a deployment; local times are stored as instants and read back as local", async () => {
      const cam = await addCamera();
      const res = await send("POST", deploymentsUrl(), c.editor, deploymentBody(cam));
      expect(res.statusCode).toBe(201);
      const id = res.json().id as string;

      const row = await prisma.deployment.findUniqueOrThrow({ where: { id } });
      expect(row.deploymentStart?.toISOString()).toBe("2026-07-01T00:00:00.000Z"); // 08:00 Taipei
      expect(row.deploymentEnd?.toISOString()).toBe("2026-10-01T00:00:00.000Z");
      expect(row).toMatchObject({ latitude: 24.5, longitude: 121.2, cameraTilt: -5, baitUse: false, habitat: "闊葉林", projectId: w.projectA.id });

      const listed = (await get("/api/deployments", c.viewer)).json().find((d: { id: string }) => d.id === id);
      expect(listed).toMatchObject({
        cameraId: cam,
        cameraName: "核心-01",
        cameraModel: "Trophy Cam HD",
        timezone: "Asia/Taipei",
        startLocal: "2026-07-01T08:00:00",
        endLocal: "2026-10-01T08:00:00",
        latitude: 24.5,
        longitude: 121.2,
        coordinateUncertainty: 50,
        cameraHeight: 0.5,
        detectionDistance: 8,
        habitat: "闊葉林",
        mediaCount: 0,
      });
    });

    it("everything optional can be left empty", async () => {
      const cam = await addCamera();
      const res = await send("POST", deploymentsUrl(), c.editor, { cameraId: cam, timezone: "Asia/Taipei" });
      expect(res.statusCode).toBe(201);
      const row = await prisma.deployment.findUniqueOrThrow({ where: { id: res.json().id } });
      expect(row).toMatchObject({ latitude: null, longitude: null, deploymentStart: null, deploymentEnd: null, baitUse: null });
    });

    it("validates coordinates, timezone, ranges and the time window", async () => {
      const cam = await addCamera();
      const post = (over: object) => send("POST", deploymentsUrl(), c.editor, deploymentBody(cam, over));
      expect((await post({ latitude: 91 })).statusCode).toBe(400);
      expect((await post({ longitude: -181 })).statusCode).toBe(400);
      expect((await post({ longitude: null })).statusCode).toBe(400); // lat without lon
      expect((await post({ latitude: null })).statusCode).toBe(400);
      expect((await post({ latitude: null, longitude: null })).statusCode).toBe(201);
      expect((await post({ timezone: "Mars/Olympus" })).statusCode).toBe(400);
      expect((await post({ cameraTilt: 100 })).statusCode).toBe(400);
      expect((await post({ cameraTilt: 1.5 })).statusCode).toBe(400);
      expect((await post({ cameraHeight: -1 })).statusCode).toBe(400);
      expect((await post({ coordinateUncertainty: 0 })).statusCode).toBe(400);
      expect((await post({ startLocal: "yesterday" })).statusCode).toBe(400);
      const backwards = await post({ startLocal: "2026-10-01T08:00", endLocal: "2026-07-01T08:00" });
      expect(backwards.statusCode).toBe(422);
      expect(backwards.json().message).toMatch(/晚於/);
    });

    it("a camera from another project cannot be used", async () => {
      const foreign = await prisma.camera.create({ data: { projectId: w.projectB.id, name: "別的專案", brand: "X" } });
      const res = await send("POST", deploymentsUrl(), c.editor, deploymentBody(foreign.id));
      expect(res.statusCode).toBe(422);
      expect((await send("POST", deploymentsUrl(), c.editor, deploymentBody("00000000-0000-4000-8000-000000000000"))).statusCode).toBe(422);
      expect(await prisma.deployment.count({ where: { projectId: w.projectA.id } })).toBe(1); // only the seeded one
    });

    it("viewers and outsiders cannot create, edit or delete", async () => {
      const cam = await addCamera();
      const body = deploymentBody(cam);
      expect((await send("POST", deploymentsUrl(), c.viewer, body)).statusCode).toBe(403);
      expect((await send("POST", deploymentsUrl(), c.outsider, body)).statusCode).toBe(404);
      expect((await send("POST", deploymentsUrl(), undefined, body)).statusCode).toBe(401);
      expect((await send("PATCH", `/api/deployments/${w.depA.id}`, c.viewer, body)).statusCode).toBe(403);
      expect((await send("PATCH", `/api/deployments/${w.depA.id}`, c.outsider, body)).statusCode).toBe(404);
      expect((await send("DELETE", `/api/deployments/${w.depA.id}`, c.viewer)).statusCode).toBe(403);
      expect((await send("DELETE", `/api/deployments/${w.depA.id}`, c.outsider)).statusCode).toBe(404);
    });

    describe("editing", () => {
      const addMedia = () =>
        prisma.media.create({ data: { ...plainMedia(w.depA.id, { pcloudPath: "originals/ab/x.mov" }), cameraTimeRaw: new Date("2026-07-22T10:00:00Z"), containerTime: new Date("2026-07-22T10:00:00Z"), takenAt: new Date("2026-07-22T02:00:00Z") } });
      const patch = (cookie: string, over: object = {}) =>
        send("PATCH", `/api/deployments/${w.depA.id}`, cookie, deploymentBody(w.depA.cameraId, over));

      it("a plain edit does not touch times", async () => {
        const m = await addMedia();
        const res = await patch(c.editor, { timezone: "Asia/Taipei", startLocal: "2026-07-01T08:00", endLocal: "2026-10-01T08:00" });
        // depA was created with the same window by makeWorld (00:00Z = 08:00 Taipei)
        expect(res.json()).toEqual({ ok: true, recomputed: 0 });
        const row = await prisma.deployment.findUniqueOrThrow({ where: { id: w.depA.id } });
        expect(row).toMatchObject({ latitude: 24.5, habitat: "闊葉林" });
        expect((await prisma.media.findUniqueOrThrow({ where: { id: m.id } })).takenAt.toISOString()).toBe("2026-07-22T02:00:00.000Z");
      });

      it("changing the timezone recomputes takenAt for the deployment's media", async () => {
        const m = await addMedia();
        const res = await patch(c.editor, { timezone: "UTC" });
        expect(res.json()).toEqual({ ok: true, recomputed: 1 });
        const after = await prisma.media.findUniqueOrThrow({ where: { id: m.id } });
        expect(after.takenAt.toISOString()).toBe("2026-07-22T10:00:00.000Z"); // wall clock 10:00 is now UTC
        expect(after.cameraTimeRaw.toISOString()).toBe("2026-07-22T10:00:00.000Z"); // raw never changes
      });

      it("changing the window re-evaluates which times look suspect", async () => {
        const m = await addMedia();
        await patch(c.editor, { startLocal: "2026-09-01T08:00", endLocal: "2026-10-01T08:00" }); // July clip now before the window
        const flagged = await prisma.media.findUniqueOrThrow({ where: { id: m.id } });
        expect(flagged.timeStatus).toBe("SUSPECT");
        expect(flagged.timeNote).toMatch(/BEFORE_DEPLOYMENT/);

        await patch(c.editor, { startLocal: "2026-07-01T08:00", endLocal: "2026-10-01T08:00" });
        expect((await prisma.media.findUniqueOrThrow({ where: { id: m.id } })).timeStatus).toBe("OK");
      });

      it("can switch the deployment to another camera of the same project", async () => {
        const other = await addCamera("核心-02");
        expect((await patch(c.editor, { cameraId: other })).statusCode).toBe(200);
        expect((await prisma.deployment.findUniqueOrThrow({ where: { id: w.depA.id } })).cameraId).toBe(other);
      });

      it("404 for an unknown deployment", async () => {
        const res = await send("PATCH", "/api/deployments/00000000-0000-4000-8000-000000000000", c.editor, deploymentBody(w.depA.cameraId));
        expect(res.statusCode).toBe(404);
      });
    });

    describe("deleting", () => {
      it("refuses while the deployment still has files", async () => {
        await prisma.media.create({ data: plainMedia(w.depA.id) });
        const res = await send("DELETE", `/api/deployments/${w.depA.id}`, c.editor);
        expect(res.statusCode).toBe(409);
        expect(res.json().message).toMatch(/1 個檔案/);
        expect(await prisma.deployment.count({ where: { id: w.depA.id } })).toBe(1);
      });

      it("an empty deployment goes away with its leftovers (events, corrections, batches)", async () => {
        await prisma.event.create({ data: { deploymentId: w.depA.id, startAt: new Date(), endAt: new Date() } });
        await prisma.timeCorrection.create({
          data: { deploymentId: w.depA.id, appliedById: w.editor.id, offsetSec: 60, method: "SHIFT", scope: {}, affectedCount: 0 },
        });
        await prisma.importBatch.create({ data: { deploymentId: w.depA.id, uploadedById: w.editor.id } });

        const res = await send("DELETE", `/api/deployments/${w.depA.id}`, c.editor);
        expect(res.statusCode).toBe(200);
        expect(await prisma.deployment.count({ where: { id: w.depA.id } })).toBe(0);
        expect(await prisma.event.count({ where: { deploymentId: w.depA.id } })).toBe(0);
        expect(await prisma.timeCorrection.count()).toBe(0);
        expect(await prisma.importBatch.count()).toBe(0);
        expect((await send("DELETE", `/api/deployments/${w.depA.id}`, c.editor)).statusCode).toBe(404);
      });
    });

    it("writes an audit trail", async () => {
      const cam = await addCamera();
      const id = (await send("POST", deploymentsUrl(), c.editor, deploymentBody(cam))).json().id as string;
      await send("PATCH", `/api/deployments/${id}`, c.editor, deploymentBody(cam, { habitat: "草原" }));
      await send("DELETE", `/api/deployments/${id}`, c.editor);
      await send("DELETE", `/api/cameras/${cam}`, c.editor);
      const actions = (await prisma.auditLog.findMany({ where: { userId: w.editor.id, entity: { not: "Auth" } }, orderBy: { createdAt: "asc" } })).map((a) => a.action);
      expect(actions).toEqual(["camera.create", "deployment.create", "deployment.update", "deployment.delete", "camera.delete"]);
    });
  });
});
