import type { PrismaClient } from "@ctm/db";
import { ALL_FEATURES, type ImportFeatures } from "@ctm/services";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { type Role, authorize } from "./authz.ts";
import { FailureLimiter } from "./rate-limit.ts";
import { hashPassword, validatePassword, verifyAgainstDummy, verifyPassword } from "./password.ts";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  createSession,
  destroySession,
  destroyUserSessions,
} from "./sessions.ts";

const email = z.string().trim().toLowerCase().pipe(z.email());
const role = z.enum(["VIEWER", "EDITOR", "ADMIN"]);

const loginBody = z.object({ email, password: z.string().min(1).max(500) });
const passwordBody = z.object({ currentPassword: z.string().min(1).max(500), newPassword: z.string().max(500) });

export interface AuthRouteOptions {
  /** Set the cookie Secure flag (required when served over HTTPS). */
  secureCookie?: boolean;
  /** Injectable clock for the limiter (tests). */
  now?: () => number;
  /** Reported to the web app in /api/auth/me so it can hide import pages this server does not run. */
  features?: ImportFeatures;
}

export function registerAuthRoutes(app: FastifyInstance, prisma: PrismaClient, opts: AuthRouteOptions = {}) {
  // 5 bad passwords per account and 30 per address in 15 minutes.
  const byEmail = new FailureLimiter(5, 15 * 60_000, opts.now);
  const byIp = new FailureLimiter(30, 15 * 60_000, opts.now);

  const audit = (userId: string | null, action: string, detail?: object) =>
    prisma.auditLog.create({ data: { userId, action, entity: "Auth", detail } });

  async function mePayload(userId: string) {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, name: true, isSuperuser: true },
    });
    const members = await prisma.projectMember.findMany({
      where: { userId },
      include: { project: { select: { id: true, name: true, description: true } } },
      orderBy: { project: { name: "asc" } },
    });
    return {
      user,
      capabilities: opts.features ?? ALL_FEATURES,
      projects: members.map((m) => ({
        id: m.project.id,
        name: m.project.name,
        description: m.project.description,
        role: m.role,
      })),
    };
  }

  function setSessionCookie(reply: FastifyReply, token: string) {
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: opts.secureCookie ?? false,
      path: "/",
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
  }

  app.post("/api/auth/login", async (req, reply) => {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請輸入有效的 Email 與密碼" });
    const { email: addr, password } = parsed.data;

    const wait = Math.max(byEmail.retryAfterSec(addr), byIp.retryAfterSec(req.ip));
    if (wait > 0) {
      return reply
        .code(429)
        .header("Retry-After", wait)
        .send({ error: "too_many_attempts", message: `嘗試次數過多，請 ${Math.ceil(wait / 60)} 分鐘後再試` });
    }

    const user = await prisma.user.findUnique({ where: { email: addr } });
    const ok =
      user && !user.disabledAt ? await verifyPassword(password, user.passwordHash) : await verifyAgainstDummy(password);
    if (!ok || !user) {
      byEmail.fail(addr);
      byIp.fail(req.ip);
      await audit(null, "auth.login_failed", { email: addr });
      // Same answer for unknown account, wrong password, disabled account.
      return reply.code(401).send({ error: "invalid_credentials", message: "帳號或密碼錯誤" });
    }

    byEmail.reset(addr);
    const { token } = await createSession(prisma, user.id, req.headers["user-agent"]);
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await audit(user.id, "auth.login");
    setSessionCookie(reply, token);
    return mePayload(user.id);
  });

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.sessionId) {
      await destroySession(prisma, req.sessionId);
      await audit(req.user?.id ?? null, "auth.logout");
    }
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    return mePayload(req.user.id);
  });

  app.post("/api/auth/password", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    const parsed = passwordBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "欄位不正確" });
    const weak = validatePassword(parsed.data.newPassword);
    if (weak) return reply.code(422).send({ error: "weak_password", message: weak });

    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (!(await verifyPassword(parsed.data.currentPassword, user.passwordHash))) {
      return reply.code(403).send({ error: "wrong_password", message: "目前的密碼不正確" });
    }
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(parsed.data.newPassword) } });
    await destroyUserSessions(prisma, user.id, req.sessionId ?? undefined); // sign out everywhere else
    await audit(user.id, "auth.password_change");
    return { ok: true };
  });

  // ------------------------------------------------------------ project members (ADMIN only)

  const needAdmin = (req: FastifyRequest, reply: FastifyReply, projectId: string) =>
    authorize(prisma, req, reply, projectId, "ADMIN");

  async function otherAdmins(projectId: string, exceptUserId: string) {
    return prisma.projectMember.count({ where: { projectId, role: "ADMIN", userId: { not: exceptUserId } } });
  }

  app.get<{ Params: { id: string } }>("/api/projects/:id/members", async (req, reply) => {
    if (!(await needAdmin(req, reply, req.params.id))) return reply;
    const rows = await prisma.projectMember.findMany({
      where: { projectId: req.params.id },
      include: { user: { select: { id: true, email: true, name: true, disabledAt: true } } },
      orderBy: { user: { email: "asc" } },
    });
    return rows.map((m) => ({
      userId: m.user.id,
      email: m.user.email,
      name: m.user.name,
      role: m.role,
      disabled: m.user.disabledAt !== null,
    }));
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/members", async (req, reply) => {
    const who = await needAdmin(req, reply, req.params.id);
    if (!who) return reply;
    // `password` (+ optional `name`) means "this person has no account yet: create one with this initial password".
    const parsed = z
      .object({ email, role, password: z.string().max(500).optional(), name: z.string().trim().max(100).optional() })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請輸入有效的 Email 與角色" });

    let user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (user && parsed.data.password !== undefined) {
      return reply.code(409).send({ error: "account_exists", message: "這個 Email 已經有帳號，不需要再設定密碼" });
    }
    if (!user) {
      if (parsed.data.password === undefined) {
        return reply.code(404).send({ error: "user_not_found", message: "找不到這個帳號，可以勾選「建立新帳號」並設定初始密碼" });
      }
      const weak = validatePassword(parsed.data.password);
      if (weak) return reply.code(422).send({ error: "weak_password", message: weak });
      user = await prisma.user.create({
        data: {
          email: parsed.data.email,
          name: parsed.data.name || null,
          passwordHash: await hashPassword(parsed.data.password),
        },
      });
      await audit(who.userId, "user.create", { userId: user.id, email: user.email, projectId: req.params.id });
    }
    const exists = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: req.params.id, userId: user.id } },
    });
    if (exists) return reply.code(409).send({ error: "already_member", message: "這個使用者已經是成員" });

    await prisma.projectMember.create({
      data: { projectId: req.params.id, userId: user.id, role: parsed.data.role },
    });
    await audit(who.userId, "member.add", { projectId: req.params.id, userId: user.id, role: parsed.data.role });
    return reply.code(201).send({ ok: true });
  });

  app.patch<{ Params: { id: string; userId: string } }>("/api/projects/:id/members/:userId", async (req, reply) => {
    const who = await needAdmin(req, reply, req.params.id);
    if (!who) return reply;
    const parsed = z.object({ role }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "角色不正確" });

    const target = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: req.params.id, userId: req.params.userId } },
    });
    if (!target) return reply.code(404).send({ error: "not_found" });
    if (target.role === "ADMIN" && parsed.data.role !== "ADMIN" && (await otherAdmins(req.params.id, target.userId)) === 0) {
      return reply.code(409).send({ error: "last_admin", message: "專案至少要保留一位管理員" });
    }
    await prisma.projectMember.update({
      where: { projectId_userId: { projectId: req.params.id, userId: req.params.userId } },
      data: { role: parsed.data.role as Role },
    });
    await audit(who.userId, "member.role", {
      projectId: req.params.id,
      userId: target.userId,
      from: target.role,
      to: parsed.data.role,
    });
    return { ok: true };
  });

  app.delete<{ Params: { id: string; userId: string } }>("/api/projects/:id/members/:userId", async (req, reply) => {
    const who = await needAdmin(req, reply, req.params.id);
    if (!who) return reply;
    const target = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: req.params.id, userId: req.params.userId } },
    });
    if (!target) return reply.code(404).send({ error: "not_found" });
    if (target.role === "ADMIN" && (await otherAdmins(req.params.id, target.userId)) === 0) {
      return reply.code(409).send({ error: "last_admin", message: "專案至少要保留一位管理員" });
    }
    await prisma.projectMember.delete({
      where: { projectId_userId: { projectId: req.params.id, userId: req.params.userId } },
    });
    await audit(who.userId, "member.remove", { projectId: req.params.id, userId: target.userId });
    return { ok: true };
  });
}
