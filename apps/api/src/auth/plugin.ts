import cookie from "@fastify/cookie";
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { type AuthUser, SESSION_COOKIE, resolveSession } from "./sessions.ts";

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
    sessionId: string | null;
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface AuthPluginOptions {
  /** Extra browser origins allowed to send state-changing requests (comma separated in env). */
  allowedOrigins?: string[];
}

/**
 * - parses the session cookie and sets req.user (null when absent/invalid)
 * - CSRF defence for cookie auth: SameSite=Lax cookies plus an Origin check on unsafe methods.
 *   A request whose Origin header does not match the Host (or an allowed origin) is rejected.
 */
export async function authPlugin(app: FastifyInstance, prisma: PrismaClient, opts: AuthPluginOptions = {}) {
  await app.register(cookie);
  app.decorateRequest("user", null);
  app.decorateRequest("sessionId", null);

  app.addHook("onRequest", async (req, reply) => {
    if (!SAFE_METHODS.has(req.method)) {
      const origin = req.headers.origin;
      if (origin) {
        let originHost: string | null = null;
        try {
          originHost = new URL(origin).host;
        } catch {
          originHost = null;
        }
        const ok =
          (originHost !== null && originHost === req.headers.host) || (opts.allowedOrigins ?? []).includes(origin);
        if (!ok) return reply.code(403).send({ error: "bad_origin", message: "請求來源不被允許" });
      }
    }

    const token = req.cookies[SESSION_COOKIE];
    if (token) {
      const found = await resolveSession(prisma, token);
      if (found) {
        req.user = found.user;
        req.sessionId = found.sessionId;
      }
    }
  });
}
