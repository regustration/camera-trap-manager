// Data routes. Every route checks the caller's role in the owning project (see auth/authz.ts):
//   VIEWER  list / watch          EDITOR  + correct times          ADMIN  + manage members
import { type Storage, overlayNameMatches } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { authorize } from "./auth/authz.ts";
import { toLocal } from "./routes-manage.ts";
import { applyBody } from "./schemas.ts";
import { BatchArchivedError, type ProxySigner, applyCorrection, previewDeploymentCorrection, revertCorrection } from "@ctm/services";
import { z } from "zod";

function parseRange(header: string, size: number): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    start = Math.max(0, size - Number(m[2])); // suffix range: last N bytes
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start <= end && start < size ? { start, end } : null;
}

export function registerDataRoutes(app: FastifyInstance, deps: { prisma: PrismaClient; storage: Storage; proxyStore?: ProxySigner }) {
  const { prisma, storage } = deps;

  // Only deployments of projects the caller belongs to.
  app.get("/api/deployments", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    const memberships = await prisma.projectMember.findMany({
      where: { userId: req.user.id },
      select: { projectId: true, role: true },
    });
    const roleOf = new Map(memberships.map((m) => [m.projectId, m.role]));
    const deployments = await prisma.deployment.findMany({
      where: { projectId: { in: [...roleOf.keys()] } },
      orderBy: { deploymentStart: "desc" },
      include: { camera: { select: { name: true, brand: true, model: true, overlayName: true } }, project: { select: { name: true } } },
    });
    const counts = await prisma.media.groupBy({
      by: ["deploymentId", "timeStatus"],
      where: { deletedAt: null, deploymentId: { in: deployments.map((d) => d.id) } },
      _count: true,
    });
    return deployments.map((d) => {
      const mine = counts.filter((c) => c.deploymentId === d.id);
      const n = (s: string) => mine.find((c) => c.timeStatus === s)?._count ?? 0;
      return {
        id: d.id,
        projectId: d.projectId,
        projectName: d.project.name,
        role: roleOf.get(d.projectId),
        cameraId: d.cameraId,
        cameraName: d.camera.name,
        brand: d.camera.brand,
        cameraModel: d.camera.model,
        cameraOverlayName: d.camera.overlayName,
        locationName: d.locationName,
        timezone: d.timezone,
        deploymentStart: d.deploymentStart,
        deploymentEnd: d.deploymentEnd,
        // Local wall-clock strings in the deployment's own timezone: what the edit form shows and sends back.
        startLocal: toLocal(d.deploymentStart, d.timezone),
        endLocal: toLocal(d.deploymentEnd, d.timezone),
        latitude: d.latitude,
        longitude: d.longitude,
        coordinateUncertainty: d.coordinateUncertainty,
        cameraHeight: d.cameraHeight,
        cameraTilt: d.cameraTilt,
        detectionDistance: d.detectionDistance,
        baitUse: d.baitUse,
        habitat: d.habitat,
        note: d.note,
        mediaCount: mine.reduce((a, c) => a + c._count, 0),
        suspectCount: n("SUSPECT"),
        correctedCount: n("CORRECTED"),
      };
    });
  });

  app.get<{ Params: { id: string } }>("/api/deployments/:id/media", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({
      where: { id: req.params.id },
      include: { camera: { select: { overlayName: true } } },
    });
    if (!(await authorize(prisma, req, reply, dep?.projectId, "VIEWER"))) return reply;
    const q = z.object({ batchId: z.uuid().optional() }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "invalid_query", message: "批次編號不正確" });
    const rows = await prisma.media.findMany({
      // a batch id from another deployment simply matches nothing
      where: { deploymentId: dep!.id, deletedAt: null, ...(q.data.batchId ? { batchId: q.data.batchId } : {}) },
      orderBy: { takenAt: "asc" },
      select: {
        id: true,
        originalFilename: true,
        type: true,
        cameraTimeRaw: true,
        takenAt: true,
        appliedOffsetSec: true,
        timeStatus: true,
        timeNote: true,
        durationSec: true,
        width: true,
        height: true,
        fps: true,
        sizeBytes: true,
        eventId: true,
        batchId: true,
        batch: { select: { camera: { select: { overlayName: true } } } },
        sequenceNumber: true,
        rating: true,
        status: true,
        thumbnail: { select: { mediaId: true } }, // only whether it exists: never the bytes
        proxyPath: true,
        proxyWidth: true,
        proxyHeight: true,
        proxySizeBytes: true,
        overlayReadAt: true,
        overlayCameraName: true,
        overlayTime: true,
        temperatureC: true,
        pressureInHg: true,
      },
    });
    // Storage keys stay server-side; the client only learns whether a derived file exists.
    return {
      timezone: dep!.timezone,
      media: rows.map(({ batch, thumbnail, proxyPath, proxySizeBytes, overlayReadAt, overlayCameraName, overlayTime, temperatureC, pressureInHg, ...r }) => {
        // the camera of this card, which is not necessarily the one the deployment was made with
        const registered = batch?.camera ? batch.camera.overlayName : dep!.camera.overlayName;
        return {
        ...r,
        // The burned-in strip. nameMatches: null = cannot tell (not read yet, or no name registered on the camera).
        overlay: {
          read: overlayReadAt !== null,
          // When it matches, show the registered spelling: the raw OCR text may say CAMERAOG for CAMERA06.
          cameraName: overlayNameMatches(overlayCameraName, registered) ? registered : overlayCameraName,
          registeredName: registered,
          temperatureC,
          pressureInHg,
          time: overlayTime,
          nameMatches: overlayNameMatches(overlayCameraName, registered),
        },
        sizeBytes: Number(r.sizeBytes),
        hasThumb: thumbnail !== null,
        hasProxy: proxyPath !== null,
        proxySizeBytes: proxySizeBytes === null ? null : Number(proxySizeBytes),
        };
      }),
    };
  });

  app.get<{ Params: { id: string } }>("/api/deployments/:id/corrections", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({ where: { id: req.params.id } });
    if (!(await authorize(prisma, req, reply, dep?.projectId, "VIEWER"))) return reply;
    const rows = await prisma.timeCorrection.findMany({
      where: { deploymentId: dep!.id },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => ({
      id: r.id,
      method: r.method,
      offsetSec: r.offsetSec,
      scope: r.scope,
      anchorMediaId: r.anchorMediaId,
      anchorTrueTime: r.anchorTrueTime,
      affectedCount: r.affectedCount,
      reason: r.reason,
      createdAt: r.createdAt,
      revertedAt: r.revertedAt,
    }));
  });

  app.post<{ Params: { id: string } }>("/api/deployments/:id/corrections/preview", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({ where: { id: req.params.id } });
    if (!(await authorize(prisma, req, reply, dep?.projectId, "EDITOR")) || !dep) return reply;
    const parsed = applyBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "校時條件不正確" });
    try {
      const { plan, ...details } = await previewDeploymentCorrection(prisma, { deploymentId: dep.id, input: parsed.data.input, batchId: parsed.data.batchId });
      return { ...plan, ...details };
    } catch (e) {
      return reply.code(e instanceof BatchArchivedError ? 409 : 422).send({ error: "cannot_preview", message: (e as Error).message });
    }
  });

  app.post<{ Params: { id: string } }>("/api/deployments/:id/corrections", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({ where: { id: req.params.id } });
    const who = await authorize(prisma, req, reply, dep?.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = applyBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", issues: parsed.error.issues });
    try {
      const result = await applyCorrection(prisma, {
        deploymentId: dep!.id,
        userId: who.userId,
        input: parsed.data.input,
        reason: parsed.data.reason,
        batchId: parsed.data.batchId,
        fingerprint: parsed.data.fingerprint,
      });
      return reply.code(201).send(result);
    } catch (e) {
      if (e instanceof BatchArchivedError) return reply.code(409).send({ error: "batch_archived", message: e.message });
      return reply.code(422).send({ error: "cannot_apply", message: (e as Error).message });
    }
  });

  app.post<{ Params: { id: string } }>("/api/corrections/:id/revert", async (req, reply) => {
    const row = await prisma.timeCorrection.findUnique({
      where: { id: req.params.id },
      include: { deployment: { select: { projectId: true } } },
    });
    const who = await authorize(prisma, req, reply, row?.deployment.projectId, "EDITOR");
    if (!who) return reply;
    if (row!.revertedAt) return reply.code(409).send({ error: "already_reverted" });
    try {
      await revertCorrection(prisma, { correctionId: row!.id, userId: who.userId });
    } catch (e) {
      if (e instanceof BatchArchivedError) return reply.code(409).send({ error: "batch_archived", message: e.message });
      throw e;
    }
    return { ok: true };
  });

  // One media file (original / proxy / thumbnail), with HTTP Range support so <video> can seek.
  type Variant = "stream" | "proxy" | "thumb";
  const serve = (variant: Variant) =>
    async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const m = await prisma.media.findUnique({
        where: { id: req.params.id },
        include: { deployment: { select: { projectId: true } } },
      });
      if (!(await authorize(prisma, req, reply, m?.deployment.projectId, "VIEWER"))) return reply;

      if (variant === "thumb") {
        // Thumbnails live in the database, not in storage. Authenticated content: browser cache only, and an
        // ETag so a reload revalidates for a few bytes instead of re-sending 60-100 KB.
        const t = await prisma.mediaThumbnail.findUnique({ where: { mediaId: m!.id } });
        if (!t) return reply.code(404).send({ error: "not_found" });
        const etag = `"${t.mediaId}-${t.createdAt.getTime()}"`;
        reply.header("Cache-Control", "private, max-age=86400").header("ETag", etag);
        if (req.headers["if-none-match"] === etag) return reply.code(304).send();
        return reply.header("Content-Type", t.contentType).header("Content-Length", t.bytes.length).send(Buffer.from(t.bytes));
      }

      // Once a browser version is in R2 the player goes there directly: no video bytes through this server.
      if (variant === "proxy" && deps.proxyStore && m!.proxyPath && m!.proxyStoredAt) {
        // Cached for less than the address stays valid (1 hour at least).
        return reply.header("Cache-Control", "private, max-age=900").redirect(deps.proxyStore.playUrl(m!.proxyPath), 302);
      }

      const file =
        variant === "stream"
          ? { key: m!.pcloudPath, size: Number(m!.sizeBytes), mime: m!.mimeType ?? "application/octet-stream" }
          : { key: m!.proxyPath, size: Number(m!.proxySizeBytes ?? 0), mime: "video/mp4" };
      if (!file.key) return reply.code(404).send({ error: "not_found" });

      reply.header("Accept-Ranges", "bytes").header("Content-Type", file.mime);
      // The proxy never changes once made (the key is the media id), so let the browser keep it: the tagging
      // panel preloads the next event's clip and the player should reuse those bytes instead of fetching again.
      if (variant === "proxy") reply.header("Cache-Control", "private, max-age=3600");
      const header = req.headers.range;
      if (!header) return reply.header("Content-Length", file.size).send(storage.open(file.key));

      const range = parseRange(header, file.size);
      if (!range) return reply.code(416).header("Content-Range", `bytes */${file.size}`).send();
      return reply
        .code(206)
        .header("Content-Range", `bytes ${range.start}-${range.end}/${file.size}`)
        .header("Content-Length", range.end - range.start + 1)
        .send(storage.open(file.key, range));
    };

  app.get<{ Params: { id: string } }>("/api/media/:id/stream", serve("stream")); // original
  app.get<{ Params: { id: string } }>("/api/media/:id/proxy", serve("proxy")); // 720p H.264/AAC
  app.get<{ Params: { id: string } }>("/api/media/:id/thumb", serve("thumb"));
}
