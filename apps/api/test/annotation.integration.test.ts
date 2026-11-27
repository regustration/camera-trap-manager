import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("media stars and note", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"editor" | "viewer" | "outsider", string>;
  let eventId: string;
  const mediaIds: Record<string, string> = {};

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-annotation-"));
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
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
    eventId = (await prisma.event.create({ data: { deploymentId: w.depA.id, startAt: new Date("2026-07-22T15:00:00Z"), endAt: new Date("2026-07-22T15:01:00Z") } })).id;
    for (const [i, name] of ["clear.mp4", "blurry.mp4", "plain.mp4"].entries()) {
      const at = new Date(`2026-07-22T15:0${i}:00Z`);
      mediaIds[name] = (
        await prisma.media.create({
          data: { ...plainMedia(w.depA.id, { sha256: `sha-${name}` }), originalFilename: name, takenAt: at, cameraTimeRaw: at, eventId },
        })
      ).id;
    }
  });

  const patch = (id: string, cookie: string, payload: object) =>
    app.inject({ method: "PATCH", url: `/api/media/${id}/annotation`, headers: { cookie }, payload });
  const search = async (qs: string) => {
    const res = await app.inject({ method: "GET", url: `/api/projects/${w.projectA.id}/media?${qs}`, headers: { cookie: c.viewer } });
    expect(res.statusCode).toBe(200);
    return (res.json().items as Array<{ originalFilename: string; rating: number | null; note: string | null }>).map((i) => i.originalFilename).sort();
  };

  it("an editor sets stars and a note; each can change without touching the other", async () => {
    const id = mediaIds["clear.mp4"]!;
    const res = await patch(id, c.editor, { rating: 4, note: "  清晰，山羌正面  " });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rating: 4, note: "清晰，山羌正面" });

    expect((await patch(id, c.editor, { rating: 5 })).json()).toEqual({ rating: 5, note: "清晰，山羌正面" });
    expect((await patch(id, c.editor, { note: "" })).json()).toEqual({ rating: 5, note: null });
    expect((await patch(id, c.editor, { rating: null })).json()).toEqual({ rating: null, note: null });

    const actions = (await prisma.auditLog.findMany({ where: { entity: "Media" }, orderBy: { createdAt: "asc" } })).map((a) => a.action);
    expect(actions).toEqual(Array(4).fill("media.annotate"));
  });

  it("rejects stars outside 1-5 or a non-integer, and an over-long note", async () => {
    const id = mediaIds["clear.mp4"]!;
    for (const body of [{ rating: 0 }, { rating: 6 }, { rating: 2.5 }, { rating: "3" }, { note: "x".repeat(1001) }]) {
      expect((await patch(id, c.editor, body)).statusCode, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    expect((await prisma.media.findUniqueOrThrow({ where: { id } })).rating).toBeNull();
  });

  it("a viewer cannot annotate and someone outside the project cannot even see the file", async () => {
    const id = mediaIds["clear.mp4"]!;
    expect((await patch(id, c.viewer, { rating: 3 })).statusCode).toBe(403);
    expect((await patch(id, c.outsider, { rating: 3 })).statusCode).toBe(404);
    expect((await patch("00000000-0000-4000-8000-000000000000", c.editor, { rating: 3 })).statusCode).toBe(404);
    expect((await prisma.media.findUniqueOrThrow({ where: { id } })).rating).toBeNull();
  });

  it("a deleted file cannot be annotated", async () => {
    const id = mediaIds["plain.mp4"]!;
    await prisma.media.update({ where: { id }, data: { deletedAt: new Date() } });
    expect((await patch(id, c.editor, { rating: 3 })).statusCode).toBe(404);
  });

  it("the events list carries stars and note per file", async () => {
    await patch(mediaIds["clear.mp4"]!, c.editor, { rating: 5, note: "好" });
    const res = await app.inject({ method: "GET", url: `/api/deployments/${w.depA.id}/events`, headers: { cookie: c.viewer } });
    const media = res.json().events[0].media as Array<{ filename: string; rating: number | null; note: string | null }>;
    expect(media.find((m) => m.filename === "clear.mp4")).toMatchObject({ rating: 5, note: "好" });
    expect(media.find((m) => m.filename === "plain.mp4")).toMatchObject({ rating: null, note: null });
  });

  it("search finds a file by its note as well as by name, ignoring case and treating % and _ literally", async () => {
    await patch(mediaIds["clear.mp4"]!, c.editor, { note: "Mother with fawn 100%" });
    await patch(mediaIds["blurry.mp4"]!, c.editor, { note: "blurry, rain" });
    expect(await search("q=FAWN")).toEqual(["clear.mp4"]);
    expect(await search("q=rain")).toEqual(["blurry.mp4"]);
    expect(await search("q=100%25")).toEqual(["clear.mp4"]); // a typed % is not a wildcard
    expect(await search("q=%25")).toEqual(["clear.mp4"]);
    expect(await search("q=plain")).toEqual(["plain.mp4"]); // the file name still works
    expect(await search("q=mp4")).toEqual(["blurry.mp4", "clear.mp4", "plain.mp4"]);
  });

  it("search can ask for a minimum number of stars, and returns them", async () => {
    await patch(mediaIds["clear.mp4"]!, c.editor, { rating: 5 });
    await patch(mediaIds["blurry.mp4"]!, c.editor, { rating: 2 });
    expect(await search("minRating=1")).toEqual(["blurry.mp4", "clear.mp4"]);
    expect(await search("minRating=3")).toEqual(["clear.mp4"]);
    expect(await search("minRating=5")).toEqual(["clear.mp4"]);
    expect(await search("")).toHaveLength(3);
    const bad = await app.inject({ method: "GET", url: `/api/projects/${w.projectA.id}/media?minRating=6`, headers: { cookie: c.viewer } });
    expect(bad.statusCode).toBe(400);
    const res = await app.inject({ method: "GET", url: `/api/projects/${w.projectA.id}/media?minRating=5`, headers: { cookie: c.viewer } });
    expect(res.json().items[0]).toMatchObject({ rating: 5, note: null });
  });

  it("the database itself refuses stars outside 1-5", async () => {
    await expect(prisma.media.update({ where: { id: mediaIds["clear.mp4"]! }, data: { rating: 9 } })).rejects.toThrow();
  });
});
