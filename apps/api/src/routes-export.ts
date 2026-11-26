// Camtrap DP 1.0 export. Anyone who can view a project may export its metadata and tags (the media
// files themselves are not included; media.csv points at their storage paths).
import { type CtInput, type CtTaxon, type ObservationType, buildCamtrapDp, taxonIdUrl } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { strToU8, zipSync } from "fflate";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";

const exportBody = z.object({
  deploymentIds: z.array(z.uuid()).max(500).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  contributors: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        role: z.enum(["contact", "principalInvestigator", "rightsHolder", "publisher", "contributor"]).optional(),
        email: z.string().trim().max(200).optional(),
        organization: z.string().trim().max(200).optional(),
      }),
    )
    .max(50)
    .optional(),
  samplingDesign: z
    .enum(["simpleRandom", "systematicRandom", "clusteredRandom", "experimental", "targeted", "opportunistic"])
    .optional(),
  // The user chooses licensing; nothing is assumed.
  licenses: z
    .array(z.object({ scope: z.enum(["data", "media"]), name: z.string().trim().min(1).max(100) }))
    .max(2)
    .optional(),
  includeUnclassified: z.boolean().optional(),
});
type ExportBody = z.infer<typeof exportBody>;

const MIME_BY_EXT: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", avi: "video/x-msvideo", jpg: "image/jpeg", jpeg: "image/jpeg" };

