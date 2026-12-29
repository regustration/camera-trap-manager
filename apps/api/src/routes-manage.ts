// Cameras and deployments. Reading needs VIEWER; creating, editing and deleting needs EDITOR.
// Deployment start/end travel as LOCAL wall-clock strings in the deployment's own timezone
// ("2026-07-01T08:00") because that is how people think about them; the database stores instants.
import { wallFromInstant, wallToUtc } from "@ctm/core";
import type { Prisma, PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import { recomputeDeploymentTimes } from "@ctm/services";

export const isValidTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz.length > 0 && tz.length <= 64;
  } catch {
    return false;
  }
};

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional();

const cameraBody = z.object({
  name: z.string().trim().min(1).max(100),
  brand: z.string().trim().min(1).max(50),
  model: text(100),
  serial: text(100),
  overlayName: text(100),
  note: text(1000),
});

const local = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, "時間格式不正確")
  .nullable()
  .optional();

const deploymentBody = z
  .object({
    cameraId: z.uuid(),
    locationName: text(200),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    coordinateUncertainty: z.number().int().min(1).max(1_000_000).nullable().optional(),
    cameraHeight: z.number().min(0).max(100).nullable().optional(),
    cameraTilt: z.number().int().min(-90).max(90).nullable().optional(),
    detectionDistance: z.number().min(0).max(1000).nullable().optional(),
    baitUse: z.boolean().nullable().optional(),
    habitat: text(300),
    timezone: z.string().refine(isValidTimezone, "不是有效的時區（例如 Asia/Taipei）"),
    startLocal: local,
    endLocal: local,
    note: text(1000),
  })
  .refine((b) => (b.latitude == null) === (b.longitude == null), "緯度與經度要一起填寫，或都留空");

const toInstant = (localStr: string | null | undefined, tz: string): Date | null =>
  localStr ? wallToUtc(new Date(`${localStr.length === 16 ? `${localStr}:00` : localStr}Z`), tz) : null;

export const toLocal = (d: Date | null, tz: string): string | null =>
  d ? wallFromInstant(d, tz).toISOString().slice(0, 19) : null;

