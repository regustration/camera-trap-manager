// "製作報告": build a report on this machine, edit it, then publish it to Notion.
//
//   POST /api/projects/:id/reports   draft: stats snapshot + text + the best-rated media of each species
//   GET/PATCH /api/reports/:id       read / edit title and text
//   PUT /api/reports/:id/items       replace the featured media
//   POST /api/reports/:id/publish    pCloud public links for the originals -> upload thumbnails and charts -> Notion page
//   POST /api/reports/:id/unshare    take the publish back: revoke the pCloud links, trash the Notion page, back to DRAFT
//   DELETE /api/reports/:id          delete a report (a published one is taken back first)
//
// Local only: these routes are not registered on a public server (PUBLIC_MODE), and every handler also refuses a
// request that does not come from the loopback address. Publishing needs ADMIN because it shares original files.
import {
  type AbundanceMetric,
  DEFAULT_INDEPENDENCE_MIN,
  REPORT_CHART_CATALOG,
  REPORT_CHART_KEYS,
  type FeaturedCandidate,
  type ProjectStats,
  buildNotionBlocks,
  buildReportText,
  defaultReportTitle,
  pickFeatured,
  reportCharts,
  speciesTableRows,
} from "@ctm/core";
import type { Prisma, PrismaClient } from "@ctm/db";
import type { NotionPublisher } from "@ctm/services";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import { dayParam, dayStart, nextDay } from "./dates.ts";
import { loadProjectStats } from "./routes-stats.ts";
import type { ShareProvider } from "./services/report-share.ts";

export interface ReportDeps {
  /** null = Notion is not configured (NOTION_TOKEN / NOTION_PARENT_PAGE_ID): drafts work, publishing answers 503. */
  notion: NotionPublisher | null;
  /** null = pCloud sharing is not configured (PCLOUD_ACCESS_TOKEN / PCLOUD_STORAGE_PATH). */
  share: ShareProvider | null;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
export const isLoopback = (ip: string | undefined) => !!ip && LOOPBACK.has(ip);

const metricSchema = z.enum(["RAI", "OI"]);
const chartKeysSchema = z.array(z.enum(REPORT_CHART_KEYS)).max(REPORT_CHART_KEYS.length);
const createBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  from: dayParam.optional(),
  to: dayParam.optional(),
  perSpecies: z.number().int().min(1).max(10).default(3),
  charts: chartKeysSchema.optional(),
  metric: metricSchema.default("RAI"),
  /** Minutes that merge records of one species at one site into one detection. */
  gap: z.number().int().min(1).max(1440).default(DEFAULT_INDEPENDENCE_MIN),
});
const patchBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  bodyText: z.string().max(20_000).optional(),
  charts: chartKeysSchema.optional(),
  metric: metricSchema.optional(),
  reviewed: z.literal(true).optional(),
});
// Record which metric the text was generated or checked against in the same snapshot.
// A stats-only refresh invalidates that check. Older snapshots lack this field.
type ReportSnapshot = ProjectStats & { reviewedMetric?: AbundanceMetric | null; snapshotAt?: string };
function snapshot(stats: ProjectStats, reviewedMetric: AbundanceMetric | null): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify({ ...stats, reviewedMetric, snapshotAt: new Date().toISOString() }));
}
/** Keys in catalog order, no duplicates. */
const orderedKeys = (keys: readonly string[]) => REPORT_CHART_KEYS.filter((k) => keys.includes(k));
const itemsBody = z.object({
  items: z.array(z.object({ mediaId: z.uuid(), speciesId: z.uuid().nullable() })).max(200),
});

const EDITABLE = ["DRAFT", "FAILED"];

