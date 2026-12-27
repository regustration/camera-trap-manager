// "製作報告": build a report on this machine, edit it, then publish it as a report website (routes-report-viewer.ts).
//
//   POST /api/projects/:id/reports   draft: stats snapshot + text + the best-rated media of each species
//   GET/PATCH /api/reports/:id       read / edit title and text
//   PUT /api/reports/:id/items       replace the featured media
//   GET/PUT /api/reports/:id/viewer, POST .../viewer/publish|unpublish|rotate   the report website (see routes-report-viewer.ts)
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
  buildReportSections,
  buildReportText,
  REPORT_BLOCK_KEYS,
  TEXT_BLOCK,
  MEDIA_BLOCK,
  defaultReportTitle,
  pickFeatured,
  reportCharts,
  speciesTableRows,
} from "@ctm/core";
import type { Prisma, PrismaClient } from "@ctm/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import { dayParam, dayStart, nextDay } from "./dates.ts";
import { loadProjectStats } from "./routes-stats.ts";
import { clearedPublication, registerReportViewerRoutes } from "./routes-report-viewer.ts";
import type { ShareProvider } from "./services/report-share.ts";
import type { ReportStore } from "@ctm/services";

/** One species (or 人, 車輛) recorded in a file, with how many. */
export interface MediaContent {
  kind: "animal" | "human" | "vehicle";
  speciesId: string | null;
  name: string;
  count: number;
}

export interface ReportDeps {
  /** null = pCloud sharing is not configured (PCLOUD_ACCESS_TOKEN / PCLOUD_STORAGE_PATH). */
  share: ShareProvider | null;
  /** Where the static report viewer is hosted (REPORT_VIEWER_URL); null = not set, the report website has no address to show. */
  viewerUrl?: string | null;
  /** The copy readers get while this machine is off (R2); null/absent = only this server answers them. */
  store?: ReportStore | null;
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
  layout: z
    .object({ order: z.array(z.enum(REPORT_BLOCK_KEYS as [string, ...string[]])).max(REPORT_BLOCK_KEYS.length), hidden: z.array(z.enum([TEXT_BLOCK, MEDIA_BLOCK])).max(2) })
    .optional(),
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

  /** Everything recorded in each file (its own records win over its event's): one entry per species, 人 and 車輛. */
  async function contentsByMedia(ids: string[], nameOf: Map<string, string>): Promise<Map<string, MediaContent[]>> {
    const select = { observationType: true, speciesId: true, count: true } as const;
    const rows = ids.length
      ? await prisma.media.findMany({ where: { id: { in: ids } }, select: { id: true, observations: { select }, event: { select: { observations: { select } } } } })
      : [];
    return new Map(
      rows.map((m) => {
        const found = new Map<string, MediaContent>();
        for (const o of m.observations.length ? m.observations : (m.event?.observations ?? [])) {
          const kind = o.observationType;
          if (kind !== "animal" && kind !== "human" && kind !== "vehicle") continue;
          const name = kind === "animal" ? speciesLabel(o.speciesId, nameOf, false) : kind === "human" ? "人" : "車輛";
          const entry = found.get(name) ?? { kind, speciesId: o.speciesId, name, count: 0 };
          entry.count += o.count && o.count > 0 ? o.count : 1;
          found.set(name, entry);
        }
        return [m.id, [...found.values()]];
      }),
    );
  }

