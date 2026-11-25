// Account management for system administrators (User.isSuperuser): list every account, create accounts,
// reset a password, disable / re-enable, grant or revoke system administration.
// Project roles are separate (auth/authz.ts): being ADMIN of a project does not allow touching other accounts,
// because the same person can belong to other projects.
// Accounts are never deleted: they are referenced by audit logs, corrections, observations and imports.
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { hashPassword, validatePassword } from "./auth/password.ts";
import { destroyUserSessions } from "./auth/sessions.ts";

const email = z.string().trim().toLowerCase().pipe(z.email());
const password = z.string().max(500);

const createBody = z.object({ email, password, name: z.string().trim().max(100).optional() });
const patchBody = z
  .object({
    name: z.string().trim().max(100).optional(),
    disabled: z.boolean().optional(),
    isSuperuser: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "沒有要修改的欄位");

export function registerUserRoutes(app: FastifyInstance, prisma: PrismaClient) {
  const audit = (userId: string, action: string, entityId: string, detail?: object) =>
    prisma.auditLog.create({ data: { userId, action, entity: "User", entityId, detail } });

  /** 401 when signed out, 403 when not a system administrator. Reads the flag fresh so a revoke takes effect at once. */
  async function superuser(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    if (!req.user) {
      void reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
      return null;
    }
    const me = await prisma.user.findUnique({ where: { id: req.user.id }, select: { isSuperuser: true, disabledAt: true } });
    if (!me?.isSuperuser || me.disabledAt) {
      void reply.code(403).send({ error: "forbidden", message: "只有系統管理員可以管理帳號" });
      return null;
    }
    return req.user.id;
  }

  /** Active system administrators other than `exceptId`. */
  const otherActiveSuperusers = (exceptId: string) =>
    prisma.user.count({ where: { isSuperuser: true, disabledAt: null, id: { not: exceptId } } });

  app.get("/api/users", async (req, reply) => {
    if (!(await superuser(req, reply))) return reply;
    const rows = await prisma.user.findMany({
      orderBy: { email: "asc" },
      select: {
        id: true,
        email: true,
        name: true,
        createdAt: true,
        lastLoginAt: true,
        disabledAt: true,
        isSuperuser: true,
        passwordHash: true,
        memberships: { select: { role: true, project: { select: { id: true, name: true } } } },
      },
    });
    return rows.map(({ passwordHash, disabledAt, memberships, ...u }) => ({
      ...u,
      hasPassword: passwordHash !== "!",
      disabled: disabledAt !== null,
      projects: memberships.map((m) => ({ id: m.project.id, name: m.project.name, role: m.role })),
    }));
  });

  app.post("/api/users", async (req, reply) => {
    const actor = await superuser(req, reply);
    if (!actor) return reply;
    const parsed = createBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請輸入有效的 Email 與密碼" });
    const weak = validatePassword(parsed.data.password);
    if (weak) return reply.code(422).send({ error: "weak_password", message: weak });
    if (await prisma.user.findUnique({ where: { email: parsed.data.email } })) {
      return reply.code(409).send({ error: "account_exists", message: "這個 Email 已經有帳號" });
    }
    const user = await prisma.user.create({
      data: {
        email: parsed.data.email,
        name: parsed.data.name || null,
        passwordHash: await hashPassword(parsed.data.password),
      },
    });
    await audit(actor, "user.create", user.id, { email: user.email });
    return reply.code(201).send({ id: user.id });
  });

  app.patch<{ Params: { id: string } }>("/api/users/:id", async (req, reply) => {
    const actor = await superuser(req, reply);
    if (!actor) return reply;
    const parsed = patchBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "欄位不正確" });
    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) return reply.code(404).send({ error: "not_found" });
    const b = parsed.data;

    if (b.disabled === true && target.id === actor) {
      return reply.code(409).send({ error: "self_disable", message: "不能停用你自己的帳號" });
    }
    // Whoever leaves the active system administrators must not be the last one.
    const leaving =
      target.isSuperuser && !target.disabledAt && (b.isSuperuser === false || b.disabled === true);
    if (leaving && (await otherActiveSuperusers(target.id)) === 0) {
      return reply.code(409).send({ error: "last_superuser", message: "至少要保留一位系統管理員" });
    }

    await prisma.user.update({
      where: { id: target.id },
      data: {
        ...(b.name !== undefined ? { name: b.name || null } : {}),
        ...(b.disabled !== undefined ? { disabledAt: b.disabled ? (target.disabledAt ?? new Date()) : null } : {}),
        ...(b.isSuperuser !== undefined ? { isSuperuser: b.isSuperuser } : {}),
      },
    });
    if (b.disabled === true) await destroyUserSessions(prisma, target.id); // signed out everywhere, immediately
    if (b.disabled !== undefined && b.disabled !== !!target.disabledAt) {
      await audit(actor, b.disabled ? "user.disable" : "user.enable", target.id, { email: target.email });
    }
    if (b.isSuperuser !== undefined && b.isSuperuser !== target.isSuperuser) {
      await audit(actor, b.isSuperuser ? "user.grant_superuser" : "user.revoke_superuser", target.id, { email: target.email });
    }
    if (b.name !== undefined && (b.name || null) !== target.name) await audit(actor, "user.rename", target.id);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/users/:id/password", async (req, reply) => {
    const actor = await superuser(req, reply);
    if (!actor) return reply;
    const parsed = z.object({ password }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請輸入新密碼" });
    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) return reply.code(404).send({ error: "not_found" });
    if (target.id === actor) {
      return reply.code(409).send({ error: "self_reset", message: "要改自己的密碼，請用「帳號」裡的改密碼（需要輸入目前的密碼）" });
    }
    const weak = validatePassword(parsed.data.password);
    if (weak) return reply.code(422).send({ error: "weak_password", message: weak });
    await prisma.user.update({ where: { id: target.id }, data: { passwordHash: await hashPassword(parsed.data.password) } });
    await destroyUserSessions(prisma, target.id); // whoever held the old password is signed out
    await audit(actor, "user.password_reset", target.id, { email: target.email });
    return { ok: true };
  });
}
