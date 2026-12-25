// Maintaining the species reference list (system settings): browse it all, and update it in two steps.
// System administrators only: the list is shared by every project.
import { isAlienSpecies } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { requireSuperuser } from "./auth/superuser.ts";
import type { FetchJson } from "./services/taxa-import.ts";
import { type TaxaFiles, UpdateError, createTaxaUpdater } from "./services/taxa-update.ts";

const startBody = z.object({ source: z.enum(["online", "bundled"]) });

const HISTORY = 20;

export function registerTaxaAdminRoutes(app: FastifyInstance, prisma: PrismaClient, opts: { fetchJson?: FetchJson; files?: TaxaFiles } = {}) {
  const superuser = requireSuperuser(prisma, "只有系統管理員可以維護物種名錄");
  const updater = createTaxaUpdater(prisma, opts);

  const refuse = (reply: FastifyReply, e: unknown) => {
    if (e instanceof UpdateError) return reply.code(409).send({ error: "update_conflict", message: e.message });
    throw e;
  };

  app.get("/api/admin/taxa", async (req, reply) => {
    if (!(await superuser(req, reply))) return reply;
    const [rows, used, logs] = await Promise.all([
      prisma.taxonCatalog.findMany({ orderBy: [{ className: "asc" }, { scientificName: "asc" }], omit: { searchKey: true, id: true } }),
      prisma.species.findMany({ where: { taicolId: { not: null } }, select: { taicolId: true, project: { select: { name: true } } } }),
      prisma.auditLog.findMany({ where: { action: "taxa.import" }, orderBy: { createdAt: "desc" }, take: HISTORY, include: { user: { select: { name: true, email: true } } } }),
    ]);
    const projects = new Map<string, string[]>();
    for (const s of used) projects.set(s.taicolId!, [...(projects.get(s.taicolId!) ?? []), s.project.name]);
    // the current version is that of the latest write (an entry kept only because a project uses it stays older)
    const latest = rows.reduce<(typeof rows)[number] | null>((a, b) => (!a || b.importedAt > a.importedAt ? b : a), null);
    return {
      version: latest?.sourceVersion ?? null,
      importedAt: latest?.importedAt ?? null,
      items: rows.map(({ importedAt: _i, sourceVersion: _v, ...r }) => ({
        ...r,
        isAlien: isAlienSpecies({ scientificName: r.scientificName }),
        projects: projects.get(r.taicolId) ?? [],
      })),
      history: logs.map((l) => ({
        at: l.createdAt,
        by: l.user ? (l.user.name ?? l.user.email) : null,
        ...(l.detail as { source: string; version: string; total: number; changes: Record<string, number> }),
      })),
    };
  });

  app.get("/api/admin/taxa/update", async (req, reply) => {
    if (!(await superuser(req, reply))) return reply;
    return { update: updater.current() };
  });

  app.post("/api/admin/taxa/update", async (req, reply) => {
    if (!(await superuser(req, reply))) return reply;
    const parsed = startBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請選擇資料來源" });
    try {
      return reply.code(202).send({ update: updater.start(parsed.data.source) });
    } catch (e) {
      return refuse(reply, e);
    }
  });

  app.post<{ Params: { id: string } }>("/api/admin/taxa/update/:id/apply", async (req, reply) => {
    const userId = await superuser(req, reply);
    if (!userId) return reply;
    try {
      return await updater.apply(req.params.id, userId);
    } catch (e) {
      return refuse(reply, e);
    }
  });

  app.delete<{ Params: { id: string } }>("/api/admin/taxa/update/:id", async (req, reply) => {
    if (!(await superuser(req, reply))) return reply;
    try {
      updater.discard(req.params.id);
      return { ok: true };
    } catch (e) {
      return refuse(reply, e);
    }
  });
}
