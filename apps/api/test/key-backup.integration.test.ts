// Key-video backup: a person flags events, `backup-videos` copies their originals, verified against the import hash.
import { LocalStorage } from "@ctm/core";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { rebuildEvents } from "@ctm/services";
import { backupKeyVideos } from "../src/services/video-backup.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("key-video backup", () => {
  let root: string;
  let dest: string;
  let storage: LocalStorage;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-kb-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(root, { recursive: true, force: true });
    await mkdir(root, { recursive: true });
    dest = join(root, "backup");
    storage = new LocalStorage(join(root, "storage"));
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage });
    c = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
  });

  /** An event with one real stored original; `content` is what is on disk, `hashOf` what the database believes. */
  async function eventWithFile(opts: { keep?: boolean; content?: string; hashOf?: string; stored?: boolean } = {}) {
    const content = opts.content ?? `video-${Math.random()}`;
    const sha = createHash("sha256").update(opts.hashOf ?? content).digest("hex");
    const ev = await prisma.event.create({
      data: { deploymentId: w.depA.id, startAt: new Date(), endAt: new Date(), keepBackup: opts.keep ?? false },
    });
    const m = await prisma.media.create({
      data: { ...plainMedia(w.depA.id, { sha256: sha }), eventId: ev.id, sizeBytes: BigInt(content.length) },
    });
    const key = `originals/${m.id.slice(0, 2)}/${m.id}.mov`;
    await prisma.media.update({ where: { id: m.id }, data: { pcloudPath: key } });
    if (opts.stored !== false) {
      const src = join(root, `src-${m.id}`);
      await writeFile(src, content);
      await storage.put(src, key);
    }
    return { eventId: ev.id, mediaId: m.id, content };
  }
  const backedUp = async (id: string) => (await prisma.media.findUniqueOrThrow({ where: { id } })).backedUpAt !== null;
  /** cookie: null = not logged in (undefined would fall back to the editor). */
  const put = (eventId: string, keep: unknown, cookie: string | null = c.editor) =>
    app.inject({ method: "PUT", url: `/api/events/${eventId}/keep-backup`, payload: { keep }, headers: cookie ? { cookie } : {} });

  // ------------------------------------------------------------------ flagging

  describe("flag endpoint", () => {
    it("an editor flags and unflags an event, who and when are recorded, both are audited", async () => {
      const { eventId } = await eventWithFile();
      expect((await put(eventId, true)).json()).toEqual({ keepBackup: true });
      const on = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
      expect(on).toMatchObject({ keepBackup: true, keepBackupById: w.editor.id });
      expect(on.keepBackupAt).toBeInstanceOf(Date);

      expect((await put(eventId, false)).json()).toEqual({ keepBackup: false });
      expect(await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).toMatchObject({
        keepBackup: false,
        keepBackupAt: null,
        keepBackupById: null,
      });
      const actions = (await prisma.auditLog.findMany({ where: { entityId: eventId } })).map((a) => a.action).sort();
      expect(actions).toEqual(["event.keep_backup", "event.unkeep_backup"]);
    });

    it("viewers cannot flag (403), outsiders see nothing (404), anonymous is 401", async () => {
      const { eventId } = await eventWithFile();
      expect((await put(eventId, true, c.viewer)).statusCode).toBe(403);
      expect((await put(eventId, true, c.outsider)).statusCode).toBe(404);
      expect((await put(eventId, true, null)).statusCode).toBe(401);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).keepBackup).toBe(false);
    });

    it("rejects a body that is not a boolean", async () => {
      const { eventId } = await eventWithFile();
      expect((await put(eventId, "yes")).statusCode).toBe(400);
    });

    it("the events list reports the flag and whether each file is already backed up", async () => {
      const a = await eventWithFile({ keep: true });
      const b = await eventWithFile({ keep: false });
      await prisma.media.update({ where: { id: a.mediaId }, data: { backedUpAt: new Date() } });
      const res = await app.inject({ method: "GET", url: `/api/deployments/${w.depA.id}/events`, headers: { cookie: c.viewer } });
      const byId = new Map(
        (res.json().events as Array<{ id: string; keepBackup: boolean; media: Array<{ backedUp: boolean }> }>).map((e) => [e.id, e]),
      );
      expect(byId.get(a.eventId)).toMatchObject({ keepBackup: true, media: [{ backedUp: true }] });
      expect(byId.get(b.eventId)).toMatchObject({ keepBackup: false, media: [{ backedUp: false }] });
    });
  });

  // ------------------------------------------------------------------ rare hint

  describe("rare species is only a hint", () => {
    it("is stored on the species, defaults to false, and is left alone when an edit omits it", async () => {
      const post = (body: object) =>
        app.inject({ method: "POST", url: `/api/projects/${w.projectA.id}/species`, payload: body, headers: { cookie: c.editor } });
      const plain = (await post({ commonName: "山羌" })).json();
      const rare = (await post({ commonName: "石虎", rare: true })).json();
      expect(plain.rare).toBe(false);
      expect(rare.rare).toBe(true);

      const patch = (id: string, body: object) =>
        app.inject({ method: "PATCH", url: `/api/species/${id}`, payload: body, headers: { cookie: c.editor } });
      await patch(rare.id, { commonName: "石虎（改名）" }); // an older client that does not know the field
      expect((await prisma.species.findUniqueOrThrow({ where: { id: rare.id } })).rare).toBe(true);
      await patch(rare.id, { commonName: "石虎（改名）", rare: false });
      expect((await prisma.species.findUniqueOrThrow({ where: { id: rare.id } })).rare).toBe(false);
    });

    it("marks the cat, dog and white-rumped shama as alien by name, and lets an edit change it", async () => {
      const post = (body: object) =>
        app.inject({ method: "POST", url: `/api/projects/${w.projectA.id}/species`, payload: body, headers: { cookie: c.editor } });
      expect((await post({ commonName: "貓" })).json().alien).toBe(true);
      expect((await post({ commonName: "白腰鵲鴝", scientificName: "Copsychus malabaricus" })).json().alien).toBe(true);
      const deer = (await post({ commonName: "山羌", scientificName: "Muntiacus reevesi" })).json();
      expect(deer.alien).toBe(false);
      await app.inject({ method: "PATCH", url: `/api/species/${deer.id}`, payload: { commonName: "山羌", alien: true }, headers: { cookie: c.editor } });
      expect((await prisma.species.findUniqueOrThrow({ where: { id: deer.id } })).alien).toBe(true);
    });

    it("the species list carries the flag", async () => {
      await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "石虎", rare: true } });
      await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌" } });
      const list = (await app.inject({ method: "GET", url: `/api/projects/${w.projectA.id}/species`, headers: { cookie: c.viewer } })).json();
      expect(Object.fromEntries(list.map((s: { commonName: string; rare: boolean }) => [s.commonName, s.rare]))).toEqual({
        石虎: true,
        山羌: false,
      });
    });

    it("tagging a rare species never flags the event by itself", async () => {
      const sp = await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "石虎", rare: true } });
      const { eventId } = await eventWithFile();
      const res = await app.inject({
        method: "POST",
        url: `/api/events/${eventId}/observations`,
        payload: { type: "animal", speciesId: sp.id },
        headers: { cookie: c.editor },
      });
      expect(res.statusCode).toBe(201);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).keepBackup).toBe(false);
    });
  });

  // ------------------------------------------------------------------ the copy

  describe("backupKeyVideos", () => {
    it("copies only flagged events, verifies the copy, and records it", async () => {
      const keep = await eventWithFile({ keep: true, content: "rare-clip" });
      const skip = await eventWithFile({ keep: false, content: "common-clip" });
      const r = await backupKeyVideos(prisma, storage, dest);
      expect(r).toMatchObject({ copied: 1, alreadyThere: 0, missing: [], failed: [] });
      expect(r.bytes).toBe("rare-clip".length);
      expect(await readFile(join(dest, `${keep.mediaId}.mov`), "utf8")).toBe("rare-clip");
      expect(existsSync(join(dest, `${skip.mediaId}.mov`))).toBe(false);
      expect(await backedUp(keep.mediaId)).toBe(true);
      expect(await backedUp(skip.mediaId)).toBe(false);
    });

    it("is idempotent: a second run has nothing to do", async () => {
      await eventWithFile({ keep: true });
      await backupKeyVideos(prisma, storage, dest);
      expect(await backupKeyVideos(prisma, storage, dest)).toMatchObject({ copied: 0, alreadyThere: 0, failed: [] });
    });

    it("dry run reports the work and changes nothing", async () => {
      const k = await eventWithFile({ keep: true, content: "12345" });
      const r = await backupKeyVideos(prisma, storage, dest, { dryRun: true });
      expect(r).toMatchObject({ copied: 1, bytes: 5 });
      expect(existsSync(dest)).toBe(false);
      expect(await backedUp(k.mediaId)).toBe(false);
    });

    it("a copy whose content does not match the import hash is discarded, not recorded, and reported", async () => {
      const bad = await eventWithFile({ keep: true, content: "corrupted-on-disk", hashOf: "what-it-was-at-import" });
      const good = await eventWithFile({ keep: true });
      const r = await backupKeyVideos(prisma, storage, dest);
      expect(r.copied).toBe(1); // the good one still goes through
      expect(r.failed).toHaveLength(1);
      expect(r.failed[0]).toMatchObject({ id: bad.mediaId });
      expect(await backedUp(bad.mediaId)).toBe(false);
      expect(await backedUp(good.mediaId)).toBe(true);
      expect(await readdir(dest)).toEqual([`${good.mediaId}.mov`]); // no half-written or bad file left behind
    });

    it("a missing original is reported by name and does not stop the others", async () => {
      const gone = await eventWithFile({ keep: true, stored: false });
      const ok = await eventWithFile({ keep: true });
      const r = await backupKeyVideos(prisma, storage, dest);
      expect(r.missing).toEqual(["x.mov"]);
      expect(r.copied).toBe(1);
      expect(await backedUp(gone.mediaId)).toBe(false);
      expect(await backedUp(ok.mediaId)).toBe(true);
    });

    it("a file left by an interrupted run is accepted only if it checks out", async () => {
      const a = await eventWithFile({ keep: true, content: "complete" });
      const b = await eventWithFile({ keep: true, content: "whole-file" });
      await mkdir(dest, { recursive: true });
      await writeFile(join(dest, `${a.mediaId}.mov`), "complete"); // right content, record missing
      await writeFile(join(dest, `${b.mediaId}.mov`), "trunc"); // cut short: must be replaced
      const r = await backupKeyVideos(prisma, storage, dest);
      expect(r).toMatchObject({ alreadyThere: 1, copied: 1, failed: [] });
      expect(await readFile(join(dest, `${b.mediaId}.mov`), "utf8")).toBe("whole-file");
    });

    it("skips deleted media, and unflagging after the copy keeps the copy", async () => {
      const k = await eventWithFile({ keep: true });
      await prisma.media.update({ where: { id: k.mediaId }, data: { deletedAt: new Date() } });
      expect((await backupKeyVideos(prisma, storage, dest)).copied).toBe(0);

      await prisma.media.update({ where: { id: k.mediaId }, data: { deletedAt: null } });
      await backupKeyVideos(prisma, storage, dest);
      await put(k.eventId, false);
      expect(existsSync(join(dest, `${k.mediaId}.mov`))).toBe(true);
      expect(await backedUp(k.mediaId)).toBe(true);
    });
  });

  // ------------------------------------------------------------------ regrouping

  describe("the flag survives event regrouping", () => {
    const at = (iso: string) => ({ takenAt: new Date(`2026-07-22T${iso}Z`), durationSec: 20 });
    const addMedia = (iso: string) => prisma.media.create({ data: { ...plainMedia(w.depA.id), ...at(iso) } });
    const eventOf = async (mediaId: string) => (await prisma.media.findUniqueOrThrow({ where: { id: mediaId } })).eventId!;
    const flagged = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).keepBackup;

    it("merge: a flagged event merged into an unflagged one makes the result flagged", async () => {
      const a = await addMedia("02:00:00");
      const b = await addMedia("02:01:30");
      await rebuildEvents(prisma, w.depA.id);
      await put(await eventOf(b.id), true);
      await addMedia("02:00:50"); // bridges the gap
      await rebuildEvents(prisma, w.depA.id);
      const merged = await eventOf(a.id);
      expect(await eventOf(b.id)).toBe(merged);
      expect(await flagged(merged)).toBe(true);
    });

    it("split: both halves stay flagged (over-keeping is safe, losing a key video is not)", async () => {
      const a = await addMedia("02:00:00");
      await addMedia("02:00:25");
      const c2 = await addMedia("02:00:50");
      await rebuildEvents(prisma, w.depA.id);
      const e = await eventOf(a.id);
      await put(e, true);
      await prisma.media.update({ where: { id: c2.id }, data: at("05:00:00") });
      await rebuildEvents(prisma, w.depA.id);
      expect(await eventOf(c2.id)).not.toBe(e);
      expect(await flagged(e)).toBe(true);
      expect(await flagged(await eventOf(c2.id))).toBe(true);
    });

    it("an unflagged event never becomes flagged by regrouping", async () => {
      const a = await addMedia("02:00:00");
      await rebuildEvents(prisma, w.depA.id);
      await rebuildEvents(prisma, w.depA.id);
      expect(await flagged(await eventOf(a.id))).toBe(false);
    });
  });
});
