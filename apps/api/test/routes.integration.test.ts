// Real samples through the real routes, logged in as an admin.
// Same requirements as import.integration.test.ts (Postgres + ctm_test + tmp/ samples).
import { LocalStorage } from "@ctm/core";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { importFiles } from "../src/services/import.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const samples = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../tmp");
const paths = ["bushnell-01220006.MOV", "bushnell-07090001.MOV"].map((n) => join(samples, n));
const { prisma, up } = await connect();

describe.skipIf(!(up && paths.every(existsSync)))("data routes with real samples", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let depId: string;
  let cookie: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-routes-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(root, { recursive: true, force: true });
    const storage = new LocalStorage(root);
    const w = await makeWorld(prisma);
    depId = w.depA.id;
    await importFiles({ prisma, storage }, { deploymentId: depId, uploadedById: w.admin.id, paths });
    app = await buildApp({ prisma, storage });
    cookie = await login(app, "admin@example.com");
  });

  const get = (url: string, headers: Record<string, string> = {}) => app.inject({ url, headers: { cookie, ...headers } });
  const post = (url: string, payload?: object) => app.inject({ method: "POST", url, payload, headers: { cookie } });

  it("lists deployments with counts", async () => {
    const res = await get("/api/deployments");
    expect(res.statusCode).toBe(200);
    const d = res.json().find((x: { id: string }) => x.id === depId);
    expect(d).toMatchObject({ cameraName: "cam-a", mediaCount: 2, suspectCount: 1, role: "ADMIN" });
  });

  it("lists media in takenAt order, with numeric sizes", async () => {
    const body = (await get(`/api/deployments/${depId}/media`)).json();
    expect(body.timezone).toBe("Asia/Taipei");
    expect(body.media.map((m: { originalFilename: string }) => m.originalFilename)).toEqual([
      "bushnell-01220006.MOV",
      "bushnell-07090001.MOV",
    ]);
    expect(typeof body.media[0].sizeBytes).toBe("number");
  });

  it("reports the burned-in overlay reading and whether the camera name matches the registered one", async () => {
    const dep = await prisma.deployment.findUniqueOrThrow({ where: { id: depId } });
    await prisma.camera.update({ where: { id: dep.cameraId }, data: { overlayName: "CORE_CAM" } });
    const [a, b] = await prisma.media.findMany({ where: { deploymentId: depId }, orderBy: { takenAt: "asc" } });
    await prisma.media.update({
      where: { id: a!.id },
      data: { overlayReadAt: new Date(), overlayCameraName: "CORE.CAM", temperatureC: 27, overlayTime: new Date("2026-07-09T17:48:42Z") },
    });
    await prisma.media.update({ where: { id: b!.id }, data: { overlayReadAt: new Date(), overlayCameraName: "CAMERA1" } });

    const list = (await get(`/api/deployments/${depId}/media`)).json().media as Array<{ id: string; overlay: Record<string, unknown> }>;
    const byId = new Map(list.map((m) => [m.id, m.overlay]));
    expect(byId.get(a!.id)).toMatchObject({ read: true, cameraName: "CORE_CAM", temperatureC: 27, nameMatches: true }); // "." vs "_" is OCR noise: the registered spelling is shown
    expect(byId.get(b!.id)).toMatchObject({ read: true, cameraName: "CAMERA1", temperatureC: null, nameMatches: false });

    // not read yet, or no name registered on the camera: "cannot tell", never a false alarm
    await prisma.media.update({ where: { id: b!.id }, data: { overlayReadAt: null, overlayCameraName: null } });
    expect(((await get(`/api/deployments/${depId}/media`)).json().media as Array<{ id: string; overlay: Record<string, unknown> }>).find((m) => m.id === b!.id)!.overlay).toMatchObject({ read: false, nameMatches: null });
    await prisma.camera.update({ where: { id: dep.cameraId }, data: { overlayName: null } });
    expect(((await get(`/api/deployments/${depId}/media`)).json().media as Array<{ id: string; overlay: Record<string, unknown> }>).find((m) => m.id === a!.id)!.overlay.nameMatches).toBeNull();
  });

  it("404 for an unknown deployment", async () => {
    expect((await get("/api/deployments/00000000-0000-0000-0000-000000000000/media")).statusCode).toBe(404);
  });

  it("apply -> list -> revert a correction over HTTP", async () => {
    const media = (await get(`/api/deployments/${depId}/media`)).json().media;
    const bad = media.find((m: { timeStatus: string }) => m.timeStatus === "SUSPECT");

    const applied = await post(`/api/deployments/${depId}/corrections`, {
      input: { method: "ANCHOR", anchorId: bad.id, trueWall: "2026-07-15T08:00:00Z" },
      reason: "test",
    });
    expect(applied.statusCode).toBe(201);
    const { correctionId } = applied.json();

    const after = (await get(`/api/deployments/${depId}/media`)).json().media;
    const fixed = after.find((m: { id: string }) => m.id === bad.id);
    expect(fixed.timeStatus).toBe("CORRECTED");
    expect(fixed.takenAt).toBe("2026-07-15T00:00:00.000Z");

    const list = (await get(`/api/deployments/${depId}/corrections`)).json();
    expect(list).toHaveLength(1);
    expect(list[0].revertedAt).toBeNull();

    expect((await post(`/api/corrections/${correctionId}/revert`)).statusCode).toBe(200);
    expect((await post(`/api/corrections/${correctionId}/revert`)).statusCode).toBe(409);
    const back = (await get(`/api/deployments/${depId}/media`)).json().media;
    expect(back.find((m: { id: string }) => m.id === bad.id).timeStatus).toBe("SUSPECT");
  });

  it("rejects a bad correction body (400) and an impossible one (422)", async () => {
    const url = `/api/deployments/${depId}/corrections`;
    expect((await post(url, { nope: 1 })).statusCode).toBe(400);
    expect((await post(url, { input: { method: "SHIFT", offsetSec: 0 } })).statusCode).toBe(422);
  });

  it("streams the original with Range support", async () => {
    const media = (await get(`/api/deployments/${depId}/media`)).json().media;
    const m = media.find((x: { originalFilename: string }) => x.originalFilename === "bushnell-07090001.MOV");
    const url = `/api/media/${m.id}/stream`;

    const part = await get(url, { range: "bytes=100-199" });
    expect(part.statusCode).toBe(206);
    expect(part.headers["content-range"]).toBe(`bytes 100-199/${m.sizeBytes}`);
    expect(part.rawPayload.length).toBe(100);

    const tail = await get(url, { range: "bytes=-50" });
    expect(tail.statusCode).toBe(206);
    expect(tail.rawPayload.length).toBe(50);

    expect((await get(url, { range: `bytes=${m.sizeBytes + 10}-` })).statusCode).toBe(416);
    expect((await get("/api/media/00000000-0000-0000-0000-000000000000/stream")).statusCode).toBe(404);
  });
});
