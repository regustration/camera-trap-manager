import { type Storage, planCorrection } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { ALL_FEATURES, type ImportFeatures, type ProxySigner } from "@ctm/services";
import Fastify from "fastify";
import { authPlugin } from "./auth/plugin.ts";
import { type AuthRouteOptions, registerAuthRoutes } from "./auth/routes.ts";
import { type PublicReportOptions, registerPublicReportRoutes } from "./routes-public-report.ts";
import { type ReportDeps, registerReportRoutes } from "./routes-report.ts";
import { registerExportRoutes } from "./routes-export.ts";
import { registerEventSheetRoutes } from "./routes-event-sheet.ts";
import { registerManageRoutes } from "./routes-manage.ts";
import { registerProjectRoutes } from "./routes-projects.ts";
import { registerSearchRoutes } from "./routes-search.ts";
import { registerBatchRoutes } from "./routes-batches.ts";
import { registerInboxRoutes } from "./routes-inbox.ts";
import { registerUploadRoutes } from "./routes-upload.ts";
import { registerUserRoutes } from "./routes-users.ts";
import { registerDashboardRoutes } from "./routes-dashboard.ts";
import { registerSpeciesLinkRoutes } from "./routes-species-link.ts";
import { registerStatsRoutes } from "./routes-stats.ts";
import { registerTaxaAdminRoutes } from "./routes-taxa-admin.ts";
import { registerTaxaRoutes } from "./routes-taxa.ts";
import type { TaxaFiles } from "./services/taxa-update.ts";
import { registerTaggingRoutes } from "./routes-tagging.ts";
import { registerTripRoutes } from "./routes-trips.ts";
import { registerRecoveryRoutes } from "./routes-recovery.ts";
import { registerEventCardRoutes } from "./routes-event-cards.ts";
import { registerDataRoutes } from "./routes.ts";
import { previewBody } from "./schemas.ts";

export interface AppDeps {
  prisma: PrismaClient;
  storage: Storage;
  /** GET a JSON document from a public API (GBIF). Tests pass a fake; the default does the real request. */
  fetchJson?: (url: string) => Promise<unknown>;
  /** Report publishing (the report website + pCloud links). Left out = the report routes do not exist (404): a public server never gets it. */
  reports?: ReportDeps;
  /** Signs R2 play addresses for browser versions. Left out = they are streamed from this machine. */
  proxyStore?: ProxySigner;
  /** Where the species list snapshots are (default: data/taxa). Tests point it elsewhere. */
  taxaFiles?: TaxaFiles;
}

export interface AppOptions extends AuthRouteOptions {
  allowedOrigins?: string[];
  /** Who may read /public/reports/* from a browser page (see routes-public-report.ts). */
  reportViewer?: PublicReportOptions;
  /** Largest single upload in bytes (default 2 GB, or UPLOAD_MAX_BYTES). */
  uploadMaxBytes?: number;
  /** Which import features this server runs (default: all, for tests). The real server derives it from the environment. */
  features?: ImportFeatures;
}

/**
 * With `deps` the app is the real server: login, role checks, data routes.
 * Without it only the stateless endpoints exist (unit tests), so the preview is open there.
 */
export async function buildApp(deps?: AppDeps, opts: AppOptions = {}) {
  const features = opts.features ?? ALL_FEATURES;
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
    registerAuthRoutes(app, deps.prisma, { ...opts, features });
    registerDataRoutes(app, deps);
    registerTaggingRoutes(app, deps.prisma);
    registerExportRoutes(app, deps.prisma);
    registerEventSheetRoutes(app, deps.prisma);
    registerManageRoutes(app, deps.prisma);
    registerProjectRoutes(app, deps.prisma);
    // Import features that are off are not registered (404), not merely hidden: the database is shared with the
    // machine that imports, so a public server must not offer the calls at all.
    if (features.upload) registerUploadRoutes(app, deps, { maxBytes: opts.uploadMaxBytes });
    if (features.inbox) registerInboxRoutes(app, deps.prisma);
    registerUserRoutes(app, deps.prisma);
    registerSearchRoutes(app, deps.prisma);
    registerBatchRoutes(app, deps.prisma);
    registerTripRoutes(app, deps);
    registerRecoveryRoutes(app, deps.prisma);
    registerEventCardRoutes(app, deps.prisma);
    registerStatsRoutes(app, deps.prisma);
    registerDashboardRoutes(app, deps.prisma);
    registerTaxaRoutes(app, deps.prisma);
    registerTaxaAdminRoutes(app, deps.prisma, { fetchJson: deps.fetchJson, files: deps.taxaFiles });
    registerSpeciesLinkRoutes(app, deps.prisma, deps.fetchJson);
    if (deps.reports) registerReportRoutes(app, deps.prisma, deps.reports);
    registerPublicReportRoutes(app, deps.prisma, opts.reportViewer);
  }
  return app;
}