export function registerManageRoutes(app: FastifyInstance, prisma: PrismaClient) {
  const audit = (userId: string, action: string, entity: string, entityId: string, detail?: object) =>
    prisma.auditLog.create({ data: { userId, action, entity, entityId, detail } });

  // ------------------------------------------------------------------ cameras

  app.get<{ Params: { id: string } }>("/api/projects/:id/cameras", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const rows = await prisma.camera.findMany({
      where: { projectId: req.params.id },
      orderBy: { name: "asc" },
      include: { _count: { select: { deployments: true } } },
    });
    return rows.map(({ _count, projectId: _p, ...c }) => ({ ...c, deploymentCount: _count.deployments }));
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/cameras", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "EDITOR");
    if (!who) return reply;
    const parsed = cameraBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請填寫相機名稱與品牌", issues: parsed.error.issues });
    if (await prisma.camera.findFirst({ where: { projectId: req.params.id, name: parsed.data.name } })) {
      return reply.code(409).send({ error: "duplicate", message: "已經有同名的相機" });
    }
    const c = await prisma.camera.create({ data: { projectId: req.params.id, ...parsed.data } });
    await audit(who.userId, "camera.create", "Camera", c.id, { name: c.name });
    return reply.code(201).send({ ...c, projectId: undefined, deploymentCount: 0 });
  });

  const loadCamera = (id: string) => prisma.camera.findUnique({ where: { id } });

  app.patch<{ Params: { id: string } }>("/api/cameras/:id", async (req, reply) => {
    const cam = await loadCamera(req.params.id);
    const who = await authorize(prisma, req, reply, cam?.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = cameraBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請填寫相機名稱與品牌", issues: parsed.error.issues });
    const clash = await prisma.camera.findFirst({
      where: { projectId: cam!.projectId, name: parsed.data.name, id: { not: cam!.id } },
    });
    if (clash) return reply.code(409).send({ error: "duplicate", message: "已經有同名的相機" });
    await prisma.camera.update({ where: { id: cam!.id }, data: parsed.data });
    await audit(who.userId, "camera.update", "Camera", cam!.id, { name: parsed.data.name });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/cameras/:id", async (req, reply) => {
    const cam = await loadCamera(req.params.id);
    const who = await authorize(prisma, req, reply, cam?.projectId, "EDITOR");
    if (!who) return reply;
    const n = await prisma.deployment.count({ where: { cameraId: cam!.id } });
    if (n > 0) return reply.code(409).send({ error: "in_use", message: `這台相機還有 ${n} 個布設，無法刪除` });
    const batches = await prisma.importBatch.count({ where: { cameraId: cam!.id } });
    if (batches > 0) return reply.code(409).send({ error: "in_use", message: `這台相機還有 ${batches} 個批次，無法刪除` });
    await prisma.camera.delete({ where: { id: cam!.id } });
    await audit(who.userId, "camera.delete", "Camera", cam!.id, { name: cam!.name });
    return { ok: true };
  });

  // ------------------------------------------------------------------ deployments

  type DeploymentInput = z.infer<typeof deploymentBody>;

  /** The camera must belong to the same project; ids from the client are never trusted. */
  async function validate(projectId: string, b: DeploymentInput): Promise<string | null> {
    const cam = await prisma.camera.findUnique({ where: { id: b.cameraId } });
    if (!cam || cam.projectId !== projectId) return "找不到這台相機";
    const start = toInstant(b.startLocal, b.timezone);
    const end = toInstant(b.endLocal, b.timezone);
    if (start && end && start >= end) return "結束時間必須晚於開始時間";
    return null;
  }

  const dataOf = (b: DeploymentInput) => ({
    cameraId: b.cameraId,
    locationName: b.locationName ?? null,
    latitude: b.latitude ?? null,
    longitude: b.longitude ?? null,
    coordinateUncertainty: b.coordinateUncertainty ?? null,
    cameraHeight: b.cameraHeight ?? null,
    cameraTilt: b.cameraTilt ?? null,
    detectionDistance: b.detectionDistance ?? null,
    baitUse: b.baitUse ?? null,
    habitat: b.habitat ?? null,
    timezone: b.timezone,
    deploymentStart: toInstant(b.startLocal, b.timezone),
    deploymentEnd: toInstant(b.endLocal, b.timezone),
    note: b.note ?? null,
  });

  const bodyProblem = (e: z.ZodError) => e.issues[0]?.message ?? "欄位不正確";

  app.post<{ Params: { id: string } }>("/api/projects/:id/deployments", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "EDITOR");
    if (!who) return reply;
    const parsed = deploymentBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: bodyProblem(parsed.error), issues: parsed.error.issues });
    const problem = await validate(req.params.id, parsed.data);
    if (problem) return reply.code(422).send({ error: "invalid_deployment", message: problem });
    const d = await prisma.deployment.create({ data: { projectId: req.params.id, ...dataOf(parsed.data) } });
    await audit(who.userId, "deployment.create", "Deployment", d.id, { cameraId: d.cameraId });
    return reply.code(201).send({ id: d.id });
  });

  const loadDeployment = (id: string) => prisma.deployment.findUnique({ where: { id } });

  app.patch<{ Params: { id: string } }>("/api/deployments/:id", async (req, reply) => {
    const dep = await loadDeployment(req.params.id);
    const who = await authorize(prisma, req, reply, dep?.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = deploymentBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: bodyProblem(parsed.error), issues: parsed.error.issues });
    const problem = await validate(dep!.projectId, parsed.data);
    if (problem) return reply.code(422).send({ error: "invalid_deployment", message: problem });

    const data = dataOf(parsed.data);
    await prisma.deployment.update({ where: { id: dep!.id }, data });

    // A different timezone moves every takenAt; a different window changes which times look suspect.
    const timeChanged =
      data.timezone !== dep!.timezone ||
      data.deploymentStart?.getTime() !== dep!.deploymentStart?.getTime() ||
      data.deploymentEnd?.getTime() !== dep!.deploymentEnd?.getTime();
    let recomputed = 0;
    if (timeChanged) recomputed = await recomputeDeploymentTimes(prisma, dep!.id);

    await audit(who.userId, "deployment.update", "Deployment", dep!.id, { timeChanged, recomputed });
    return { ok: true, recomputed };
  });

  app.delete<{ Params: { id: string } }>("/api/deployments/:id", async (req, reply) => {
    const dep = await loadDeployment(req.params.id);
    const who = await authorize(prisma, req, reply, dep?.projectId, "EDITOR");
    if (!who) return reply;
    // R2: history is kept. The check and the delete run in one transaction, and a foreign key that still holds
    // (a visit saved in another window a moment ago) turns into the same clear answer instead of a 500.
    class InUse extends Error {}
    const blockers = async (tx: Prisma.TransactionClient) => {
      const [files, visits, photos, changes] = await Promise.all([
        tx.media.count({ where: { deploymentId: dep!.id } }),
        tx.fieldVisit.count({ where: { deploymentId: dep!.id } }),
        tx.visitPhoto.count({ where: { visit: { deploymentId: dep!.id } } }),
        tx.scheduleChange.count({ where: { deploymentId: dep!.id } }),
      ]);
      const parts = [
        files && `${files} 個檔案`,
        visits && `${visits} 筆出勤／巡檢紀錄`,
        photos && `${photos} 張現場照片`,
        changes && `${changes} 筆排程歷程`,
      ].filter(Boolean);
      return parts.length ? `這個布設還有${parts.join("、")}，無法刪除。要停止使用請改成「暫停」或「結束」（巡檢與歷史都會保留）` : null;
    };
    const why = await blockers(prisma);
    if (why) return reply.code(409).send({ error: "in_use", message: why });
    try {
      await prisma.$transaction(async (tx) => {
        const again = await blockers(tx);
        if (again) throw Object.assign(new InUse(again));
        await tx.timeCorrection.deleteMany({ where: { deploymentId: dep!.id } });
        await tx.importBatch.deleteMany({ where: { deploymentId: dep!.id } });
        await tx.deployment.delete({ where: { id: dep!.id } }); // events cascade
      });
    } catch (e) {
      if (e instanceof InUse) return reply.code(409).send({ error: "in_use", message: e.message });
      if ((e as { code?: string }).code === "P2003" || (e as { code?: string }).code === "P2014") {
        return reply.code(409).send({ error: "in_use", message: "這個布設剛被其他畫面使用，無法刪除。請重新整理後確認它的巡檢與歷程" });
      }
      throw e;
    }
    await audit(who.userId, "deployment.delete", "Deployment", dep!.id);
    return { ok: true };
  });
}
