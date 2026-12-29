// Dashboards: what is going on in each project (overview), and in one project (detail).
// Needs VIEWER. Day buckets are computed in @ctm/core; this file only fetches.
import { ACTIVITY_DAYS, activityStart, countByDay, dayKey, dueState, isValidTimeZone, mergeDayCounts, todayIn } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { authorize } from "./auth/authz.ts";
import { eventCountsByBatch, untaggedWhere } from "./routes-batches.ts";

const DAY_MS = 86_400_000;
const CONTRIBUTOR_DAYS = 90;
const RECENT_BATCHES = 8;

/** The viewer's timezone (the browser sends it) decides where a work day starts; junk falls back to UTC. */
const tzOf = (q: unknown) => {
  const tz = (q as { tz?: string } | undefined)?.tz;
  return tz && isValidTimeZone(tz) ? tz : "UTC";
};

async function headline(prisma: PrismaClient, projectId: string) {
  const deployments = await prisma.deployment.findMany({ where: { projectId }, select: { id: true, cameraId: true } });
  const ids = deployments.map((d) => d.id);
  const inDeps = { deploymentId: { in: ids } };
  const [media, suspect, failed, events, untagged, pendingBackup, lastImport, lastTag, cameras] = await Promise.all([
    prisma.media.count({ where: { ...inDeps, deletedAt: null } }),
    prisma.media.count({ where: { ...inDeps, deletedAt: null, timeStatus: "SUSPECT" } }),
    prisma.media.count({ where: { ...inDeps, deletedAt: null, status: "FAILED" } }),
    prisma.event.count({ where: inDeps }),
    prisma.event.count({ where: { ...inDeps, ...untaggedWhere } }),
    prisma.media.count({ where: { ...inDeps, deletedAt: null, backedUpAt: null, event: { keepBackup: true } } }),
    prisma.importBatch.aggregate({ where: inDeps, _max: { createdAt: true } }),
    prisma.observation.aggregate({ where: { event: inDeps }, _max: { createdAt: true } }),
    prisma.camera.count({ where: { projectId } }),
  ]);
  return {
    cameraCount: cameras,
    deploymentCount: ids.length,
    mediaCount: media,
    suspectCount: suspect,
    failedCount: failed,
    eventCount: events,
    untaggedEventCount: untagged,
    pendingBackupCount: pendingBackup,
    lastImportAt: lastImport._max.createdAt,
    lastTaggedAt: lastTag._max.createdAt,
  };
}

const toDay = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null;

/**
 * Each deployment's collection dates for the overview card. Due states are judged the same way as the schedule page:
 * on the deployment's own local day, with the project's lead days; a paused or ended deployment never warns.
 */
async function stations(prisma: PrismaClient, projectId: string, leadDays: number) {
  const [deps, cards] = await Promise.all([
    prisma.deployment.findMany({
      where: { projectId },
      orderBy: [{ camera: { name: "asc" } }, { id: "asc" }],
      select: {
        id: true,
        timezone: true,
        locationName: true,
        scheduleStatus: true,
        lastVisitOn: true,
        nextRetrievalOn: true,
        camera: { select: { name: true } },
      },
    }),
    prisma.importBatch.groupBy({ by: ["deploymentId"], where: { deployment: { projectId } }, _max: { retrievedOn: true } }),
  ]);
  const cardOn = new Map(cards.map((c) => [c.deploymentId, toDay(c._max.retrievedOn)]));
  const now = new Date();
  return deps.map((d) => {
    const today = todayIn(d.timezone, now);
    const next = toDay(d.nextRetrievalOn);
    // the newer of the last field visit and the last imported card (cards imported before visits were recorded)
    const last = [toDay(d.lastVisitOn), cardOn.get(d.id) ?? null].filter((x): x is string => !!x).sort().at(-1) ?? null;
    return {
      id: d.id,
      cameraName: d.camera.name,
      locationName: d.locationName,
      lastRetrievedOn: last,
      nextRetrievalOn: next,
      today,
      state: d.scheduleStatus === "ACTIVE" ? dueState(next, today, leadDays) : ("stopped" as const),
    };
  });
}

/**
 * Day → count maps for the calendar. imported = files added, tagged = observations recorded (both on the viewer's
 * days); captured = events the cameras saw (on each deployment's own days).
 */
