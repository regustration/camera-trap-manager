// Batches of a project: one batch = one SD card of one camera. The list drives the sidebar's batch picker and the
// batch management page; the other routes rename a batch and move it through its curation states.
//   GET  /api/projects/:id/batches
//   PATCH /api/batches/:id                      rename / start day / collection day / camera (not once archived)
//   POST /api/batches/:id/complete | archive | reopen   (reopen is also the unlock)
import { otherCameraRead } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { batchesOfCamera } from "@ctm/services";
import { authorize } from "./auth/authz.ts";
import { asDate } from "./placement.ts";

/** An event still to tag: no observation other than "unclassified" (the rule the events tab and dashboard use). */
export const untaggedWhere = { observations: { none: { observationType: { not: "unclassified" } } } } as const;

/** Events and events still to tag, per batch. */
export async function eventCountsByBatch(prisma: PrismaClient, batchIds: string[]) {
  const [all, untagged] = await Promise.all([
    prisma.event.groupBy({ by: ["batchId"], where: { batchId: { in: batchIds } }, _count: true }),
    prisma.event.groupBy({ by: ["batchId"], where: { batchId: { in: batchIds }, ...untaggedWhere }, _count: true }),
  ]);
  const total = new Map(all.map((r) => [r.batchId!, r._count]));
  const open = new Map(untagged.map((r) => [r.batchId!, r._count]));
  return (id: string) => ({ eventCount: total.get(id) ?? 0, untaggedEventCount: open.get(id) ?? 0 });
}

/**
 * Archived batches are locked (tagging, corrections, notes). Call this before a write: when it returns true the 409
 * has been sent and the caller just stops. `ids` may hold nulls (a file or event without a batch is never locked).
 */
export async function lockedBatch(
  prisma: PrismaClient,
  reply: FastifyReply,
  ids: ReadonlyArray<string | null | undefined>,
): Promise<boolean> {
  const real = [...new Set(ids.filter((id): id is string => !!id))];
  if (!real.length) return false;
  const n = await prisma.importBatch.count({ where: { id: { in: real }, curation: "ARCHIVED" } });
  if (!n) return false;
  reply.code(409).send({ error: "batch_archived", message: "此批次已歸檔，需先解鎖才能修改" });
  return true;
}

const patchBody = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    retrievedOn: z.iso.date().optional(),
    startedOn: z.iso.date().optional(),
    cameraId: z.uuid().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: "沒有要修改的欄位" });

