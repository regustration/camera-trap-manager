// A card records its own placement: the day the camera was set out and which camera it was.
import { LocalStorage } from "@ctm/core";
import { rereadOverlayNames } from "@ctm/services";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("batch placement", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let admin: string;
  let spare: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-placement-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    admin = await login(app, "admin@example.com");
    spare = (await prisma.camera.create({ data: { projectId: w.projectA.id, name: "cam-spare", brand: "BROWNING", overlayName: "SPARE" } })).id;
    await prisma.camera.update({ where: { id: w.depA.cameraId }, data: { overlayName: "FIRST" } });
  });

  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  const send = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) => app.inject({ method, url, headers: { cookie: admin }, payload });

  async function card(over: { startedOn?: string; retrievedOn: string; cameraId?: string; overlay?: string }) {
    const batch = await prisma.importBatch.create({
      data: {
        deploymentId: w.depA.id,
        status: "DONE",
        name: `n-${over.retrievedOn}`,
        retrievedOn: day(over.retrievedOn),
        startedOn: over.startedOn ? day(over.startedOn) : null,
        cameraId: over.cameraId ?? null,
      },
    });
    const at = new Date(`${over.retrievedOn}T00:00:00Z`);
    at.setUTCDate(at.getUTCDate() - 2);
    const media = await prisma.media.create({
      data: { ...plainMedia(w.depA.id, { pcloudPath: `m/${batch.id}.mov` }), batchId: batch.id, takenAt: at, overlayCameraName: over.overlay, overlayReadAt: over.overlay ? at : null },
    });
    return { batch, media };
  }

  it("offers the previous card's collection day and camera for the next one", async () => {
    const url = `/api/deployments/${w.depA.id}/batch-defaults`;
    expect((await send("GET", url)).json()).toEqual({ startedOn: "2026-07-01", cameraId: w.depA.cameraId, previousName: null });
    await card({ retrievedOn: "2026-07-11", cameraId: spare });
    expect((await send("GET", url)).json()).toEqual({ startedOn: "2026-07-11", cameraId: spare, previousName: "n-2026-07-11" });
  });

  it("web upload keeps what was entered, and refuses a start after the collection day or another project's camera", async () => {
    const url = `/api/deployments/${w.depA.id}/import-batches`;
    const res = await send("POST", url, { retrievedOn: "2026-08-11", startedOn: "2026-08-01", cameraId: spare });
    expect(res.statusCode).toBe(201);
    const row = await prisma.importBatch.findUniqueOrThrow({ where: { id: res.json().batchId } });
    expect([row.startedOn, row.cameraId]).toEqual([day("2026-08-01"), spare]);
    expect((await send("POST", url, { retrievedOn: "2026-08-11", startedOn: "2026-08-12" })).json().error).toBe("invalid_start");
    expect((await send("POST", url, { cameraId: w.depB.cameraId })).json().error).toBe("invalid_camera");
  });

  it("reports a card shot with another camera, and rereads names taken from the logo", async () => {
    const { batch, media } = await card({ retrievedOn: "2026-07-11", overlay: "BUSHNELL" });
    await prisma.media.update({ where: { id: media.id }, data: { overlayText: "Bushnell SPARE 78F 25C @ 07-09-2026 10:00:00" } });
    const list = async () => (await send("GET", `/api/projects/${w.projectA.id}/batches`)).json().batches.find((b: { id: string }) => b.id === batch.id);
    expect((await list()).otherCamera).toBeNull();
    expect(await rereadOverlayNames(prisma)).toBe(1);
    expect((await list()).otherCamera).toEqual({ read: "SPARE", cameraId: spare, cameraName: "cam-spare" });
    await send("PATCH", `/api/batches/${batch.id}`, { cameraId: spare });
    expect((await list()).otherCamera).toBeNull();
  });

  it("compares the name on the frame with the camera of that card", async () => {
    await card({ retrievedOn: "2026-07-11", overlay: "FIRST" });
    const swapped = await card({ retrievedOn: "2026-08-11", cameraId: spare, overlay: "SPARE" });
    const media = (await send("GET", `/api/deployments/${w.depA.id}/media`)).json().media as Array<{ overlay: { nameMatches: boolean; registeredName: string } }>;
    expect(media.map((m) => m.overlay.nameMatches)).toEqual([true, true]);
    const found = async (q: string) => (await send("GET", `/api/projects/${w.projectA.id}/media?${q}`)).json().items as Array<{ id: string; cameraName: string }>;
    expect(await found("status=NAME_MISMATCH")).toEqual([]);
    expect((await found(`camera=${spare}`)).map((m) => [m.id, m.cameraName])).toEqual([[swapped.media.id, "cam-spare"]]);
    expect(await found(`camera=${w.depA.cameraId}`)).toHaveLength(1);
  });

  it("a card's camera and start day can be corrected afterwards", async () => {
    const { batch } = await card({ retrievedOn: "2026-07-11" });
    const res = await send("PATCH", `/api/batches/${batch.id}`, { cameraId: spare, startedOn: "2026-07-03" });
    expect(res.statusCode).toBe(200);
    expect(res.json().startedOn).toBe("2026-07-03");
    const list = (await send("GET", `/api/projects/${w.projectA.id}/batches`)).json().batches;
    expect(list[0]).toMatchObject({ cameraId: spare, cameraName: "cam-spare", startedOn: "2026-07-03" });
    expect((await send("PATCH", `/api/batches/${batch.id}`, { startedOn: "2026-07-12" })).statusCode).toBe(400);
    expect((await send("DELETE", `/api/cameras/${spare}`)).statusCode).toBe(409);
  });

  it("does not count the break between two cards as camera-days, and exports one deployment per card", async () => {
    await prisma.deployment.update({ where: { id: w.depA.id }, data: { latitude: 24.1, longitude: 121.2 } });
    const days = async () => (await send("GET", `/api/projects/${w.projectA.id}/stats`)).json().summary.cameraDays as number;
    const a = await card({ retrievedOn: "2026-07-11" });
    const b = await card({ retrievedOn: "2026-08-11" });
    const before = await days(); // no start day recorded: the deployment's own period, as before
    expect(before).toBeGreaterThan(80);
    await prisma.importBatch.update({ where: { id: a.batch.id }, data: { startedOn: day("2026-07-01") } });
    await prisma.importBatch.update({ where: { id: b.batch.id }, data: { startedOn: day("2026-08-01"), cameraId: spare } });
    expect(await days()).toBeCloseTo(19.7, 0);
    const check = (await send("POST", `/api/projects/${w.projectA.id}/export/camtrap-dp/check`, {})).json();
    expect(check.ok).toBe(true);
    expect(check.counts).toMatchObject({ deployments: 2, media: 2 });
  });
});