async function activity(prisma: PrismaClient, projectId: string, tz: string, since: Date) {
  const [imported, tagged, events] = await Promise.all([
    prisma.media.findMany({ where: { deployment: { projectId }, createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.observation.findMany({ where: { event: { deployment: { projectId } }, createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.event.findMany({
      where: { deployment: { projectId }, startAt: { gte: new Date(since.getTime() - 2 * DAY_MS) } },
      select: { startAt: true, deployment: { select: { timezone: true } } },
    }),
  ]);
  let captured: Record<string, number> = {};
  const byTz = new Map<string, Date[]>();
  for (const e of events) {
    const list = byTz.get(e.deployment.timezone) ?? [];
    list.push(e.startAt);
    byTz.set(e.deployment.timezone, list);
  }
  for (const [zone, dates] of byTz) captured = mergeDayCounts(captured, countByDay(dates, zone));
  return {
    imported: countByDay(imported.map((m) => m.createdAt), tz),
    tagged: countByDay(tagged.map((o) => o.createdAt), tz),
    captured,
  };
}

export function registerDashboardRoutes(app: FastifyInstance, prisma: PrismaClient) {
  // ---- overview: one card per project the caller belongs to
  app.get("/api/dashboard", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    const tz = tzOf(req.query);
    const today = dayKey(new Date(), tz);
    const members = await prisma.projectMember.findMany({
      where: { userId: req.user.id },
      select: { role: true, project: { select: { id: true, name: true, description: true, reminderLeadDays: true } } },
      orderBy: { project: { name: "asc" } },
    });
    const projects = await Promise.all(
      members.map(async (m) => {
        const [head, memberCount, deployments] = await Promise.all([
          headline(prisma, m.project.id),
          prisma.projectMember.count({ where: { projectId: m.project.id } }),
          stations(prisma, m.project.id, m.project.reminderLeadDays),
        ]);
        return {
          id: m.project.id,
          name: m.project.name,
          description: m.project.description,
          role: m.role,
          ...head,
          memberCount,
          leadDays: m.project.reminderLeadDays,
          stations: deployments,
        };
      }),
    );
    return { today, projects };
  });

  // ---- one project
  app.get<{ Params: { id: string } }>("/api/projects/:id/dashboard", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const projectId = req.params.id;
    const tz = tzOf(req.query);
    const today = dayKey(new Date(), tz);
    const since = new Date(`${activityStart(today)}T00:00:00Z`);
    const sinceContrib = new Date(Date.now() - CONTRIBUTOR_DAYS * DAY_MS);

    const [head, act, deps, batches, contrib] = await Promise.all([
      headline(prisma, projectId),
      activity(prisma, projectId, tz, since),
      prisma.deployment.findMany({
        where: { projectId },
        orderBy: { deploymentStart: "desc" },
        select: {
          id: true,
          timezone: true,
          locationName: true,
          deploymentStart: true,
          deploymentEnd: true,
          camera: { select: { name: true } },
        },
      }),
      prisma.importBatch.findMany({
        // inbox batches have a projectId from the start but no deployment until someone assigns one
        where: { OR: [{ projectId }, { deployment: { projectId } }] },
        orderBy: { createdAt: "desc" },
        take: RECENT_BATCHES,
        select: {
          id: true,
          createdAt: true,
          fileCount: true,
          status: true,
          name: true,
          curation: true,
          uploadedBy: { select: { name: true, email: true } },
          assignedBy: { select: { name: true, email: true } },
          camera: { select: { name: true } },
          deployment: { select: { locationName: true, camera: { select: { name: true } } } },
        },
      }),
      prisma.observation.groupBy({
        by: ["createdById"],
        where: { event: { deployment: { projectId } }, createdAt: { gte: sinceContrib }, createdById: { not: null } },
        _count: true,
        _max: { createdAt: true },
      }),
    ]);

    const ids = deps.map((d) => d.id);
    const [mediaBy, suspectBy, eventBy] = await Promise.all([
      prisma.media.groupBy({ by: ["deploymentId"], where: { deploymentId: { in: ids }, deletedAt: null }, _count: true, _max: { takenAt: true } }),
      prisma.media.groupBy({ by: ["deploymentId"], where: { deploymentId: { in: ids }, deletedAt: null, timeStatus: "SUSPECT" }, _count: true }),
      prisma.event.groupBy({ by: ["deploymentId"], where: { deploymentId: { in: ids } }, _count: true }),
    ]);
    const untaggedBy = new Map(
      await Promise.all(
        ids.map(async (id) => [id, await prisma.event.count({ where: { deploymentId: id, ...untaggedWhere } })] as const),
      ),
    );
    const batchCounts = await eventCountsByBatch(prisma, batches.map((b) => b.id));
    const mediaOf = new Map(mediaBy.map((m) => [m.deploymentId, m]));
    const suspectOf = new Map(suspectBy.map((m) => [m.deploymentId, m._count]));
    const eventsOf = new Map(eventBy.map((m) => [m.deploymentId, m._count]));

    const userIds = contrib.map((c) => c.createdById).filter((x): x is string => !!x);
    const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } });
    const nameOf = new Map(users.map((u) => [u.id, u.name ?? u.email]));

    return {
      today,
      tz,
      calendarDays: ACTIVITY_DAYS,
      ...head,
      activity: act,
      deployments: deps.map((d) => ({
        id: d.id,
        cameraName: d.camera.name,
        locationName: d.locationName,
        timezone: d.timezone,
        deploymentStart: d.deploymentStart,
        deploymentEnd: d.deploymentEnd,
        mediaCount: mediaOf.get(d.id)?._count ?? 0,
        lastMediaAt: mediaOf.get(d.id)?._max.takenAt ?? null,
        suspectCount: suspectOf.get(d.id) ?? 0,
        eventCount: eventsOf.get(d.id) ?? 0,
        untaggedEventCount: untaggedBy.get(d.id) ?? 0,
      })),
      recentBatches: batches.map((b) => ({
        id: b.id,
        name: b.name,
        curation: b.curation,
        ...batchCounts(b.id),
        createdAt: b.createdAt,
        fileCount: b.fileCount,
        status: b.status,
        // inbox batches have no uploader; show who assigned them, or "收件匣" while still waiting
        uploadedBy: b.uploadedBy ? (b.uploadedBy.name ?? b.uploadedBy.email) : b.assignedBy ? (b.assignedBy.name ?? b.assignedBy.email) : "收件匣",
        camera: b.camera?.name ?? b.deployment?.camera.name ?? null,
        locationName: b.deployment?.locationName ?? null,
      })),
      contributors: contrib
        .map((c) => ({ name: nameOf.get(c.createdById!) ?? "（已移除）", count: c._count, lastAt: c._max.createdAt }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
      contributorDays: CONTRIBUTOR_DAYS,
    };
  });
}
