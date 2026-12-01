import { LocalStorage } from "@ctm/core";
import { rebuildEvents } from "@ctm/services";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("batch curation: states and the archive lock", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let editor: string;
  let viewer: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-curation-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    editor = await login(app, "editor@example.com");
    viewer = await login(app, "viewer@example.com");
  });

  const batch = (over: Record<string, unknown> = {}) =>
    prisma.importBatch.create({ data: { deploymentId: w.depA.id, status: "DONE", source: "LOCAL_INBOX", ...over } });
  const media = (batchId: string, iso: string, rawIso = "2026-07-22T10:00:00") =>
    prisma.media.create({
      data: {
        ...plainMedia(w.depA.id),
        batchId,
        takenAt: new Date(`${iso}Z`),
        cameraTimeRaw: new Date(`${rawIso}Z`),
        containerTime: new Date(`${rawIso}Z`), // a recompute re-derives from this
        durationSec: 20,
      },
    });
  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, cookie = editor) =>
    app.inject({ method, url, headers: { cookie }, ...(payload === undefined ? {} : { payload: payload as object }) });

  /** A batch with one tagged-able event; returns ids to poke at. */
  async function withEvent(over: Record<string, unknown> = {}, iso = "2026-07-22T02:00:00") {
    const b = await batch(over);
    const m = await media(b.id, iso);
    await rebuildEvents(prisma, w.depA.id);
    const ev = await prisma.event.findFirstOrThrow({ where: { batchId: b.id } });
    return { b, m, ev };
  }
  const archive = async (id: string) => {
    expect((await call("POST", `/api/batches/${id}/complete`)).statusCode).toBe(200);
    expect((await call("POST", `/api/batches/${id}/archive`)).statusCode).toBe(200);
  };

  describe("transitions", () => {
    it("walks IN_PROGRESS -> COMPLETED -> ARCHIVED, and reopen goes back and clears the marks", async () => {
      const b = await batch({ name: "20260701-0901" });
      const done = await call("POST", `/api/batches/${b.id}/complete`);
      expect(done.statusCode).toBe(200);
      expect(done.json()).toMatchObject({ curation: "COMPLETED" });
      expect(done.json().completedAt).toBeTruthy();
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } })).completedById).toBe(w.editor.id);

      const arch = await call("POST", `/api/batches/${b.id}/archive`);
      expect(arch.json()).toMatchObject({ curation: "ARCHIVED" });
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } })).archivedById).toBe(w.editor.id);

      const back = await call("POST", `/api/batches/${b.id}/reopen`);
      expect(back.json()).toMatchObject({ curation: "IN_PROGRESS", completedAt: null, archivedAt: null });
      const row = await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } });
      expect([row.completedById, row.archivedById]).toEqual([null, null]);
    });

    it("refuses a step that does not follow from the current state", async () => {
      const b = await batch();
      expect((await call("POST", `/api/batches/${b.id}/archive`)).statusCode).toBe(409); // not completed yet
      expect((await call("POST", `/api/batches/${b.id}/reopen`)).statusCode).toBe(409); // nothing to reopen
      await call("POST", `/api/batches/${b.id}/complete`);
      const again = await call("POST", `/api/batches/${b.id}/complete`);
      expect(again.statusCode).toBe(409);
      expect(again.json().error).toBe("invalid_transition");
    });

    it("needs an editor; a viewer or a stranger is turned away", async () => {
      const b = await batch();
      expect((await call("POST", `/api/batches/${b.id}/complete`, undefined, viewer)).statusCode).toBe(403);
      const outsider = await login(app, "outsider@example.com");
      expect((await call("POST", `/api/batches/${b.id}/complete`, undefined, outsider)).statusCode).toBe(404);
      expect((await call("POST", `/api/batches/00000000-0000-4000-8000-000000000000/complete`)).statusCode).toBe(404);
      expect((await call("POST", `/api/batches/not-a-uuid/complete`)).statusCode).toBe(404);
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } })).curation).toBe("IN_PROGRESS");
    });

    it("writes an audit entry for every change of state", async () => {
      const b = await batch();
      await call("POST", `/api/batches/${b.id}/complete`);
      await call("POST", `/api/batches/${b.id}/archive`);
      await call("POST", `/api/batches/${b.id}/reopen`);
      const logs = await prisma.auditLog.findMany({ where: { entityId: b.id }, orderBy: { createdAt: "asc" } });
      expect(logs.map((l) => l.action)).toEqual(["batch.complete", "batch.archive", "batch.reopen"]);
      expect(logs[2]!.detail).toMatchObject({ from: "ARCHIVED", to: "IN_PROGRESS" });
    });

    it("the batch list reports the state and when it changed", async () => {
      const b = await batch({ name: "20260701-0901", retrievedOn: new Date("2026-09-01T00:00:00Z") });
      await media(b.id, "2026-07-22T02:00:00");
      await archive(b.id);
      const r = (await call("GET", `/api/projects/${w.projectA.id}/batches`, undefined, viewer)).json();
      expect(r.batches[0]).toMatchObject({ id: b.id, curation: "ARCHIVED" });
      expect(r.batches[0].archivedAt).toBeTruthy();
    });
  });

  describe("rename and collection day", () => {
    it("renames a batch and changes its collection day", async () => {
      const b = await batch({ name: "20260701-0901", retrievedOn: new Date("2026-09-01T00:00:00Z") });
      const r = await call("PATCH", `/api/batches/${b.id}`, { name: "  20260701-0902 ", retrievedOn: "2026-09-02" });
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({ name: "20260701-0902", retrievedOn: "2026-09-02" });
    });

    it("keeps names unique per camera, but another camera may reuse one", async () => {
      await batch({ name: "A" });
      const b2 = await batch({ name: "B" });
      const clash = await call("PATCH", `/api/batches/${b2.id}`, { name: "A" });
      expect(clash.statusCode).toBe(409);
      expect(clash.json().error).toBe("name_taken");
      // same name it already has is not a clash with itself
      expect((await call("PATCH", `/api/batches/${b2.id}`, { name: "B" })).statusCode).toBe(200);
    });

    it("rejects an empty change, a bad date and a viewer", async () => {
      const b = await batch({ name: "A" });
      expect((await call("PATCH", `/api/batches/${b.id}`, {})).statusCode).toBe(400);
      expect((await call("PATCH", `/api/batches/${b.id}`, { retrievedOn: "2026-13-40" })).statusCode).toBe(400);
      expect((await call("PATCH", `/api/batches/${b.id}`, { name: "" })).statusCode).toBe(400);
      expect((await call("PATCH", `/api/batches/${b.id}`, { name: "x" }, viewer)).statusCode).toBe(403);
    });

    it("cannot rename an archived batch until it is reopened", async () => {
      const b = await batch({ name: "A" });
      await archive(b.id);
      const r = await call("PATCH", `/api/batches/${b.id}`, { name: "Z" });
      expect(r.statusCode).toBe(409);
      expect(r.json().error).toBe("batch_archived");
      await call("POST", `/api/batches/${b.id}/reopen`);
      expect((await call("PATCH", `/api/batches/${b.id}`, { name: "Z" })).statusCode).toBe(200);
    });
  });

  describe("archive lock", () => {
    it("every tagging write on an archived batch answers 409 batch_archived", async () => {
      const { b, m, ev } = await withEvent();
      const ob = await prisma.observation.create({
        data: { eventId: ev.id, observationType: "blank", observationLevel: "event", classificationMethod: "human" },
      });
      await archive(b.id);

      const attempts = [
        call("POST", `/api/events/${ev.id}/observations`, { type: "blank" }),
        call("PATCH", `/api/observations/${ob.id}`, { type: "human" }),
        call("DELETE", `/api/observations/${ob.id}`),
        call("PUT", `/api/events/${ev.id}/keep-backup`, { keep: true }),
        call("PATCH", `/api/media/${m.id}/annotation`, { rating: 5 }),
        call("POST", `/api/deployments/${w.depA.id}/events/mark-blank`, { eventIds: [ev.id] }),
      ];
      for (const r of await Promise.all(attempts)) {
        expect(r.statusCode).toBe(409);
        expect(r.json().error).toBe("batch_archived");
      }
      // nothing changed
      expect(await prisma.observation.count({ where: { eventId: ev.id } })).toBe(1);
      expect((await prisma.observation.findUniqueOrThrow({ where: { id: ob.id } })).observationType).toBe("blank");
      expect((await prisma.event.findUniqueOrThrow({ where: { id: ev.id } })).keepBackup).toBe(false);
      expect((await prisma.media.findUniqueOrThrow({ where: { id: m.id } })).rating).toBeNull();
    });

    it("after the unlock the same writes work again", async () => {
      const { b, m, ev } = await withEvent();
      await archive(b.id);
      await call("POST", `/api/batches/${b.id}/reopen`);
      expect((await call("POST", `/api/events/${ev.id}/observations`, { type: "blank" })).statusCode).toBe(201);
      expect((await call("PUT", `/api/events/${ev.id}/keep-backup`, { keep: true })).statusCode).toBe(200);
      expect((await call("PATCH", `/api/media/${m.id}/annotation`, { rating: 4 })).statusCode).toBe(200);
    });

    it("a completed (not archived) batch can still be edited", async () => {
      const { b, ev } = await withEvent();
      await call("POST", `/api/batches/${b.id}/complete`);
      expect((await call("POST", `/api/events/${ev.id}/observations`, { type: "blank" })).statusCode).toBe(201);
    });

    it("only the archived batch is locked: a sibling batch of the same deployment stays editable", async () => {
      const locked = await withEvent({ name: "L" }, "2026-07-22T02:00:00");
      const open = await withEvent({ name: "O" }, "2026-07-23T02:00:00");
      await archive(locked.b.id);
      expect((await call("POST", `/api/events/${locked.ev.id}/observations`, { type: "blank" })).statusCode).toBe(409);
      expect((await call("POST", `/api/events/${open.ev.id}/observations`, { type: "blank" })).statusCode).toBe(201);
    });

    it("mark-blank refuses the whole request when one chosen event is locked, tagging nothing", async () => {
      const locked = await withEvent({ name: "L" }, "2026-07-22T02:00:00");
      const open = await withEvent({ name: "O" }, "2026-07-23T02:00:00");
      await archive(locked.b.id);
      const r = await call("POST", `/api/deployments/${w.depA.id}/events/mark-blank`, { eventIds: [locked.ev.id, open.ev.id] });
      expect(r.statusCode).toBe(409);
      expect(await prisma.observation.count({ where: { eventId: open.ev.id, observationType: "blank" } })).toBe(0);
    });

    it("reading, searching and the event list still work on an archived batch", async () => {
      const { b } = await withEvent();
      await archive(b.id);
      const ev = await call("GET", `/api/deployments/${w.depA.id}/events?batchId=${b.id}`, undefined, viewer);
      expect(ev.statusCode).toBe(200);
      expect(ev.json().events).toHaveLength(1);
    });
  });

  describe("archived batches are left out of recalculation", () => {
    it("rebuilding events does not regroup the files of an archived batch", async () => {
      const locked = await withEvent({ name: "L" }, "2026-07-22T02:00:00");
      const other = await withEvent({ name: "O" }, "2026-07-25T02:00:00");
      await archive(locked.b.id);
      // a file added later to the archived batch, 10 s from the first one, would normally join its event
      const extra = await media(locked.b.id, "2026-07-22T02:00:10");
      await rebuildEvents(prisma, w.depA.id);
      expect((await prisma.media.findUniqueOrThrow({ where: { id: extra.id } })).eventId).toBeNull(); // untouched
      expect((await prisma.media.findUniqueOrThrow({ where: { id: locked.m.id } })).eventId).toBe(locked.ev.id);
      expect(await prisma.event.findUnique({ where: { id: locked.ev.id } })).not.toBeNull();
      expect(await prisma.event.findUnique({ where: { id: other.ev.id } })).not.toBeNull();
    });

    it("the archived batch's events keep their tags through a rebuild", async () => {
      const { b, ev } = await withEvent();
      await prisma.observation.create({
        data: { eventId: ev.id, observationType: "human", observationLevel: "event", classificationMethod: "human" },
      });
      await archive(b.id);
      await rebuildEvents(prisma, w.depA.id);
      expect(await prisma.observation.count({ where: { eventId: ev.id } })).toBe(1);
    });
  });

  describe("time corrections and the lock", () => {
    const apply = (input: unknown) => call("POST", `/api/deployments/${w.depA.id}/corrections`, { input });

    it("a correction that would reach an archived file is refused, and nothing is saved", async () => {
      const locked = await withEvent({ name: "L" }); // raw 2026-07-22
      await archive(locked.b.id);
      const r = await apply({ method: "SHIFT", offsetSec: 3600 }); // no range = every file
      expect(r.statusCode).toBe(409);
      expect(r.json().error).toBe("batch_archived");
      expect(await prisma.timeCorrection.count()).toBe(0);
    });

    it("a correction limited to other days still works, and the archived file keeps its time", async () => {
      const locked = await withEvent({ name: "L" }); // raw 2026-07-22
      const open = await batch({ name: "O" });
      const fresh = await media(open.id, "2026-08-01T02:00:00", "2026-08-01T10:00:00");
      await archive(locked.b.id);
      const before = (await prisma.media.findUniqueOrThrow({ where: { id: locked.m.id } })).takenAt;
      const r = await apply({ method: "SHIFT", offsetSec: 3600, rawFrom: "2026-07-31T00:00:00.000Z" });
      expect(r.statusCode).toBe(201);
      expect((await prisma.media.findUniqueOrThrow({ where: { id: locked.m.id } })).takenAt).toEqual(before);
      expect((await prisma.media.findUniqueOrThrow({ where: { id: fresh.id } })).appliedOffsetSec).toBe(3600);
    });

    describe("limited to one batch", () => {
      // two cards of the same camera whose raw clocks overlap in time: a range alone could not tell them apart
      async function twoBatches() {
        const a = await batch({ name: "A" });
        const b = await batch({ name: "B" });
        const ma = await media(a.id, "2026-08-01T02:00:00", "2026-08-01T10:00:00");
        const mb = await media(b.id, "2026-08-01T02:30:00", "2026-08-01T10:30:00");
        return { a, b, ma, mb };
      }
      const offsetOf = async (id: string) => (await prisma.media.findUniqueOrThrow({ where: { id } })).appliedOffsetSec;
      const body = (batchId: string | undefined, over: object = {}) => ({
        input: { method: "SHIFT", offsetSec: 3600, ...over },
        ...(batchId ? { batchId } : {}),
      });
      const post = (payload: object) => call("POST", `/api/deployments/${w.depA.id}/corrections`, payload);

      it("moves only that batch's files, though the other's raw times fall in the same range", async () => {
        const { a, ma, mb } = await twoBatches();
        const r = await post(body(a.id));
        expect(r.statusCode).toBe(201);
        expect(r.json().affected).toBe(1);
        expect(await offsetOf(ma.id)).toBe(3600);
        expect(await offsetOf(mb.id)).toBe(0);
      });

      it("without a batch it still moves both", async () => {
        const { ma, mb } = await twoBatches();
        expect((await post(body(undefined))).json().affected).toBe(2);
        expect([await offsetOf(ma.id), await offsetOf(mb.id)]).toEqual([3600, 3600]);
      });

      it("keeps the batch in the stored scope, so a later recompute and the list agree", async () => {
        const { a, mb } = await twoBatches();
        const id = (await post(body(a.id))).json().correctionId as string;
        const row = await prisma.timeCorrection.findUniqueOrThrow({ where: { id } });
        expect((row.scope as { batchId?: string }).batchId).toBe(a.id);
        const list = (await call("GET", `/api/deployments/${w.depA.id}/corrections`, undefined, viewer)).json();
        expect(list[0].scope.batchId).toBe(a.id);
        // a new file imported into the other batch later is not picked up by a's correction
        const later = await media((await batch({ name: "C" })).id, "2026-08-01T03:00:00", "2026-08-01T11:00:00");
        const { recomputeDeploymentTimes } = await import("@ctm/services");
        await recomputeDeploymentTimes(prisma, w.depA.id);
        expect(await offsetOf(later.id)).toBe(0);
        expect(await offsetOf(mb.id)).toBe(0);
      });

      it("reverting a batch-scoped correction puts only that batch back", async () => {
        const { a, ma, mb } = await twoBatches();
        await post(body(undefined, { offsetSec: 60 })); // both +60
        const id = (await post(body(a.id))).json().correctionId as string; // the newer one wins for a
        expect(await offsetOf(ma.id)).toBe(3600);
        expect(await offsetOf(mb.id)).toBe(60);
        expect((await call("POST", `/api/corrections/${id}/revert`)).statusCode).toBe(200);
        expect([await offsetOf(ma.id), await offsetOf(mb.id)]).toEqual([60, 60]);
      });

      it("refuses a batch of another deployment or a made-up id, saving nothing", async () => {
        const { ma } = await twoBatches();
        const other = await prisma.importBatch.create({ data: { deploymentId: w.depB.id, status: "DONE", source: "LOCAL_INBOX" } });
        expect((await post(body(other.id))).statusCode).toBe(422);
        expect((await post(body("00000000-0000-4000-8000-000000000000"))).statusCode).toBe(422);
        expect((await post(body("not-a-uuid"))).statusCode).toBe(400);
        expect(await prisma.timeCorrection.count()).toBe(0);
        expect(await offsetOf(ma.id)).toBe(0);
      });

      it("an anchor from another batch cannot be used", async () => {
        const { a, mb } = await twoBatches();
        const r = await post({ input: { method: "ANCHOR", anchorId: mb.id, trueWall: "2026-08-01T10:00:00.000Z" }, batchId: a.id });
        expect(r.statusCode).toBe(422);
      });

      it("an archived batch refuses its own correction, while a sibling batch can still be corrected", async () => {
        const { a, b, ma, mb } = await twoBatches();
        await archive(a.id);
        expect((await post(body(a.id))).statusCode).toBe(409);
        expect((await post(body(b.id))).statusCode).toBe(201); // no range check against a: it is limited to b
        expect(await offsetOf(mb.id)).toBe(3600);
        expect(await offsetOf(ma.id)).toBe(0);
      });
    });

    it("reverting a correction that covers an archived file is refused until the batch is reopened", async () => {
      const locked = await withEvent({ name: "L" });
      const applied = await apply({ method: "SHIFT", offsetSec: 3600 });
      expect(applied.statusCode).toBe(201);
      await archive(locked.b.id);
      const id = applied.json().correctionId as string;
      const refused = await call("POST", `/api/corrections/${id}/revert`);
      expect(refused.statusCode).toBe(409);
      expect((await prisma.timeCorrection.findUniqueOrThrow({ where: { id } })).revertedAt).toBeNull();
      await call("POST", `/api/batches/${locked.b.id}/reopen`);
      expect((await call("POST", `/api/corrections/${id}/revert`)).statusCode).toBe(200);
    });
  });
});