export function registerExportRoutes(app: FastifyInstance, prisma: PrismaClient) {
  async function assemble(projectId: string, userId: string, body: ExportBody) {
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    const me = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true } });

    const deployments = await prisma.deployment.findMany({
      where: { projectId, ...(body.deploymentIds ? { id: { in: body.deploymentIds } } : {}) },
      include: { camera: true },
      orderBy: { deploymentStart: "asc" },
    });
    const ids = deployments.map((d) => d.id);

    const media = await prisma.media.findMany({
      where: { deploymentId: { in: ids }, deletedAt: null, pcloudPath: { not: null } },
      orderBy: { takenAt: "asc" },
      select: { id: true, deploymentId: true, takenAt: true, pcloudPath: true, originalFilename: true, mimeType: true, timeStatus: true },
    });
    const corrections = await prisma.timeCorrection.groupBy({
      by: ["deploymentId"],
      where: { deploymentId: { in: ids }, revertedAt: null },
      _count: true,
    });
    const correctedDeployments = new Set(corrections.map((c) => c.deploymentId));
    const flaggedDeployments = new Set(media.filter((m) => m.timeStatus !== "OK").map((m) => m.deploymentId));

    const events = await prisma.event.findMany({
      where: { deploymentId: { in: ids }, media: { some: { deletedAt: null } } },
      orderBy: { startAt: "asc" },
      include: {
        observations: {
          orderBy: { createdAt: "asc" },
          include: { species: true, createdBy: { select: { name: true } } },
        },
      },
    });

    // What the reference list knows (class, order, family, Chinese name) about the species that were tagged.
    const listed = new Set(events.flatMap((e) => e.observations.flatMap((o) => (o.species?.taicolId ? [o.species.taicolId] : []))));
    const catalog = new Map(
      (await prisma.taxonCatalog.findMany({ where: { taicolId: { in: [...listed] } } })).map((c) => [c.taicolId, c]),
    );
    const taxonOf = (sp: { taicolId: string | null; gbifKey: number | null } | null): CtTaxon | null => {
      if (!sp) return null;
      const id = taxonIdUrl(sp);
      const c = sp.taicolId ? catalog.get(sp.taicolId) : undefined;
      if (!id && !c) return null;
      return {
        taxonId: id?.url ?? null,
        idSource: id?.source ?? null,
        rank: c ? (c.rank === "Subspecies" ? "subspecies" : "species") : null,
        className: c?.className ?? null,
        orderName: c?.orderName ?? null,
        familyName: c?.familyName ?? null,
        vernacularZh: c?.commonNameZh ?? null,
      };
    };

    const input: CtInput = {
      meta: {
        title: body.title ?? project.name,
        description: body.description ?? project.description,
        contributors: body.contributors ?? [{ title: me.name ?? me.email.split("@")[0]!, role: "contact" }],
        samplingDesign: body.samplingDesign ?? "opportunistic",
        licenses: body.licenses,
      },
      deployments: deployments.map((d) => ({
        id: d.id,
        label: d.camera.name,
        timezone: d.timezone,
        locationName: d.locationName,
        latitude: d.latitude,
        longitude: d.longitude,
        coordinateUncertainty: d.coordinateUncertainty,
        start: d.deploymentStart,
        end: d.deploymentEnd,
        cameraId: d.camera.name,
        cameraModel: [d.camera.brand, d.camera.model].filter(Boolean).join(" ") || null,
        cameraHeight: d.cameraHeight,
        cameraTilt: d.cameraTilt,
        detectionDistance: d.detectionDistance,
        baitUse: d.baitUse,
        habitat: d.habitat,
        comments: d.note,
        // Any clock that was wrong or corrected means timestamps in this deployment deserve a flag.
        timestampIssues: correctedDeployments.has(d.id) || flaggedDeployments.has(d.id),
      })),
      media: media.map((m) => ({
        id: m.id,
        deploymentId: m.deploymentId,
        takenAt: m.takenAt,
        filePath: m.pcloudPath!,
        fileName: m.originalFilename,
        mediaType: m.mimeType ?? MIME_BY_EXT[m.originalFilename.split(".").pop()?.toLowerCase() ?? ""] ?? "video/mp4",
      })),
      events: events.map((e) => ({ id: e.id, deploymentId: e.deploymentId, start: e.startAt, end: e.endAt })),
      observations: events.flatMap((e) =>
        e.observations.map((o) => ({
          id: o.id,
          eventId: e.id,
          type: o.observationType as ObservationType,
          scientificName: o.species?.scientificName ?? null,
          taxon: taxonOf(o.species),
          speciesLabel: o.species?.commonName ?? null,
          count: o.count,
          lifeStage: o.lifeStage as "adult" | "subadult" | "juvenile" | null,
          sex: o.sex as "female" | "male" | null,
          behavior: o.behavior,
          classifiedBy: o.createdBy?.name ?? null,
          classifiedAt: o.createdAt,
          comments: o.comments,
        })),
      ),
      includeUnclassified: body.includeUnclassified ?? true,
    };
    return { project, result: buildCamtrapDp(input) };
  }

  const guard = async (req: Parameters<typeof authorize>[1], reply: Parameters<typeof authorize>[2], projectId: string) =>
    authorize(prisma, req, reply, projectId, "VIEWER");

  // Dry run: what would be exported, and what is wrong with it.
  app.post<{ Params: { id: string } }>("/api/projects/:id/export/camtrap-dp/check", async (req, reply) => {
    const who = await guard(req, reply, req.params.id);
    if (!who) return reply;
    const parsed = exportBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "匯出設定不正確", issues: parsed.error.issues });
    const { result } = await assemble(req.params.id, who.userId, parsed.data);
    return { ok: !result.issues.some((i) => i.level === "error"), counts: result.counts, issues: result.issues };
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/export/camtrap-dp.zip", async (req, reply) => {
    const who = await guard(req, reply, req.params.id);
    if (!who) return reply;
    const parsed = exportBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "匯出設定不正確", issues: parsed.error.issues });
    const { project, result } = await assemble(req.params.id, who.userId, parsed.data);

    // An invalid package is worse than none: refuse and say why.
    if (result.issues.some((i) => i.level === "error")) {
      return reply.code(422).send({ error: "invalid_package", message: "資料不符合 Camtrap DP，請先處理錯誤", issues: result.issues });
    }
    const zip = zipSync(Object.fromEntries(Object.entries(result.files).map(([name, text]) => [name, strToU8(text)])));
    await prisma.auditLog.create({
      data: {
        userId: who.userId,
        action: "export.camtrap_dp",
        entity: "Project",
        entityId: project.id,
        detail: result.counts,
      },
    });
    const safe = project.name.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || "export";
    return reply
      .header("Content-Type", "application/zip")
      .header("Content-Disposition", `attachment; filename="camtrap-dp.zip"; filename*=UTF-8''${encodeURIComponent(`${safe}-camtrap-dp.zip`)}`)
      .send(Buffer.from(zip));
  });
}
