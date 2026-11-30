// Project-scoped roles. Not being a member looks like "not found" so project ids are not discoverable.
import type { PrismaClient } from "@ctm/db";
import type { FastifyReply, FastifyRequest } from "fastify";

export type Role = "VIEWER" | "EDITOR" | "ADMIN";
const RANK: Record<Role, number> = { VIEWER: 1, EDITOR: 2, ADMIN: 3 };

export const hasRole = (actual: Role, min: Role) => RANK[actual] >= RANK[min];

/** Importing (inbox and web upload) is for project administrators only. Change the rule here; the web app mirrors it in `canUseImport`. */
export const IMPORT_MIN_ROLE: Role = "ADMIN";

export async function roleIn(prisma: PrismaClient, userId: string, projectId: string): Promise<Role | null> {
  const m = await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
  return (m?.role as Role | undefined) ?? null;
}

/**
 * Require a logged-in user with at least `min` role in the project.
 * On failure it sends 401 / 404 / 403 and returns null; callers just `return reply`.
 */
export async function authorize(
  prisma: PrismaClient,
  req: FastifyRequest,
  reply: FastifyReply,
  projectId: string | null | undefined,
  min: Role,
): Promise<{ userId: string; role: Role } | null> {
  if (!req.user) {
    void reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    return null;
  }
  const role = projectId ? await roleIn(prisma, req.user.id, projectId) : null;
  if (!role) {
    void reply.code(404).send({ error: "not_found" });
    return null;
  }
  if (!hasRole(role, min)) {
    void reply.code(403).send({ error: "forbidden", message: "沒有權限執行這個操作" });
    return null;
  }
  return { userId: req.user.id, role };
}
