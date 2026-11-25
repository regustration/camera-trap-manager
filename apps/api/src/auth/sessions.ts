import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@ctm/db";

export const SESSION_COOKIE = "ctm_session";
export const SESSION_TTL_MS = 14 * 24 * 3600 * 1000;
const REFRESH_WHEN_LEFT_MS = 7 * 24 * 3600 * 1000;

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(prisma: PrismaClient, userId: string, userAgent?: string, now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await prisma.session.create({
    data: { id: hashToken(token), userId, expiresAt, lastUsedAt: now, userAgent: userAgent?.slice(0, 300) },
  });
  return { token, expiresAt };
}

/** Resolve a cookie token to a user, or null if unknown / expired / user disabled. Slides expiry forward. */
export async function resolveSession(
  prisma: PrismaClient,
  token: string,
  now = new Date(),
): Promise<{ user: AuthUser; sessionId: string } | null> {
  const id = hashToken(token);
  const s = await prisma.session.findUnique({ where: { id }, include: { user: true } });
  if (!s) return null;
  if (s.expiresAt <= now || s.user.disabledAt) {
    await prisma.session.delete({ where: { id } }).catch(() => {});
    return null;
  }
  if (s.expiresAt.getTime() - now.getTime() < REFRESH_WHEN_LEFT_MS) {
    await prisma.session.update({
      where: { id },
      data: { expiresAt: new Date(now.getTime() + SESSION_TTL_MS), lastUsedAt: now },
    });
  }
  return { user: { id: s.user.id, email: s.user.email, name: s.user.name }, sessionId: id };
}

export async function destroySession(prisma: PrismaClient, sessionId: string) {
  await prisma.session.deleteMany({ where: { id: sessionId } });
}

/** Revoke every session of a user, optionally keeping one (used on password change). */
export async function destroyUserSessions(prisma: PrismaClient, userId: string, exceptSessionId?: string) {
  await prisma.session.deleteMany({ where: { userId, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) } });
}
