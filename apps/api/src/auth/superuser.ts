// The check for what only a system administrator (User.isSuperuser) may do. Project roles are in authz.ts.
import type { PrismaClient } from "@ctm/db";
import type { FastifyReply, FastifyRequest } from "fastify";

/** 401 when signed out, 403 when not a system administrator. Reads the flag fresh so a revoke takes effect at once. */
export function requireSuperuser(prisma: PrismaClient, message: string) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<string | null> => {
    if (!req.user) {
      void reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
      return null;
    }
    const me = await prisma.user.findUnique({ where: { id: req.user.id }, select: { isSuperuser: true, disabledAt: true } });
    if (!me?.isSuperuser || me.disabledAt) {
      void reply.code(403).send({ error: "forbidden", message });
      return null;
    }
    return req.user.id;
  };
}