  /** The contents with the marks the badges need: alien from the project's list, the level from the report's statistics. */
  async function markedContents(report: { projectId: string; snapshot: unknown }, ids: string[]) {
    const species = await prisma.species.findMany({ where: { projectId: report.projectId }, select: { id: true, commonName: true, alien: true } });
    const alien = new Set(species.filter((s) => s.alien).map((s) => s.id));
    const level = new Map((report.snapshot as ProjectStats).species.map((s) => [s.speciesId, s.protectedLevel ?? null]));
    const contents = await contentsByMedia(ids, new Map(species.map((s) => [s.id, s.commonName])));
    return (mediaId: string) =>
      (contents.get(mediaId) ?? []).map((c) => ({ ...c, alien: alien.has(c.speciesId ?? ""), protectedLevel: level.get(c.speciesId) ?? null }));
  }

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
    id: true, title: true, publicToken: true, createdAt: true,
    periodFrom: true, periodTo: true,
  } as const;

  app.get<{ Params: { id: string } }>("/api/projects/:id/reports", async (req, reply) => {
    if (!local(req, reply)) return reply;
    if (!(await authorize(prisma, req, reply, req.params.id, "EDITOR"))) return reply;
    const reports = await prisma.report.findMany({ where: { projectId: req.params.id }, select: summaryFields, orderBy: { createdAt: "desc" }, take: 100 });
    return {
      reports: reports.map(({ publicToken, ...r }) => ({ ...r, published: publicToken !== null })),
      shareReady: !!deps.share,
      chartCatalog: REPORT_CHART_CATALOG,
    };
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
    const renderedKeys = req.query.includeUnselectedCharts === "1" ? REPORT_CHART_KEYS : report!.chartKeys;
    const lastRefresh = stats.snapshotAt ? null : await prisma.auditLog.findFirst({
      where: { entity: "Report", entityId: report!.id, action: "report.refresh" },
      orderBy: { createdAt: "desc" }, select: { createdAt: true },
    });
    return {
      id: report!.id,
      title: report!.title,
      published: report!.publicToken !== null,
      createdAt: report!.createdAt,
      snapshotAt: stats.snapshotAt ?? lastRefresh?.createdAt ?? report!.createdAt,
      needsReview: stats.reviewedMetric !== report!.metric,
      projectId: report!.projectId,
      periodFrom: report!.periodFrom,
      periodTo: report!.periodTo,
      bodyText: report!.bodyText,
      summary: stats.summary,
      chartKeys: report!.chartKeys,
      metric: report!.metric,
      independenceMin: stats.independenceMin,
      charts: reportCharts(stats, renderedKeys, report!.metric as AbundanceMetric),
      speciesTable: renderedKeys.includes("speciesTable") ? speciesTableRows(stats, 15, report!.metric as AbundanceMetric) : [],
      chartCatalog: REPORT_CHART_CATALOG,
      textSections: buildReportSections(stats, report!.metric as AbundanceMetric, (await prisma.project.findUnique({ where: { id: report!.projectId }, select: { name: true } }))?.name ?? "專案"),
      // with what each file holds, for the chips on its card
      items: await describeItems(report!).then(async (items) => {
        const contentsOf = await markedContents(report!, items.map((i) => i.mediaId));
        return items.map((item) => ({ ...item, contents: contentsOf(item.mediaId) }));
      }),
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
        note: true,
      },
    });
    const byId = new Map(media.map((m) => [m.id, m]));
    const species = await prisma.species.findMany({ where: { projectId: report!.projectId }, select: { id: true, commonName: true } });
    const nameOf = new Map(species.map((s) => [s.id, s.commonName]));
    const others = await otherMediaIds(top.map((c) => c.mediaId));
    // what each file holds, so whoever picks it sees how many animals and what else came along
    const contentsOf = await markedContents(report!, top.map((c) => c.mediaId));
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
          contents: contentsOf(c.mediaId),
          note: m.note,
        };
      }),
    };
  });

  app.patch<{ Params: { id: string } }>("/api/reports/:id", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, report?.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = patchBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "標題 1-200 字，內文最多 20000 字" });
    const { charts, metric, reviewed, ...rest } = parsed.data;
    const chartKeys = charts === undefined ? undefined : orderedKeys(charts);
    const data: Prisma.ReportUpdateManyMutationInput = { ...rest, metric, ...(chartKeys !== undefined ? { chartKeys } : {}) };
    if (reviewed) {
      data.snapshot = { ...(report!.snapshot as Prisma.JsonObject), reviewedMetric: metric ?? report!.metric };
    }
    const result = await prisma.report.updateMany({ where: { id: report!.id, updatedAt: report!.updatedAt }, data });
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
  /** Anything this report put outside the database: public pCloud links or a website address. */
  const hasRemnants = (r: LoadedReport) => !!r.publicToken || r.items.some((i) => i.pcloudLinkId !== null || !!i.shareUrl);

  /**
   * Takes back everything a publish created: revokes the pCloud links and clears the website address.
   * Each finished step is recorded as it goes, so a failure leaves a state that can simply be retried.
   * On success the report is a clean draft again (nothing of the old publish is kept, so a new publish starts over).
   */
  async function teardown(report: LoadedReport): Promise<{ ok: true; revoked: number } | { ok: false; status: number; message: string; revoked: number }> {
    const links = report.items.filter((i) => i.pcloudLinkId !== null);
    if (links.length && !deps.share) return { ok: false, status: 503, message: "尚未設定 pCloud 分享，無法撤銷連結", revoked: 0 };
    let revoked = 0;
    // The copy in R2 goes first: it is what readers see. Nothing is reported as taken back while it may still be there.
    if (report.publicRemoteAt) {
      if (!deps.store) return { ok: false, status: 503, message: "這份報告在 R2 上有副本，但目前沒有設定 R2（R2_REPORTS_*），無法移除", revoked };
      try {
        await deps.store.remove(report.publicToken!);
      } catch (e) {
        return { ok: false, status: 502, message: `R2 上的副本刪除失敗（${e instanceof Error ? e.message : String(e)}），可再試一次`, revoked };
      }
      await prisma.report.update({ where: { id: report.id }, data: { publicRemoteAt: null } });
    }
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
    await prisma.$transaction([
      prisma.reportItem.updateMany({ where: { reportId: report.id }, data: { shareUrl: null, pcloudLinkId: null } }),
      prisma.report.update({ where: { id: report.id }, data: clearedPublication }),
    ]);
    return { ok: true, revoked };
  }

  /**
   * Deletes a report. A draft with nothing outside needs EDITOR; one that was published (or got part-way) is first
   * taken back (links revoked, website address cleared) and needs ADMIN, like publishing does.
   */
  app.delete<{ Params: { id: string } }>("/api/reports/:id", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, report?.projectId, report && hasRemnants(report) ? "ADMIN" : "EDITOR");
    if (!who) return reply;
    const taken = hasRemnants(report!) ? await teardown(report!) : null;
    if (taken && !taken.ok) return reply.code(taken.status).send({ error: "teardown_failed", message: taken.message });
    await prisma.report.delete({ where: { id: report!.id } });
    await prisma.auditLog.create({
      data: {
        userId: who.userId,
        action: "report.delete",
        entity: "Report",
        entityId: report!.id,
        detail: { title: report!.title, revoked: taken?.revoked ?? 0 },
      },
    });
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>("/api/reports/:id/items", async (req, reply) => {
    if (!local(req, reply)) return reply;
    const report = z.uuid().safeParse(req.params.id).success ? await loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, report?.projectId, "EDITOR");
    if (!who) return reply;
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

  registerReportViewerRoutes(app, prisma, { share: deps.share, viewerUrl: deps.viewerUrl, store: deps.store }, { local, loadReport, speciesLabel, otherMediaIds, contentsByMedia, teardown });
}
