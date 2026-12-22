// Projects. Any signed-in user can start a project and becomes its ADMIN; renaming and deleting need ADMIN.
// A project can only be deleted while it has no deployments, so media and tags are never lost with it.
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";

const projectBody = z.object({
  name: z.string().trim().min(1, "請輸入專案名稱").max(100),
  description: z
    .string()
    .trim()
    .max(2000)
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional(),
});

export function registerProjectRoutes(app: FastifyInstance, prisma: PrismaClient) {
  const audit = (userId: string, action: string, entityId: string, detail?: object) =>
    prisma.auditLog.create({ data: { userId, action, entity: "Project", entityId, detail } });

  /** Same name twice among one person's projects would make the picker ambiguous. */
  const nameTaken = (userId: string, name: string, exceptId?: string) =>
    prisma.project.findFirst({
      where: {
        name: { equals: name, mode: "insensitive" },
        members: { some: { userId } },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });

  app.post("/api/projects", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    const parsed = projectBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請輸入專案名稱" });
    if (await nameTaken(req.user.id, parsed.data.name)) {
      return reply.code(409).send({ error: "duplicate", message: "你已經有同名的專案" });
    }
    const project = await prisma.project.create({
      data: {
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        members: { create: { userId: req.user.id, role: "ADMIN" } },
      },
    });
    await audit(req.user.id, "project.create", project.id, { name: project.name });
    return reply.code(201).send({ id: project.id, name: project.name, description: project.description, role: "ADMIN" });
  });

  app.patch<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "ADMIN");
    if (!who) return reply;
    const parsed = projectBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請輸入專案名稱" });
    if (await nameTaken(who.userId, parsed.data.name, req.params.id)) {
      return reply.code(409).send({ error: "duplicate", message: "你已經有同名的專案" });
    }
    await prisma.project.update({
      where: { id: req.params.id },
      data: { name: parsed.data.name, description: parsed.data.description ?? null },
    });
    await audit(who.userId, "project.update", req.params.id, { name: parsed.data.name });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "ADMIN");
    if (!who) return reply;
    const deployments = await prisma.deployment.count({ where: { projectId: req.params.id } });
    if (deployments > 0) {
      return reply
        .code(409)
        .send({ error: "has_deployments", message: `專案底下還有 ${deployments} 個布設，請先刪除布設（有檔案的布設不能刪除）` });
    }
    const project = await prisma.project.findUniqueOrThrow({ where: { id: req.params.id } });
    const online = await prisma.report.count({ where: { projectId: req.params.id, publicRemoteAt: { not: null } } });
    if (online > 0) {
      return reply.code(409).send({ error: "has_published_reports", message: `專案還有 ${online} 份已發佈的報告，請先刪除或取消發佈` });
    }
    // Cameras, species, tags and memberships go with it (cascade); none can hold media without a deployment.
    await prisma.project.delete({ where: { id: req.params.id } });
    await audit(who.userId, "project.delete", req.params.id, { name: project.name });
    return { ok: true };
  });
}
