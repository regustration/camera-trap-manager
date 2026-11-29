import { type Storage, planCorrection } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import Fastify from "fastify";
import { authPlugin } from "./auth/plugin.ts";
import { type AuthRouteOptions, registerAuthRoutes } from "./auth/routes.ts";
import { registerExportRoutes } from "./routes-export.ts";
import { registerManageRoutes } from "./routes-manage.ts";
import { registerProjectRoutes } from "./routes-projects.ts";
import { registerSearchRoutes } from "./routes-search.ts";
import { registerInboxRoutes } from "./routes-inbox.ts";
import { registerUploadRoutes } from "./routes-upload.ts";
import { registerUserRoutes } from "./routes-users.ts";
import { registerDashboardRoutes } from "./routes-dashboard.ts";
import { registerSpeciesLinkRoutes } from "./routes-species-link.ts";
import { registerStatsRoutes } from "./routes-stats.ts";
import { registerTaxaRoutes } from "./routes-taxa.ts";
import { registerTaggingRoutes } from "./routes-tagging.ts";
import { registerDataRoutes } from "./routes.ts";
import { previewBody } from "./schemas.ts";

export interface AppDeps {
  prisma: PrismaClient;
  storage: Storage;
  /** GET a JSON document from a public API (GBIF). Tests pass a fake; the default does the real request. */
  fetchJson?: (url: string) => Promise<unknown>;
}

export interface AppOptions extends AuthRouteOptions {
  allowedOrigins?: string[];
  /** Largest single upload in bytes (default 2 GB, or UPLOAD_MAX_BYTES). */
  uploadMaxBytes?: number;
}

/**
 * With `deps` the app is the real server: login, role checks, data routes.
 * Without it only the stateless endpoints exist (unit tests), so the preview is open there.
 */
export async function buildApp(deps?: AppDeps, opts: AppOptions = {}) {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test", trustProxy: process.env.TRUST_PROXY === "true" });

  if (deps) await authPlugin(app, deps.prisma, { allowedOrigins: opts.allowedOrigins });

  app.get("/health", async () => ({ ok: true }));

  // Stateless preview used by the time-correction screen: nothing is saved here.
  app.post("/api/corrections/preview", async (req, reply) => {
    if (deps && !req.user) return reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    const parsed = previewBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", issues: parsed.error.issues });
    try {
      const plan = planCorrection(parsed.data.items, parsed.data.input, parsed.data.tz);
      return {
        method: plan.method,
        offsetSec: plan.offsetSec,
        rawFrom: plan.rawFrom,
        rawTo: plan.rawTo,
        affected: plan.affected.map((a) => ({
          id: a.id,
          rawWall: a.rawWall,
          beforeUtc: a.beforeUtc,
          afterUtc: a.afterUtc,
        })),
      };
    } catch (e) {
      return reply.code(422).send({ error: "cannot_plan", message: (e as Error).message });
    }
  });

  if (deps) {
    registerAuthRoutes(app, deps.prisma, opts);
    registerDataRoutes(app, deps);
    registerTaggingRoutes(app, deps.prisma);
    registerExportRoutes(app, deps.prisma);
    registerManageRoutes(app, deps.prisma);
    registerProjectRoutes(app, deps.prisma);
    registerUploadRoutes(app, deps, { maxBytes: opts.uploadMaxBytes });
    registerInboxRoutes(app, deps.prisma);
    registerUserRoutes(app, deps.prisma);
    registerSearchRoutes(app, deps.prisma);
    registerStatsRoutes(app, deps.prisma);
    registerDashboardRoutes(app, deps.prisma);
    registerTaxaRoutes(app, deps.prisma);
    registerSpeciesLinkRoutes(app, deps.prisma, deps.fetchJson);
  }
  return app;
}