export function registerReportRoutes(app: FastifyInstance, prisma: PrismaClient, deps: ReportDeps) {
  /** Refuses anything not from this machine. Returns true when the request may go on. */
  const local = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (isLoopback(req.ip)) return true;
    void reply.code(403).send({ error: "local_only", message: "製作報告只能在本機操作" });
    return false;
  };

  /**
   * Rated, undeleted media of the project, one candidate per (media, species), restricted to the period.
   * With `includeOther`, rated media that no animal is recorded on (people, vehicles, unknown, blank, not tagged yet)
   * come too, as one candidate without a species: the category 其他. The first draft never picks those by itself.
   */
  async function candidatesOf(projectId: string, from?: string | null, to?: string | null, includeOther = false): Promise<FeaturedCandidate[]> {
    const rows = await prisma.media.findMany({
      where: { deletedAt: null, rating: { not: null }, deployment: { projectId } },
      select: {
        id: true,
        rating: true,
        takenAt: true,
        deployment: { select: { timezone: true } },
        observations: { select: { observationType: true, speciesId: true } },
        event: { select: { observations: { select: { observationType: true, speciesId: true } } } },
      },
    });
    const out: FeaturedCandidate[] = [];
    for (const m of rows) {
      const tz = m.deployment.timezone;
      if (from && m.takenAt < dayStart(from, tz)) continue;
      if (to && m.takenAt >= dayStart(nextDay(to), tz)) continue;
      // Observations on the file itself win; otherwise the ones of its event.
      const obs = (m.observations.length ? m.observations : (m.event?.observations ?? [])).filter((o) => o.observationType === "animal");
      for (const sid of new Set(obs.map((o) => o.speciesId))) {
        out.push({ mediaId: m.id, speciesId: sid, rating: m.rating, takenAt: m.takenAt });
      }
      if (!obs.length && includeOther) out.push({ mediaId: m.id, speciesId: null, rating: m.rating, takenAt: m.takenAt });
    }
    return out;
  }

  /** Which of these media have no animal recorded (on the file or on its event): they belong to the category 其他. */
  async function otherMediaIds(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await prisma.media.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        observations: { select: { observationType: true } },
        event: { select: { observations: { select: { observationType: true } } } },
      },
    });
    return new Set(
      rows
        .filter((m) => !(m.observations.length ? m.observations : (m.event?.observations ?? [])).some((o) => o.observationType === "animal"))
        .map((m) => m.id),
    );
  }

  const speciesLabel = (speciesId: string | null, nameOf: Map<string, string>, other: boolean) =>
    speciesId ? (nameOf.get(speciesId) ?? "（已刪除的物種）") : other ? "其他" : "（未指定物種）";

  async function loadReport(id: string) {
    return prisma.report.findUnique({ where: { id }, include: { items: { orderBy: { sortOrder: "asc" } } } });
  }

  /** Items with what the screen needs (never thumbnail bytes or BigInt). */
  async function describeItems(report: NonNullable<Awaited<ReturnType<typeof loadReport>>>) {
    const media = await prisma.media.findMany({
      where: { id: { in: report.items.map((i) => i.mediaId) } },
      select: {
        id: true,
        originalFilename: true,
        type: true,
        takenAt: true,
        rating: true,
        sizeBytes: true,
        deletedAt: true,
        height: true,
        status: true,
        proxyPath: true,
        proxyHeight: true,
        proxySizeBytes: true,
        thumbnail: { select: { mediaId: true } },
      },
    });
    const byId = new Map(media.map((m) => [m.id, m]));
    const species = await prisma.species.findMany({ where: { projectId: report.projectId }, select: { id: true, commonName: true } });
    const nameOf = new Map(species.map((s) => [s.id, s.commonName]));
    const others = await otherMediaIds(report.items.map((i) => i.mediaId));
    return report.items.map((i) => {
      const m = byId.get(i.mediaId);
      return {
        id: i.id,
        mediaId: i.mediaId,
        speciesId: i.speciesId,
        speciesName: speciesLabel(i.speciesId, nameOf, others.has(i.mediaId)),
        filename: m?.originalFilename ?? "",
        type: m?.type ?? "PHOTO",
        takenAt: m?.takenAt ?? null,
        rating: m?.rating ?? null,
        sizeBytes: m ? Number(m.sizeBytes) : 0,
        hasThumb: !!m?.thumbnail,
        // what the video dialog needs to play it
        hasProxy: !!m && m.proxyPath !== null,
        proxyHeight: m?.proxyHeight ?? null,
        proxySizeBytes: m?.proxySizeBytes == null ? null : Number(m.proxySizeBytes),
        height: m?.height ?? null,
        status: m?.status ?? "READY",
        deleted: !m || !!m.deletedAt,
        shared: !!i.shareUrl,
      };
    });
  }

  const summaryFields = {
    id: true, title: true, status: true, notionUrl: true, createdAt: true, publishedAt: true,
    periodFrom: true, periodTo: true,
  } as const;

  app.get<{ Params: { id: string } }>("/api/projects/:id/reports", async (req, reply) => {
    if (!local(req, reply)) return reply;
    if (!(await authorize(prisma, req, reply, req.params.id, "EDITOR"))) return reply;
    const reports = await prisma.report.findMany({ where: { projectId: req.params.id }, select: summaryFields, orderBy: { createdAt: "desc" }, take: 100 });
    return { reports, notionReady: !!deps.notion, shareReady: !!deps.share, chartCatalog: REPORT_CHART_CATALOG };
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/reports", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const who = await authorize(prisma, req, reply, req.params.id, "EDITOR");
    if (!who) return reply;
    const parsed = createBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "欄位不正確" });
    const { from, to, perSpecies, metric, gap } = parsed.data;
    if (from && to && from > to) return reply.code(400).send({ error: "invalid_body", message: "起始日期不能晚於結束日期" });

    const project = await prisma.project.findUnique({ where: { id: req.params.id }, select: { name: true } });
    const stats = await loadProjectStats(prisma, req.params.id, { from, to, gap });
    const picked = pickFeatured(await candidatesOf(req.params.id, from, to), stats.species.map((s) => s.speciesId), perSpecies);

    const report = await prisma.report.create({
      data: {
        projectId: req.params.id,
        title: parsed.data.title ?? defaultReportTitle(project?.name ?? "專案", from, to),
        periodFrom: from ?? null,
        periodTo: to ?? null,
        snapshot: snapshot(stats, metric),
        bodyText: buildReportText(stats, project?.name ?? "專案", metric),
        metric,
        chartKeys: orderedKeys(parsed.data.charts ?? REPORT_CHART_KEYS),
        createdById: who.userId,
        items: { create: picked.map((p, i) => ({ mediaId: p.mediaId, speciesId: p.speciesId, sortOrder: i })) },
      },
      select: { id: true },
    });
    await prisma.auditLog.create({ data: { userId: who.userId, action: "report.create", entity: "Report", entityId: report.id, detail: { items: picked.length } } });
    return reply.code(201).send({ id: report.id });
  });

  app.get<{ Params: { id: string }; Querystring: { includeUnselectedCharts?: string } }>("/api/reports/:id", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    if (!(await authorize(prisma, req, reply, report?.projectId, "EDITOR"))) return reply;
    const stats = report!.snapshot as unknown as ReportSnapshot;
    const editable = EDITABLE.includes(report!.status);
    const renderedKeys = editable && req.query.includeUnselectedCharts === "1" ? REPORT_CHART_KEYS : report!.chartKeys;
    const lastRefresh = stats.snapshotAt ? null : await prisma.auditLog.findFirst({
      where: { entity: "Report", entityId: report!.id, action: "report.refresh" },
      orderBy: { createdAt: "desc" }, select: { createdAt: true },
    });
    return {
      id: report!.id,
      title: report!.title,
      status: report!.status,
      notionUrl: report!.notionUrl,
      createdAt: report!.createdAt,
      publishedAt: report!.publishedAt,
      snapshotAt: stats.snapshotAt ?? lastRefresh?.createdAt ?? report!.createdAt,
      needsReview: stats.reviewedMetric !== report!.metric,
      projectId: report!.projectId,
      periodFrom: report!.periodFrom,
      periodTo: report!.periodTo,
      bodyText: report!.bodyText,
      error: report!.error,
      editable,
      summary: stats.summary,
      chartKeys: report!.chartKeys,
      metric: report!.metric,
      independenceMin: stats.independenceMin,
      charts: reportCharts(stats, renderedKeys, report!.metric as AbundanceMetric),
      speciesTable: renderedKeys.includes("speciesTable") ? speciesTableRows(stats, 15, report!.metric as AbundanceMetric) : [],
      chartCatalog: REPORT_CHART_CATALOG,
      items: await describeItems(report!),
      notionReady: !!deps.notion,
      shareReady: !!deps.share,
    };
  });

  /**
   * Rated files of the project or period, best first, at most 200: what "加入影像" manages. The ones already in the report come
   * too, with `featured: true`, so they can be taken out from the same list. `filters` lists every species (and 其他) that has
   * files, whatever the cut, and `?species=` (a species id, "other" or "none") narrows the list to one.
   */
  app.get<{ Params: { id: string }; Querystring: { species?: string } }>("/api/reports/:id/candidates", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    if (!(await authorize(prisma, req, reply, report?.projectId, "EDITOR"))) return reply;
    const featuredSpecies = new Map(report!.items.map((i) => [i.mediaId, i.speciesId]));
    // A file already in the report shows once, under the species it was featured for.
    const all = (await candidatesOf(report!.projectId, report!.periodFrom, report!.periodTo, true)).filter(
      (c) => !featuredSpecies.has(c.mediaId) || featuredSpecies.get(c.mediaId) === c.speciesId,
    );
    const allOthers = await otherMediaIds([...new Set(all.map((c) => c.mediaId))]);
    const keyOf = (c: FeaturedCandidate) => c.speciesId ?? (allOthers.has(c.mediaId) ? "other" : "none");
    const wanted = req.query.species;
    const pool = wanted ? all.filter((c) => keyOf(c) === wanted) : all;
    pool.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.takenAt.getTime() - a.takenAt.getTime());
    const top = pool.slice(0, 200);
    const media = await prisma.media.findMany({
      where: { id: { in: top.map((c) => c.mediaId) } },
      select: {
        id: true,
        originalFilename: true,
        type: true,
        sizeBytes: true,
        height: true,
        status: true,
        proxyPath: true,
        proxyHeight: true,
        proxySizeBytes: true,
        thumbnail: { select: { mediaId: true } },
      },
    });
    const byId = new Map(media.map((m) => [m.id, m]));
    const species = await prisma.species.findMany({ where: { projectId: report!.projectId }, select: { id: true, commonName: true } });
    const nameOf = new Map(species.map((s) => [s.id, s.commonName]));
    const others = await otherMediaIds(top.map((c) => c.mediaId));
    const counts = new Map<string, number>();
    for (const c of all) counts.set(keyOf(c), (counts.get(keyOf(c)) ?? 0) + 1);
    return {
      filters: [...counts.entries()]
        .map(([key, count]) => ({ key, count, name: key === "other" ? "其他" : key === "none" ? "（未指定物種）" : (nameOf.get(key) ?? "（已刪除的物種）") }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      candidates: top.map((c) => {
        const m = byId.get(c.mediaId)!;
        return {
          mediaId: c.mediaId,
          speciesId: c.speciesId,
          speciesName: speciesLabel(c.speciesId, nameOf, others.has(c.mediaId)),
          featured: featuredSpecies.has(c.mediaId),
          rating: c.rating,
          takenAt: c.takenAt,
          filename: m.originalFilename,
          type: m.type,
          sizeBytes: Number(m.sizeBytes),
          hasThumb: !!m.thumbnail,
          hasProxy: m.proxyPath !== null,
          proxyHeight: m.proxyHeight,
          proxySizeBytes: m.proxySizeBytes === null ? null : Number(m.proxySizeBytes),
          height: m.height,
          status: m.status,
        };
      }),
    };
  });

  app.patch<{ Params: { id: string } }>("/api/reports/:id", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, report?.projectId, "EDITOR");
    if (!who) return reply;
    if (!EDITABLE.includes(report!.status)) return reply.code(409).send({ error: "not_editable", message: "這份報告已發佈或正在發佈，不能再修改" });
    const parsed = patchBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "標題 1-200 字，內文最多 20000 字" });
    const { charts, metric, reviewed, ...rest } = parsed.data;
    const chartKeys = charts === undefined ? undefined : orderedKeys(charts);
    const data: Prisma.ReportUpdateManyMutationInput = { ...rest, metric, ...(chartKeys !== undefined ? { chartKeys } : {}) };
    if (reviewed) {
      data.snapshot = { ...(report!.snapshot as Prisma.JsonObject), reviewedMetric: metric ?? report!.metric };
    }
    const result = await prisma.report.updateMany({ where: { id: report!.id, updatedAt: report!.updatedAt, status: report!.status }, data });
    if (!result.count) return reply.code(409).send({ error: "changed", message: "報告已變更，請重新開啟後再試。" });
    return { ok: true, chartKeys };
  });

  // Re-run the statistics with today's data (same period and independence gap) and replace the snapshot. The text the
  // person wrote is kept unless they ask for a fresh one; the featured files are not touched.
  app.post<{ Params: { id: string } }>("/api/reports/:id/refresh", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, report?.projectId, "EDITOR");
    if (!who) return reply;
    if (!EDITABLE.includes(report!.status)) return reply.code(409).send({ error: "not_editable", message: "這份報告已發佈或正在發佈，不能再重算" });
    const parsed = z.object({ regenerateText: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "欄位不正確" });
    const old = report!.snapshot as unknown as ProjectStats;
    const stats = await loadProjectStats(prisma, report!.projectId, {
      from: report!.periodFrom ?? undefined,
      to: report!.periodTo ?? undefined,
      gap: old.independenceMin,
    });
    const project = await prisma.project.findUnique({ where: { id: report!.projectId }, select: { name: true } });
    await prisma.report.update({
      where: { id: report!.id },
      data: {
        snapshot: snapshot(stats, parsed.data.regenerateText ? report!.metric as AbundanceMetric : null),
        ...(parsed.data.regenerateText ? { bodyText: buildReportText(stats, project?.name ?? "專案", report!.metric as AbundanceMetric) } : {}),
      },
    });
    await prisma.auditLog.create({
      data: { userId: who.userId, action: "report.refresh", entity: "Report", entityId: report!.id, detail: { regenerateText: !!parsed.data.regenerateText } },
    });
    return { ok: true };
  });

  type LoadedReport = NonNullable<Awaited<ReturnType<typeof loadReport>>>;
  /** Anything this report put outside the database: public pCloud links or a Notion page. */
  const hasRemnants = (r: LoadedReport) => !!r.notionPageId || r.items.some((i) => i.pcloudLinkId !== null || !!i.shareUrl);

  /**
   * Takes back everything a publish created: revokes the pCloud links, then moves the Notion page to the trash.
   * Each finished step is recorded as it goes, so a failure leaves a state that can simply be retried.
   * On success the report is a clean draft again (nothing of the old publish is kept, so a new publish starts over).
   */
  async function teardown(report: LoadedReport): Promise<{ ok: true; revoked: number; trashed: boolean } | { ok: false; status: number; message: string; revoked: number }> {
    const links = report.items.filter((i) => i.pcloudLinkId !== null);
    if (links.length && !deps.share) return { ok: false, status: 503, message: "尚未設定 pCloud 分享，無法撤銷連結", revoked: 0 };
    if (report.notionPageId && !deps.notion) return { ok: false, status: 503, message: "尚未設定 Notion，無法刪除 Notion 頁面", revoked: 0 };
    let revoked = 0;
    const failed: string[] = [];
    for (const i of links) {
      try {
        await deps.share!.revoke(Number(i.pcloudLinkId));
        await prisma.reportItem.update({ where: { id: i.id }, data: { shareUrl: null, pcloudLinkId: null } });
        revoked++;
      } catch (e) {
        failed.push(e instanceof Error ? e.message : String(e));
      }
    }
    if (failed.length) return { ok: false, status: 502, message: `已撤銷 ${revoked} 個連結，${failed.length} 個失敗（${failed[0]}），可再試一次`, revoked };
    let trashed = false;
    if (report.notionPageId) {
      try {
        await deps.notion!.trashPage(report.notionPageId);
        trashed = true;
      } catch (e) {
        return { ok: false, status: 502, message: `連結已撤銷，但 Notion 頁面刪除失敗：${e instanceof Error ? e.message : String(e)}，可再試一次`, revoked };
      }
    }
    await prisma.$transaction([
      prisma.reportItem.updateMany({ where: { reportId: report.id }, data: { shareUrl: null, pcloudLinkId: null, notionUploadId: null } }),
      prisma.report.update({ where: { id: report.id }, data: { status: "DRAFT", error: null, notionPageId: null, notionUrl: null, publishedAt: null } }),
    ]);
    return { ok: true, revoked, trashed };
  }

  /**
   * Deletes a report. A draft with nothing outside needs EDITOR; one that was published (or got part-way) is first
   * taken back (links revoked, Notion page trashed) and needs ADMIN, like publishing does.
   */
  app.delete<{ Params: { id: string } }>("/api/reports/:id", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, report?.projectId, report && (report.status === "PUBLISHED" || hasRemnants(report)) ? "ADMIN" : "EDITOR");
    if (!who) return reply;
    if (report!.status === "PUBLISHING") return reply.code(409).send({ error: "not_deletable", message: "正在發佈中，請稍後再試" });
    const taken = hasRemnants(report!) ? await teardown(report!) : null;
    if (taken && !taken.ok) return reply.code(taken.status).send({ error: "teardown_failed", message: taken.message });
    await prisma.report.delete({ where: { id: report!.id } });
    await prisma.auditLog.create({
      data: {
        userId: who.userId,
        action: "report.delete",
        entity: "Report",
        entityId: report!.id,
        detail: { title: report!.title, status: report!.status, revoked: taken?.revoked ?? 0, notionTrashed: taken?.trashed ?? false },
      },
    });
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>("/api/reports/:id/items", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, report?.projectId, "EDITOR");
    if (!who) return reply;
    if (!EDITABLE.includes(report!.status)) return reply.code(409).send({ error: "not_editable", message: "這份報告已發佈或正在發佈，不能再修改" });
    const parsed = itemsBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "精選清單格式不正確（最多 200 筆）" });

    const seen = new Set<string>();
    const items = parsed.data.items.filter((i) => (seen.has(i.mediaId) ? false : (seen.add(i.mediaId), true)));
    const ids = items.map((i) => i.mediaId);
    // Only this project's undeleted media may be featured.
    const ok = await prisma.media.findMany({ where: { id: { in: ids }, deletedAt: null, deployment: { projectId: report!.projectId } }, select: { id: true } });
    if (ok.length !== ids.length) return reply.code(422).send({ error: "invalid_media", message: "清單中有不屬於這個專案或已刪除的檔案" });
    const speciesIds = [...new Set(items.map((i) => i.speciesId).filter((s): s is string => !!s))];
    const known = await prisma.species.count({ where: { id: { in: speciesIds }, projectId: report!.projectId } });
    if (known !== speciesIds.length) return reply.code(422).send({ error: "invalid_species", message: "清單中有不屬於這個專案的物種" });

    // Keep what a retry already did (link, upload) for files that stay in the list.
    await prisma.$transaction([
      prisma.reportItem.deleteMany({ where: { reportId: report!.id, mediaId: { notIn: ids } } }),
      ...items.map((i, n) =>
        prisma.reportItem.upsert({
          where: { reportId_mediaId: { reportId: report!.id, mediaId: i.mediaId } },
          create: { reportId: report!.id, mediaId: i.mediaId, speciesId: i.speciesId, sortOrder: n },
          update: { speciesId: i.speciesId, sortOrder: n },
        }),
      ),
    ]);
    return { count: items.length };
  });

  app.post<{ Params: { id: string } }>("/api/reports/:id/publish", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const found = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, found?.projectId, "ADMIN");
    if (!who) return reply;
    if (!deps.notion || !deps.share) {
      return reply.code(503).send({
        error: "not_configured",
        message: "尚未設定發佈：需要 NOTION_TOKEN、NOTION_PARENT_PAGE_ID、PCLOUD_ACCESS_TOKEN 與 PCLOUD_STORAGE_PATH",
      });
    }
    // Claim it: two clicks must not publish twice.
    const claimed = await prisma.report.updateMany({ where: { id: found!.id, status: { in: ["DRAFT", "FAILED"] } }, data: { status: "PUBLISHING", error: null } });
    if (claimed.count === 0) return reply.code(409).send({ error: "not_editable", message: "這份報告已發佈或正在發佈" });

    const { notion, share } = deps;
    try {
      const report = (await loadReport(found!.id))!;
      const stats = report.snapshot as unknown as ProjectStats;
      const media = await prisma.media.findMany({
        where: { id: { in: report.items.map((i) => i.mediaId) } },
        select: { id: true, originalFilename: true, type: true, takenAt: true, rating: true, sizeBytes: true, pcloudFileId: true, pcloudPath: true, deletedAt: true },
      });
      const mediaOf = new Map(media.map((m) => [m.id, m]));
      for (const i of report.items) {
        if (!mediaOf.get(i.mediaId) || mediaOf.get(i.mediaId)!.deletedAt) throw new Error("精選清單中有已刪除的檔案，請先移除");
      }

      // 1. pCloud public links (resumes: items that already have one are skipped).
      for (const i of report.items) {
        if (i.shareUrl) continue;
        const link = await share.link(mediaOf.get(i.mediaId)!);
        await prisma.reportItem.update({ where: { id: i.id }, data: { shareUrl: link.url, pcloudLinkId: BigInt(link.linkId) } });
        i.shareUrl = link.url;
      }

      // 2. Thumbnails and charts into Notion.
      const thumbIds = new Map<string, string | null>();
      for (const i of report.items) {
        if (i.notionUploadId) {
          thumbIds.set(i.id, i.notionUploadId);
          continue;
        }
        const t = await prisma.mediaThumbnail.findUnique({ where: { mediaId: i.mediaId } });
        if (!t) {
          thumbIds.set(i.id, null);
          continue;
        }
        const uploadId = await notion.uploadFile(`${i.mediaId}.jpg`, t.contentType, t.bytes);
        await prisma.reportItem.update({ where: { id: i.id }, data: { notionUploadId: uploadId } });
        thumbIds.set(i.id, uploadId);
      }
      const charts: Array<{ uploadId: string; caption: string }> = [];
      for (const c of reportCharts(stats, report.chartKeys, report.metric as AbundanceMetric)) {
        charts.push({ uploadId: await notion.uploadFile(`${c.key}.svg`, "image/svg+xml", new TextEncoder().encode(c.svg)), caption: c.caption });
      }

      // 3. The page.
      const speciesRows = await prisma.species.findMany({ where: { projectId: report.projectId }, select: { id: true, commonName: true } });
      const nameOf = new Map(speciesRows.map((s) => [s.id, s.commonName]));
      const others = await otherMediaIds(report.items.map((i) => i.mediaId));
      const blocks = buildNotionBlocks({
        title: report.title,
        bodyText: report.bodyText,
        speciesTable: report.chartKeys.includes("speciesTable") ? speciesTableRows(stats, 15, report.metric as AbundanceMetric) : [],
        metric: report.metric as AbundanceMetric,
        charts,
        items: report.items.map((i) => {
          const m = mediaOf.get(i.mediaId)!;
          return {
            speciesId: i.speciesId,
            speciesName: speciesLabel(i.speciesId, nameOf, others.has(i.mediaId)),
            filename: m.originalFilename,
            type: m.type,
            takenAt: m.takenAt,
            rating: m.rating,
            sizeBytes: Number(m.sizeBytes),
            thumbUploadId: thumbIds.get(i.id) ?? null,
            shareUrl: i.shareUrl,
          };
        }),
      });
      const page = await notion.createPage(report.title, blocks);
      await prisma.report.update({
        where: { id: report.id },
        data: { status: "PUBLISHED", notionPageId: page.id, notionUrl: page.url, publishedAt: new Date(), error: null },
      });
      await prisma.auditLog.create({
        data: { userId: who.userId, action: "report.publish", entity: "Report", entityId: report.id, detail: { items: report.items.length, notionPageId: page.id } },
      });
      return { status: "PUBLISHED", notionUrl: page.url };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await prisma.report.update({ where: { id: found!.id }, data: { status: "FAILED", error: message.slice(0, 500) } });
      return reply.code(502).send({ error: "publish_failed", message: `發佈失敗：${message}（可再按一次重試，已完成的步驟會跳過）` });
    }
  });

  app.post<{ Params: { id: string } }>("/api/reports/:id/unshare", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, report?.projectId, "ADMIN");
    if (!who) return reply;
    if (report!.status === "PUBLISHING") return reply.code(409).send({ error: "publishing", message: "正在發佈中，請稍後再試" });
    // Takes back the whole publish: links revoked, Notion page trashed, and the report is a draft again.
    const taken = await teardown(report!);
    await prisma.auditLog.create({
      data: {
        userId: who.userId,
        action: "report.unshare",
        entity: "Report",
        entityId: report!.id,
        detail: taken.ok ? { revoked: taken.revoked, notionTrashed: taken.trashed } : { revoked: taken.revoked, error: taken.message },
      },
    });
    if (!taken.ok) return reply.code(taken.status).send({ error: "unshare_failed", message: taken.message, revoked: taken.revoked });
    return { revoked: taken.revoked, notionTrashed: taken.trashed, status: "DRAFT" };
  });
}