export function registerBatchRoutes(app: FastifyInstance, prisma: PrismaClient) {
  const loadBatch = (id: string) =>
    prisma.importBatch.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        curation: true,
        startedOn: true,
        retrievedOn: true,
        cameraId: true,
        deployment: { select: { id: true, projectId: true, cameraId: true } },
      },
    });

  /** The state of a batch after a change, in the shape the list uses. */
  const stateOf = (b: { id: string; name: string | null; startedOn: Date | null; retrievedOn: Date | null; curation: string; completedAt: Date | null; archivedAt: Date | null }) => ({
    id: b.id,
    name: b.name,
    startedOn: b.startedOn?.toISOString().slice(0, 10) ?? null,
    retrievedOn: b.retrievedOn?.toISOString().slice(0, 10) ?? null,
    curation: b.curation,
    completedAt: b.completedAt,
    archivedAt: b.archivedAt,
  });

  /** Rename / change the days or the camera. Locked once archived (reopen first). */
  app.patch<{ Params: { id: string } }>("/api/batches/:id", async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(404).send({ error: "not_found" });
    const batch = await loadBatch(req.params.id);
    const who = await authorize(prisma, req, reply, batch?.deployment?.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = patchBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "名稱需為 1 到 60 字，日期格式為 YYYY-MM-DD" });
    if (await lockedBatch(prisma, reply, [batch!.id])) return reply;
    const { name, retrievedOn, startedOn, cameraId } = parsed.data;
    const started = startedOn ?? batch!.startedOn?.toISOString().slice(0, 10);
    const retrieved = retrievedOn ?? batch!.retrievedOn?.toISOString().slice(0, 10);
    if ((startedOn || retrievedOn) && started && retrieved && started > retrieved) {
      return reply.code(400).send({ error: "invalid_start", message: `開始日 ${started} 晚於回收日 ${retrieved}` });
    }
    if (cameraId !== undefined) {
      const camera = await prisma.camera.findUnique({ where: { id: cameraId }, select: { projectId: true } });
      if (camera?.projectId !== batch!.deployment!.projectId) return reply.code(400).send({ error: "invalid_camera", message: "找不到這台相機" });
    }
    // Names are unique per camera: check the camera the batch will be on, under the name it will have.
    const wasCamera = batch!.cameraId ?? batch!.deployment!.cameraId;
    const newName = name ?? batch!.name;
    if (newName && (newName !== batch!.name || (cameraId !== undefined && cameraId !== wasCamera))) {
      const taken = await prisma.importBatch.findFirst({
        where: { id: { not: batch!.id }, name: newName, ...batchesOfCamera(cameraId ?? wasCamera) },
        select: { id: true },
      });
      if (taken) return reply.code(409).send({ error: "name_taken", message: "這台相機已經有同名的批次" });
    }
    const updated = await prisma.importBatch.update({
      where: { id: batch!.id },
      data: {
        ...(name === undefined ? {} : { name }),
        ...(retrievedOn === undefined ? {} : { retrievedOn: asDate(retrievedOn) }),
        ...(startedOn === undefined ? {} : { startedOn: asDate(startedOn) }),
        ...(cameraId === undefined ? {} : { cameraId }),
      },
    });
    await prisma.auditLog.create({
      data: { userId: who.userId, action: "batch.update", entity: "ImportBatch", entityId: batch!.id, detail: { name, retrievedOn, startedOn, cameraId, was: batch!.name, wasCamera } },
    });
    return stateOf(updated);
  });

  /**
   * Curation transitions: IN_PROGRESS -> COMPLETED -> ARCHIVED, and back to IN_PROGRESS ("reopen", which is also the
   * unlock of an archived batch). Archiving and unlocking are the ones that matter later, so both are audited,
   * along with completing.
   */
  const transition = (
    path: "complete" | "archive" | "reopen",
    from: readonly ("IN_PROGRESS" | "COMPLETED" | "ARCHIVED")[],
    data: (userId: string) => Record<string, unknown>,
  ) =>
    app.post<{ Params: { id: string } }>(`/api/batches/:id/${path}`, async (req, reply) => {
      if (!z.uuid().safeParse(req.params.id).success) return reply.code(404).send({ error: "not_found" });
      const batch = await loadBatch(req.params.id);
      const who = await authorize(prisma, req, reply, batch?.deployment?.projectId, "EDITOR");
      if (!who) return reply;
      if (!from.includes(batch!.curation)) {
        return reply.code(409).send({ error: "invalid_transition", message: `目前狀態（${batch!.curation}）不能執行這個動作`, curation: batch!.curation });
      }
      const updated = await prisma.importBatch.update({ where: { id: batch!.id }, data: data(who.userId) });
      await prisma.auditLog.create({
        data: { userId: who.userId, action: `batch.${path}`, entity: "ImportBatch", entityId: batch!.id, detail: { from: batch!.curation, to: updated.curation } },
      });
      return stateOf(updated);
    });
  transition("complete", ["IN_PROGRESS"], (userId) => ({ curation: "COMPLETED", completedAt: new Date(), completedById: userId }));
  transition("archive", ["COMPLETED"], (userId) => ({ curation: "ARCHIVED", archivedAt: new Date(), archivedById: userId }));
  transition("reopen", ["COMPLETED", "ARCHIVED"], () => ({
    curation: "IN_PROGRESS",
    completedAt: null,
    completedById: null,
    archivedAt: null,
    archivedById: null,
  }));

  app.get<{ Params: { id: string } }>("/api/projects/:id/batches", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    // Only batches that have a deployment: an inbox batch still waiting for assignment has nothing to tag yet.
    const batches = await prisma.importBatch.findMany({
      where: { deployment: { projectId: req.params.id } },
      orderBy: [{ retrievedOn: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        startedOn: true,
        retrievedOn: true,
        camera: { select: { id: true, name: true, overlayName: true } },
        curation: true,
        completedAt: true,
        archivedAt: true,
        status: true,
        source: true,
        createdAt: true,
        deployment: { select: { id: true, locationName: true, timezone: true, camera: { select: { id: true, name: true, overlayName: true } } } },
      },
    });
    const ids = batches.map((b) => b.id);
    const [media, counts, suspect, names, cameras] = await Promise.all([
      prisma.media.groupBy({
        by: ["batchId"],
        where: { batchId: { in: ids }, deletedAt: null },
        _count: true,
        _min: { takenAt: true },
        _max: { takenAt: true },
      }),
      eventCountsByBatch(prisma, ids),
      // the sidebar's 待校時 number: files whose time still looks wrong, per batch (no file rows leave the server)
      prisma.media.groupBy({ by: ["batchId"], where: { batchId: { in: ids }, deletedAt: null, timeStatus: "SUSPECT" }, _count: true }),
      // the camera name burned into the picture: tells a card that was shot with another camera
      prisma.media.groupBy({ by: ["batchId", "overlayCameraName"], where: { batchId: { in: ids }, deletedAt: null, overlayCameraName: { not: null } }, _count: true }),
      prisma.camera.findMany({ where: { projectId: req.params.id }, select: { id: true, name: true, overlayName: true } }),
    ]);
    const suspectOf = new Map(suspect.map((r) => [r.batchId!, r._count]));
    const mediaOf = new Map(media.map((r) => [r.batchId!, r]));
    return {
      batches: batches.map((b) => {
        const m = mediaOf.get(b.id);
        return {
          id: b.id,
          name: b.name,
          startedOn: b.startedOn?.toISOString().slice(0, 10) ?? null,
          retrievedOn: b.retrievedOn?.toISOString().slice(0, 10) ?? null,
          curation: b.curation,
          completedAt: b.completedAt,
          archivedAt: b.archivedAt,
          status: b.status,
          deploymentId: b.deployment!.id,
          timezone: b.deployment!.timezone,
          locationName: b.deployment!.locationName,
          cameraId: (b.camera ?? b.deployment!.camera).id,
          cameraName: (b.camera ?? b.deployment!.camera).name,
          otherCamera: otherCameraRead(
            names.filter((n) => n.batchId === b.id).map((n) => ({ name: n.overlayCameraName, count: n._count })),
            (b.camera ?? b.deployment!.camera).overlayName,
            cameras,
          ),
          mediaCount: m?._count ?? 0,
          firstAt: m?._min.takenAt ?? null,
          lastAt: m?._max.takenAt ?? null,
          suspectCount: suspectOf.get(b.id) ?? 0,
          ...counts(b.id),
        };
      }),
    };
  });
}
