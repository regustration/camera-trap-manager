// Collection schedule, field trips and inspections (P8).
//   * The schedule belongs to a deployment (cycle in months, next collection day, status). Days are plain
//     "YYYY-MM-DD"; "today" is judged in the deployment's own IANA zone.
//   * A trip is one outing; each deployment visited on it has one FieldVisit, saved on its own, so a failure at one
//     station never touches another.
//   * Reading needs VIEWER; scheduling, trips, inspections and photos need ADMIN. Ids are always checked against the
//     project of the resource they belong to, so an id from another project is a 404.
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dueState, isCalendarDay, suggestNext, todayIn, type DueState } from "@ctm/core";
import type { Prisma, PrismaClient } from "@ctm/db";
import type { Storage } from "@ctm/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { tripReminders } from "./trip-reminders.ts";
import { authorize } from "./auth/authz.ts";
import { batchSelect, batchView, importStateOf, loadCompleteness, type BatchBrief } from "./visit-link.ts";

const day = z.string().refine(isCalendarDay, "日期不存在或格式不正確（YYYY-MM-DD）");
const toDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const fromDay = (s: string) => new Date(`${s}T00:00:00Z`);

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTOS_PER_VISIT = 10;
const PHOTO_TYPES: Record<string, { ext: string; magic: (b: Buffer) => boolean }> = {
  "image/jpeg": { ext: "jpg", magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": { ext: "png", magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/webp": { ext: "webp", magic: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
};

const scheduleStatus = z.enum(["ACTIVE", "PAUSED", "ENDED"]);
const visitResult = z.enum(["COLLECTED", "NO_DATA", "NOT_REACHED"]);

const scheduleBody = z
  .object({
    retrievalMonths: z.number().int().min(1).max(12).nullable().optional(),
    nextRetrievalOn: day.nullable().optional(),
    scheduleStatus: scheduleStatus.optional(),
    note: z.string().trim().max(200).optional(),
    version: z.number().int().min(0).optional(),
    confirmCurrent: z.boolean().optional(),
  })
  .refine((b) => b.retrievalMonths !== undefined || b.nextRetrievalOn !== undefined || b.scheduleStatus !== undefined || b.confirmCurrent === true, "沒有要修改的欄位");

const visitBody = z.object({
  version: z.number().int().min(0),
  actualOn: day,
  result: visitResult,
  sdSwapped: z.boolean().default(false),
  batterySwapped: z.boolean().default(false),
  issues: z.array(z.string().trim().min(1).max(50)).max(10).default([]),
  batteryPercent: z.number().int().min(0).max(100).nullable().optional(),
  clockOffsetSec: z.number().int().min(-31_536_000).max(31_536_000).nullable().optional(),
  scheduleAfter: scheduleStatus.default("ACTIVE"),
  nextRetrievalOn: day.nullable().optional(),
  /** The cycle chosen on the form; kept on the deployment when this visit sets the schedule. */
  retrievalMonths: z.number().int().min(1).max(12).nullable().optional(),
  scheduleVersion: z.number().int().min(0).optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

type Deps = { prisma: PrismaClient; storage: Storage };

export function registerTripRoutes(app: FastifyInstance, { prisma, storage }: Deps) {
  const audit = (db: Prisma.TransactionClient | PrismaClient, userId: string, action: string, entity: string, entityId: string, detail?: object) =>
    db.auditLog.create({ data: { userId, action, entity, entityId, detail } });

  const deploymentView = (d: { id: string; locationName: string | null; timezone: string; camera: { name: string; brand: string } }) => ({
    id: d.id,
    cameraName: d.camera.name,
    brand: d.camera.brand,
    locationName: d.locationName,
    timezone: d.timezone,
  });

  const visitView = (v: {
    id: string; tripId: string; deploymentId: string; status: string; dueOn: Date | null; actualOn: Date | null; result: string | null;
    sdSwapped: boolean; batterySwapped: boolean; issues: string[]; batteryPercent: number | null; clockOffsetSec: number | null;
    scheduleAfter: string | null; nextRetrievalOn: Date | null; scheduleApplied: boolean; notes: string | null; version: number;
    savedAt: Date | null; importBatchId: string | null; photos?: { id: string; filename: string; sizeBytes: number }[];
    importBatch?: BatchBrief | null;
  }) => ({
    id: v.id,
    tripId: v.tripId,
    deploymentId: v.deploymentId,
    status: v.status,
    dueOn: toDay(v.dueOn),
    actualOn: toDay(v.actualOn),
    result: v.result,
    sdSwapped: v.sdSwapped,
    batterySwapped: v.batterySwapped,
    issues: v.issues,
    batteryPercent: v.batteryPercent,
    clockOffsetSec: v.clockOffsetSec,
    scheduleAfter: v.scheduleAfter,
    nextRetrievalOn: toDay(v.nextRetrievalOn),
    scheduleApplied: v.scheduleApplied,
    notes: v.notes,
    version: v.version,
    savedAt: v.savedAt,
    importBatchId: v.importBatchId,
    importState: importStateOf(v, v.importBatch ?? null),
    importBatch: batchView(v.importBatch ?? null),
    photos: v.photos?.map((p) => ({ id: p.id, filename: p.filename, sizeBytes: p.sizeBytes })) ?? [],
  });

  // ------------------------------------------------------------------ schedule overview (dashboard)

  app.get<{ Params: { id: string } }>("/api/projects/:id/schedule", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const [project, deployments] = await Promise.all([
      prisma.project.findUnique({ where: { id: req.params.id }, select: { reminderLeadDays: true } }),
      prisma.deployment.findMany({
        where: { projectId: req.params.id },
        include: { camera: { select: { name: true, brand: true } } },
        orderBy: [{ camera: { name: "asc" } }, { id: "asc" }],
      }),
    ]);
    const lead = project?.reminderLeadDays ?? 7;
    const now = new Date();
    const items = deployments.map((d) => {
      const today = todayIn(d.timezone, now);
      const next = toDay(d.nextRetrievalOn);
      const stopped = d.scheduleStatus !== "ACTIVE";
      const state: DueState | "stopped" = stopped ? "stopped" : dueState(next, today, lead);
      return {
        ...deploymentView(d),
        scheduleStatus: d.scheduleStatus,
        retrievalMonths: d.retrievalMonths,
        version: d.scheduleVersion,
        nextRetrievalOn: next,
        lastVisitOn: toDay(d.lastVisitOn),
        today,
        state,
      };
    });
    const count = (s: string) => items.filter((i) => i.state === s).length;
    // Outings with a station still waiting for its record: shown beside, not added to, the per-deployment reminders.
    const open = await prisma.fieldTrip.findMany({
      where: { projectId: req.params.id, visits: { some: { status: "PENDING" } } },
      orderBy: [{ plannedOn: "asc" }, { id: "asc" }],
      select: { id: true, plannedOn: true, visits: { orderBy: { id: "asc" }, select: { status: true, deployment: { select: { timezone: true, locationName: true, camera: { select: { name: true } } } } } } },
    });
    return {
      leadDays: lead,
      trips: tripReminders(open, lead, now),
      items,
      counts: { overdue: count("overdue"), today: count("today"), upcoming: count("upcoming"), unscheduled: count("unscheduled") },
    };
  });

  app.patch<{ Params: { id: string } }>("/api/projects/:id/reminders", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "ADMIN");
    if (!who) return reply;
    const parsed = z.object({ leadDays: z.number().int().min(0).max(60) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", issues: parsed.error.issues });
    await prisma.project.update({ where: { id: req.params.id }, data: { reminderLeadDays: parsed.data.leadDays } });
    await audit(prisma, who.userId, "project.reminders", "Project", req.params.id, { leadDays: parsed.data.leadDays });
    return { leadDays: parsed.data.leadDays };
  });

  // ------------------------------------------------------------------ a deployment's own schedule

  app.patch<{ Params: { id: string } }>("/api/deployments/:id/schedule", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({ where: { id: req.params.id } });
    const who = await authorize(prisma, req, reply, dep?.projectId, "ADMIN");
    if (!who || !dep) return reply;
    const parsed = scheduleBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: parsed.error.issues[0]?.message, issues: parsed.error.issues });
    const b = parsed.data;
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Deployment" WHERE id = ${dep.id}::uuid FOR UPDATE`;
      const fresh = await tx.deployment.findUniqueOrThrow({ where: { id: dep.id } });
      if (b.version !== undefined && b.version !== fresh.scheduleVersion) return "stale" as const;
      const status = b.scheduleStatus ?? fresh.scheduleStatus;
      const was = toDay(fresh.nextRetrievalOn);
      let next = b.nextRetrievalOn === undefined ? was : b.nextRetrievalOn;
      let reason: string | null = null;
      if (status !== fresh.scheduleStatus) {
        // Pausing or ending stops the reminders. Using a deployment again starts from a blank schedule.
        reason = status === "PAUSED" ? "PAUSE" : status === "ENDED" ? "END" : "RESUME";
        if (status !== "ACTIVE") next = null;
        else if (b.nextRetrievalOn === undefined) next = null;
      } else if (b.nextRetrievalOn !== undefined) {
        reason = was ? "RESCHEDULE" : "SCHEDULE";
      }
      if (status !== "ACTIVE" && b.nextRetrievalOn) return null;
      if (b.retrievalMonths !== undefined && b.retrievalMonths !== fresh.retrievalMonths && !reason) reason = "RESCHEDULE";
      if (b.confirmCurrent && !reason) reason = status === "PAUSED" ? "PAUSE" : status === "ENDED" ? "END" : "RESCHEDULE";
      await tx.deployment.update({
        where: { id: dep.id },
        data: {
          scheduleStatus: status,
          nextRetrievalOn: next ? fromDay(next) : null,
          ...(b.retrievalMonths === undefined ? {} : { retrievalMonths: b.retrievalMonths }),
          scheduleVersion: { increment: 1 },
        },
      });
      if (reason && (b.confirmCurrent || was !== next || status !== fresh.scheduleStatus || (b.retrievalMonths !== undefined && b.retrievalMonths !== fresh.retrievalMonths))) {
        await tx.scheduleChange.create({
          data: { deploymentId: dep.id, projectId: dep.projectId, fromOn: was ? fromDay(was) : null, toOn: next ? fromDay(next) : null, reason, note: b.note ?? null, userId: who.userId },
        });
      }
      await audit(tx, who.userId, "deployment.schedule", "Deployment", dep.id, { ...b, was });
      return { scheduleStatus: status, retrievalMonths: b.retrievalMonths === undefined ? fresh.retrievalMonths : b.retrievalMonths, nextRetrievalOn: next, version: fresh.scheduleVersion + 1 };
    });
    if (!updated) return reply.code(400).send({ error: "invalid_body", message: "暫停或結束的佈設不能排定回收日" });
    if (updated === "stale") return reply.code(409).send({ error: "schedule_changed", message: "排程已在別處變更，請重新整理後再修改" });
    return updated;
  });

  app.get<{ Params: { id: string } }>("/api/deployments/:id/schedule-history", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({ where: { id: req.params.id }, select: { projectId: true } });
    if (!(await authorize(prisma, req, reply, dep?.projectId, "VIEWER"))) return reply;
    const rows = await prisma.scheduleChange.findMany({ where: { deploymentId: req.params.id }, orderBy: { createdAt: "desc" }, take: 100 });
    return rows.map((r) => ({ id: r.id, from: toDay(r.fromOn), to: toDay(r.toOn), reason: r.reason, note: r.note, visitId: r.visitId, at: r.createdAt }));
  });

  // ------------------------------------------------------------------ trips

  const tripInclude = {
    visits: {
      orderBy: { createdAt: "asc" as const },
      include: { photos: { select: { id: true, filename: true, sizeBytes: true }, orderBy: { createdAt: "asc" as const } }, deployment: { include: { camera: { select: { name: true, brand: true } } } }, importBatch: { select: batchSelect } },
    },
  };
  type TripRow = Prisma.FieldTripGetPayload<{ include: typeof tripInclude }>;
  const tripView = (t: TripRow) => ({
    id: t.id,
    projectId: t.projectId,
    plannedOn: toDay(t.plannedOn),
    note: t.note,
    createdAt: t.createdAt,
    visits: t.visits.map((v) => ({ ...visitView(v), deployment: deploymentView(v.deployment) })),
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/trips", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    // A page at a time, newest first with the id as the last tie-break so a page edge never drops or repeats a trip.
    // The body stays a plain list; x-total-count says how many there are in all (inside the date range, when one is given).
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(100_000).default(0), from: day.optional(), to: day.optional() })
      .safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "invalid_query", message: q.error.issues[0]?.message ?? "查詢條件不正確" });
    const { limit, offset, from, to } = q.data;
    if (from && to && from > to) return reply.code(400).send({ error: "invalid_query", message: "起始日期不能晚於結束日期" });
    const where = {
      projectId: req.params.id,
      ...(from || to ? { plannedOn: { ...(from ? { gte: new Date(`${from}T00:00:00Z`) } : {}), ...(to ? { lte: new Date(`${to}T00:00:00Z`) } : {}) } } : {}),
    };
    const [total, rows] = await Promise.all([
      prisma.fieldTrip.count({ where }),
      prisma.fieldTrip.findMany({ where, orderBy: [{ plannedOn: "desc" }, { createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit, include: tripInclude }),
    ]);
    reply.header("x-total-count", String(total));
    await loadCompleteness(prisma, rows.flatMap((t) => t.visits.map((v) => v.importBatch)));
    return rows.map(tripView);
  });

  app.get<{ Params: { id: string } }>("/api/trips/:id", async (req, reply) => {
    const trip = await prisma.fieldTrip.findUnique({ where: { id: req.params.id }, include: tripInclude });
    if (!(await authorize(prisma, req, reply, trip?.projectId, "VIEWER")) || !trip) return reply;
    await loadCompleteness(prisma, trip.visits.map((v) => v.importBatch));
    return tripView(trip);
  });

  /** Deployments of this project that can be visited. Returns an error message, or the rows. */
  async function visitable(projectId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    const rows = await prisma.deployment.findMany({ where: { id: { in: unique }, projectId } });
    if (rows.length !== unique.length) return { error: "有些佈設不存在或不屬於這個專案" } as const;
    const inactive = rows.filter((d) => d.scheduleStatus !== "ACTIVE");
    if (inactive.length) return { error: "暫停或已結束的佈設不能排入出勤，請先恢復" } as const;
    return { rows } as const;
  }

  app.post<{ Params: { id: string } }>("/api/projects/:id/trips", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "ADMIN");
    if (!who) return reply;
    const parsed = z.object({ plannedOn: day, deploymentIds: z.array(z.uuid()).min(1).max(50), note: z.string().trim().max(500).optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: parsed.error.issues[0]?.message, issues: parsed.error.issues });
    const v = await visitable(req.params.id, parsed.data.deploymentIds);
    if ("error" in v) return reply.code(400).send({ error: "invalid_deployments", message: v.error });
    const trip = await prisma.$transaction(async (tx) => {
      const t = await tx.fieldTrip.create({
        data: {
          projectId: req.params.id,
          plannedOn: fromDay(parsed.data.plannedOn),
          note: parsed.data.note ?? null,
          createdById: who.userId,
          visits: { create: v.rows.map((d) => ({ projectId: req.params.id, deploymentId: d.id, dueOn: d.nextRetrievalOn })) },
        },
        include: tripInclude,
      });
      await audit(tx, who.userId, "trip.create", "FieldTrip", t.id, { plannedOn: parsed.data.plannedOn, deployments: v.rows.length });
      return t;
    });
    return reply.code(201).send(tripView(trip));
  });

  app.post<{ Params: { id: string } }>("/api/trips/:id/visits", async (req, reply) => {
    const trip = await prisma.fieldTrip.findUnique({ where: { id: req.params.id } });
    const who = await authorize(prisma, req, reply, trip?.projectId, "ADMIN");
    if (!who || !trip) return reply;
    const parsed = z.object({ deploymentIds: z.array(z.uuid()).min(1).max(50) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", issues: parsed.error.issues });
    const v = await visitable(trip.projectId, parsed.data.deploymentIds);
    if ("error" in v) return reply.code(400).send({ error: "invalid_deployments", message: v.error });
    // createMany + skipDuplicates: adding the same station twice (a double click) changes nothing.
    await prisma.fieldVisit.createMany({
      data: v.rows.map((d) => ({ tripId: trip.id, projectId: trip.projectId, deploymentId: d.id, dueOn: d.nextRetrievalOn })),
      skipDuplicates: true,
    });
    await audit(prisma, who.userId, "trip.add-visits", "FieldTrip", trip.id, { deploymentIds: v.rows.map((d) => d.id) });
    const fresh = await prisma.fieldTrip.findUnique({ where: { id: trip.id }, include: tripInclude });
    await loadCompleteness(prisma, fresh!.visits.map((v) => v.importBatch));
    return tripView(fresh!);
  });

  // Removing a station that is still waiting. `version` (optional) is the one the screen saw: a visit saved in another
  // window since then is no longer "waiting" and is not removed. Photos are deleted with it; their files are removed
  // after the rows, and a file that cannot be removed is written to the audit log (action visit.photo-cleanup-failed)
  // with its storage key, so it can be cleaned up later. A leftover file is harmless; a dangling row would not be.
  app.delete<{ Params: { id: string }; Querystring: { version?: string } }>("/api/visits/:id", async (req, reply) => {
    const visit = await prisma.fieldVisit.findUnique({ where: { id: req.params.id } });
    const who = await authorize(prisma, req, reply, visit?.projectId, "ADMIN");
    if (!who || !visit) return reply;
    const seen = req.query.version === undefined ? null : Number(req.query.version);
    if (seen !== null && !Number.isInteger(seen)) return reply.code(400).send({ error: "invalid_query", message: "版本格式不正確" });
    const keys = await prisma
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "FieldVisit" WHERE id = ${visit.id}::uuid FOR UPDATE`;
        const row = await tx.fieldVisit.findUnique({ where: { id: visit.id }, include: { photos: { select: { storageKey: true } } } });
        if (!row) return "gone" as const;
        if (row.status !== "PENDING" || (seen !== null && row.version !== seen)) return "changed" as const;
        const deleted = await tx.fieldVisit.deleteMany({ where: { id: visit.id, status: "PENDING", version: row.version } });
        if (!deleted.count) return "changed" as const;
        await audit(tx, who.userId, "visit.remove", "FieldVisit", visit.id, { tripId: visit.tripId, deploymentId: visit.deploymentId, photos: row.photos.length });
        return row.photos.map((p) => p.storageKey);
      });
    if (keys === "gone") return reply.code(204).send();
    if (keys === "changed") return reply.code(409).send({ error: "visit_recorded", message: "這個佈設剛被登記或更新，不能從出勤移除。請重新整理後確認" });
    for (const key of keys) {
      await storage.remove(key).catch((e: Error) => audit(prisma, who.userId, "visit.photo-cleanup-failed", "FieldVisit", visit.id, { key, error: e.message }));
    }
    return reply.code(204).send();
  });

  // ------------------------------------------------------------------ saving one inspection

  app.put<{ Params: { id: string } }>("/api/visits/:id", async (req, reply) => {
    const visit = await prisma.fieldVisit.findUnique({ where: { id: req.params.id }, include: { deployment: true } });
    const who = await authorize(prisma, req, reply, visit?.projectId, "ADMIN");
    if (!who || !visit) return reply;
    const parsed = visitBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: parsed.error.issues[0]?.message, issues: parsed.error.issues });
    const b = parsed.data;
    const dep = visit.deployment;

    const isDone = visit.status === "DONE";
    const reached = b.result !== "NOT_REACHED";
    // R2: saving a recorded visit only touches the schedule when something the schedule depends on changed. A form that
    // sends every field back (notes, battery...) is an edit of the record and must not move a schedule someone set later.
    const sameCore =
      isDone &&
      toDay(visit.actualOn) === b.actualOn &&
      visit.result === b.result &&
      (visit.scheduleAfter ?? "ACTIVE") === b.scheduleAfter &&
      (b.nextRetrievalOn === undefined || b.nextRetrievalOn === toDay(visit.nextRetrievalOn)) &&
      (b.retrievalMonths === undefined || b.retrievalMonths === dep.retrievalMonths);

    // What this visit says about the schedule.
    let next: string | null = sameCore ? toDay(visit.nextRetrievalOn) : null;
    if (!sameCore && reached && b.scheduleAfter === "ACTIVE") {
      const months = b.retrievalMonths === undefined ? dep.retrievalMonths : b.retrievalMonths;
      next = b.nextRetrievalOn ?? (months ? suggestNext(b.actualOn, months) : null);
      if (!next) return reply.code(400).send({ error: "invalid_body", message: "請填寫下次回收日（或先設定這個佈設的回收週期）" });
      if (next <= b.actualOn) return reply.code(400).send({ error: "invalid_body", message: "下次回收日必須晚於本次出勤日期" });
    }

    class Contradiction extends Error {}
    class ScheduleConflict extends Error {}
    class LegacyScheduleConflict extends Error {}
    const outcome = await prisma
      .$transaction(async (tx) => {
        // Visits and manual changes of one deployment are applied one after the other.
        await tx.$queryRaw`SELECT id FROM "Deployment" WHERE id = ${dep.id}::uuid FOR UPDATE`;
        // Take the visit by its version: a second save of the same screen, or an older screen, finds nothing to update.
        const taken = await tx.fieldVisit.updateMany({ where: { id: visit.id, version: b.version }, data: { version: { increment: 1 } } });
        if (taken.count === 0) return "stale" as const;
        const lockedVisit = await tx.fieldVisit.findUniqueOrThrow({ where: { id: visit.id } });
        let applied = visit.scheduleApplied;
        let scheduleChanged = false;
        if (!sameCore) {
          // A linked card says "collected": saying otherwise now would contradict the imported files.
          if (lockedVisit.importBatchId && b.result !== "COLLECTED") throw new Contradiction();
          const fresh = await tx.deployment.findUniqueOrThrow({ where: { id: dep.id } });
          const latest = await tx.scheduleChange.findFirst({ where: { deploymentId: dep.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
          // Still the decision in force: nobody changed the schedule after this visit did.
          const dominant = isDone && visit.scheduleApplied && latest?.visitId === visit.id;
          if (dominant && !visit.beforeScheduleStatus) throw new LegacyScheduleConflict();
          let curNext = toDay(fresh.nextRetrievalOn);
          const other = await tx.fieldVisit.findFirst({
            where: { deploymentId: dep.id, id: { not: visit.id }, status: "DONE", result: { not: "NOT_REACHED" } },
            orderBy: [{ actualOn: "desc" }, { id: "desc" }],
            select: { actualOn: true },
          });
          const curLast = toDay(other?.actualOn);
          let curStatus = fresh.scheduleStatus;
          let curMonths = fresh.retrievalMonths;
          let undone = false;
          if (dominant) {
            // The original decision's complete snapshot is needed to reverse it, including a deliberately blank date.
            curNext = toDay(visit.beforeScheduleOn);
            curStatus = visit.beforeScheduleStatus!;
            curMonths = visit.beforeScheduleMonths;
            undone = true;
          }
          // A correction may apply when no later decision exists; the first save of a visit keeps the older rule
          // (an earlier day never overwrites a newer last visit).
          const noNewerDecision = (latest?.id ?? null) === visit.scheduleDecisionId && !visit.scheduleApplied;
          const mayApply = !isDone || dominant || noNewerDecision;
          const apply = mayApply && reached && (!curLast || b.actualOn >= curLast);
          if ((apply || undone) && b.scheduleVersion !== undefined && b.scheduleVersion !== fresh.scheduleVersion) throw new ScheduleConflict();
          const lastVisit = reached && (!curLast || b.actualOn >= curLast) ? b.actualOn : curLast;
          const wasNext = toDay(fresh.nextRetrievalOn);
          if (apply) {
            await tx.deployment.update({
              where: { id: dep.id },
              data: {
                lastVisitOn: lastVisit ? fromDay(lastVisit) : null,
                scheduleStatus: b.scheduleAfter,
                nextRetrievalOn: next ? fromDay(next) : null,
                ...(b.retrievalMonths === undefined ? {} : { retrievalMonths: b.retrievalMonths }),
                scheduleVersion: { increment: 1 },
              },
            });
            const reason = b.scheduleAfter === "PAUSED" ? "PAUSE" : b.scheduleAfter === "ENDED" ? "END" : "VISIT";
            const change = await tx.scheduleChange.create({
              data: { deploymentId: dep.id, projectId: dep.projectId, fromOn: wasNext ? fromDay(wasNext) : null, toOn: next ? fromDay(next) : null, reason, visitId: visit.id, userId: who.userId },
            });
            await tx.fieldVisit.update({ where: { id: visit.id }, data: {
              scheduleDecisionId: change.id,
              beforeScheduleOn: curNext ? fromDay(curNext) : null,
              beforeScheduleStatus: curStatus,
              beforeScheduleMonths: curMonths,
            } });
            scheduleChanged = true;
          } else if (undone) {
            await tx.deployment.update({
              where: { id: dep.id },
              data: { lastVisitOn: lastVisit ? fromDay(lastVisit) : null, scheduleStatus: curStatus, nextRetrievalOn: curNext ? fromDay(curNext) : null, retrievalMonths: curMonths, scheduleVersion: { increment: 1 } },
            });
            const change = await tx.scheduleChange.create({
              data: { deploymentId: dep.id, projectId: dep.projectId, fromOn: wasNext ? fromDay(wasNext) : null, toOn: curNext ? fromDay(curNext) : null, reason: "REVERT", note: "巡檢更正", visitId: visit.id, userId: who.userId },
            });
            await tx.fieldVisit.update({ where: { id: visit.id }, data: { scheduleDecisionId: change.id } });
            scheduleChanged = true;
          } else {
            await tx.deployment.update({ where: { id: dep.id }, data: { lastVisitOn: lastVisit ? fromDay(lastVisit) : null } });
            if (!isDone) await tx.fieldVisit.update({ where: { id: visit.id }, data: { scheduleDecisionId: latest?.id ?? null } });
          }
          applied = apply;
        }
        await tx.fieldVisit.update({
          where: { id: visit.id },
          data: {
            status: "DONE",
            actualOn: fromDay(b.actualOn),
            result: b.result,
            sdSwapped: b.sdSwapped,
            batterySwapped: b.batterySwapped,
            issues: b.issues,
            batteryPercent: b.batteryPercent ?? null,
            clockOffsetSec: b.clockOffsetSec ?? null,
            scheduleAfter: sameCore ? visit.scheduleAfter : b.scheduleAfter,
            nextRetrievalOn: next ? fromDay(next) : null,
            scheduleApplied: applied,
            notes: b.notes ?? null,
            savedAt: new Date(),
            savedById: who.userId,
          },
        });
        await audit(tx, who.userId, "visit.save", "FieldVisit", visit.id, { deploymentId: dep.id, result: b.result, actualOn: b.actualOn, next, applied, scheduleChanged, recordOnly: sameCore });
        return "saved" as const;
      })
      .catch((e) => {
        if (e instanceof Contradiction) return "contradiction" as const;
        if (e instanceof ScheduleConflict) return "schedule_changed" as const;
        if (e instanceof LegacyScheduleConflict) return "legacy_schedule" as const;
        throw e;
      });

    const current = await prisma.fieldVisit.findUniqueOrThrow({ where: { id: visit.id }, include: { photos: { select: { id: true, filename: true, sizeBytes: true } }, importBatch: { select: batchSelect } } });
    await loadCompleteness(prisma, [current.importBatch]);
    if (outcome === "contradiction") {
      return reply.code(409).send({ error: "visit_has_import", message: "這筆巡檢已連結匯入批次，不能改成「無資料」或「未到達」。請先到回收管理解除連結，再更正結果", batchId: current.importBatchId });
    }
    if (outcome === "stale") {
      return reply.code(409).send({ error: "stale_version", message: "這筆巡檢已在別處更新，請看最新內容後再儲存", visit: visitView(current) });
    }
    if (outcome === "schedule_changed") return reply.code(409).send({ error: "schedule_changed", message: "佈設排程已變更，請重新整理後核對巡檢內容再儲存" });
    if (outcome === "legacy_schedule") return reply.code(409).send({ error: "legacy_schedule", message: "這筆歷史巡檢沒有原排程快照，請先核對並手動設定佈設排程，再更正巡檢結果" });
    return visitView(current);
  });

  // ------------------------------------------------------------------ field photos (kept apart from camera media)

  // Raw image bodies. The route limit is the real cap; Fastify's default (1 MB) would refuse a phone photo.
  app.addContentTypeParser(Object.keys(PHOTO_TYPES), { parseAs: "buffer", bodyLimit: MAX_PHOTO_BYTES }, (_req, body, done) => done(null, body));

  app.post<{ Params: { id: string }; Querystring: { name?: string } }>("/api/visits/:id/photos", { bodyLimit: MAX_PHOTO_BYTES }, async (req, reply) => {
    const visit = await prisma.fieldVisit.findUnique({ where: { id: req.params.id }, include: { _count: { select: { photos: true } } } });
    const who = await authorize(prisma, req, reply, visit?.projectId, "ADMIN");
    if (!who || !visit) return reply;
    const mime = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    const type = PHOTO_TYPES[mime];
    const body = req.body as Buffer | undefined;
    if (!type || !Buffer.isBuffer(body) || body.length === 0) return reply.code(415).send({ error: "unsupported_type", message: "只接受 JPEG、PNG 或 WebP 圖片" });
    if (!type.magic(body)) return reply.code(415).send({ error: "unsupported_type", message: "檔案內容不是有效的圖片" });
    if (visit._count.photos >= MAX_PHOTOS_PER_VISIT) return reply.code(409).send({ error: "too_many_photos", message: `每筆巡檢最多 ${MAX_PHOTOS_PER_VISIT} 張現場照片` });
    const id = randomUUID();
    const key = `visit-photos/${visit.id}/${id}.${type.ext}`;
    const dir = join(tmpdir(), "ctm-visit-photos");
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `${id}.${type.ext}`);
    try {
      await writeFile(tmp, body);
      await storage.put(tmp, key);
    } finally {
      await rm(tmp, { force: true });
    }
    const filename = (req.query.name ?? `photo.${type.ext}`).replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120) || `photo.${type.ext}`;
    const photo = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "FieldVisit" WHERE id = ${visit.id}::uuid FOR UPDATE`;
      const fresh = await tx.fieldVisit.findUnique({ where: { id: visit.id }, include: { _count: { select: { photos: true } } } });
      if (!fresh || fresh._count.photos >= MAX_PHOTOS_PER_VISIT) return null;
      const row = await tx.visitPhoto.create({ data: { id, visitId: visit.id, storageKey: key, filename, mime, sizeBytes: body.length } });
      await audit(tx, who.userId, "visit.photo-add", "VisitPhoto", row.id, { visitId: visit.id, size: body.length });
      return row;
    }).catch(async (e: unknown) => {
      await storage.remove(key).catch(() => undefined);
      throw e;
    });
    if (!photo) {
      await storage.remove(key).catch(() => undefined);
      return reply.code(409).send({ error: "visit_changed", message: "巡檢已移除或照片數量已達上限，請重新整理" });
    }
    return reply.code(201).send({ id: photo.id, filename: photo.filename, sizeBytes: photo.sizeBytes });
  });

  app.get<{ Params: { id: string } }>("/api/visit-photos/:id", async (req, reply) => {
    const photo = await prisma.visitPhoto.findUnique({ where: { id: req.params.id }, include: { visit: { select: { projectId: true } } } });
    if (!(await authorize(prisma, req, reply, photo?.visit.projectId, "VIEWER")) || !photo) return reply;
    if (!(await storage.exists(photo.storageKey))) return reply.code(404).send({ error: "missing_file", message: "找不到照片檔案" });
    return reply
      .header("content-type", photo.mime)
      .header("content-length", photo.sizeBytes)
      .header("cache-control", "private, max-age=3600")
      .header("x-content-type-options", "nosniff")
      .send(storage.open(photo.storageKey));
  });

  app.delete<{ Params: { id: string } }>("/api/visit-photos/:id", async (req, reply) => {
    const photo = await prisma.visitPhoto.findUnique({ where: { id: req.params.id }, include: { visit: { select: { projectId: true } } } });
    const who = await authorize(prisma, req, reply, photo?.visit.projectId, "ADMIN");
    if (!who || !photo) return reply;
    await prisma.visitPhoto.delete({ where: { id: photo.id } });
    await storage.remove(photo.storageKey).catch(() => {}); // a leftover file is harmless; a dangling row is not
    await audit(prisma, who.userId, "visit.photo-remove", "VisitPhoto", photo.id, { visitId: photo.visitId });
    return reply.code(204).send();
  });
}
