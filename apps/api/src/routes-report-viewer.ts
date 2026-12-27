// "報告網站": the markdown of a report and its publication on the public viewer (docs/report-viewer-design.md).
// Local only, like the rest of the report routes (registerReportRoutes passes in its helpers and calls this).
//
//   GET  /api/reports/:id/viewer            markdown, problems found in it, publication state
//   PUT  /api/reports/:id/viewer            save the markdown / the "hide site names" switch
//   GET  /api/reports/:id/viewer/preview    the payload a reader would get if published now (for the editor preview)
//   GET  /api/reports/:id/viewer/thumb/:n   n-th featured thumbnail, for the preview
//   POST /api/reports/:id/viewer/publish    freeze the payload, give the report its address (ADMIN)
//   POST /api/reports/:id/viewer/unpublish  take the address away (ADMIN)
//   POST /api/reports/:id/viewer/rotate     a new address; the old one stops working at once (ADMIN)
import {
  type AbundanceMetric,
  type ProjectStats,
  type ReportPayload,
  ReportPayloadError,
  type ReportLayout,
  buildReportMarkdown,
  reportSectionBlocks,
  buildReportPayload,
  hasBlockingIssues,
  validateReportMarkdown,
  MAX_MARKDOWN_CHARS,
} from "@ctm/core";
import { Prisma, type PrismaClient } from "@ctm/db";
import { type ReportStore, putReport } from "@ctm/services";
import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import type { ShareProvider } from "./services/report-share.ts";

export const newReportToken = () => randomBytes(16).toString("base64url");

type LoadedReport = NonNullable<Awaited<ReturnType<PrismaClient["report"]["findUnique"]>>> & {
  items: Prisma.ReportItemGetPayload<object>[];
};

export interface ViewerHelpers {
  local: (req: FastifyRequest, reply: FastifyReply) => boolean;
  loadReport: (id: string) => Promise<LoadedReport | null>;
  speciesLabel: (speciesId: string | null, nameOf: Map<string, string>, other: boolean) => string;
  otherMediaIds: (ids: string[]) => Promise<Set<string>>;
  contentsByMedia: (ids: string[], nameOf: Map<string, string>) => Promise<Map<string, Array<{ kind: string; name: string; count: number }>>>;
  /** Revokes the pCloud links and clears the publication (also used when a report is deleted). */
  teardown: (report: LoadedReport) => Promise<{ ok: true } | { ok: false; status: number; message: string }>;
}

const putBody = z.object({
  markdown: z.string().max(MAX_MARKDOWN_CHARS).optional(),
});

/** JSON with sorted keys, so a jsonb round trip (which reorders keys) does not look like a change. */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === "object" && !Array.isArray(val) ? Object.fromEntries(Object.entries(val as object).sort(([a], [b]) => (a < b ? -1 : 1))) : val,
  );
}
const withoutVolatile = (p: ReportPayload) => canon({ ...p, rev: 0, publishedAt: "" });

export function registerReportViewerRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  deps: { share: ShareProvider | null; viewerUrl?: string | null; store?: ReportStore | null },
  h: ViewerHelpers,
) {
  const layoutOf = (r: LoadedReport) => r.layout as ReportLayout | null;
  const markdownOf = (r: LoadedReport) => r.bodyMd ?? buildReportMarkdown(r.bodyText, r.chartKeys, layoutOf(r));
  const orderedItems = (r: LoadedReport) => [...r.items].sort((a, b) => a.sortOrder - b.sortOrder);

  /** The payload for this report as it is now. Deleted media make it fail (they cannot be shown or downloaded). */
  async function payloadOf(report: LoadedReport, rev: number, publishedAt: Date) {
    const items = orderedItems(report);
    const media = await prisma.media.findMany({
      where: { id: { in: items.map((i) => i.mediaId) } },
      select: { id: true, type: true, takenAt: true, sizeBytes: true, deletedAt: true, thumbnail: { select: { mediaId: true } } },
    });
    const byId = new Map(media.map((m) => [m.id, m]));
    const gone = items.filter((i) => !byId.get(i.mediaId) || byId.get(i.mediaId)!.deletedAt);
    const species = await prisma.species.findMany({ where: { projectId: report.projectId }, select: { id: true, commonName: true } });
    const nameOf = new Map(species.map((s) => [s.id, s.commonName]));
    const others = await h.otherMediaIds(items.map((i) => i.mediaId));
    const project = await prisma.project.findUnique({ where: { id: report.projectId }, select: { name: true } });
    const contents = await h.contentsByMedia(items.map((i) => i.mediaId), nameOf);
    const itemInputs = items.map((i) => {
      const m = byId.get(i.mediaId);
      return {
        speciesName: h.speciesLabel(i.speciesId, nameOf, others.has(i.mediaId)),
        // animals only: the public page says nothing about people or vehicles in a file
        contents: (contents.get(i.mediaId) ?? []).filter((c) => c.kind === "animal"),
        type: (m?.type ?? "PHOTO") as "VIDEO" | "PHOTO",
        takenAt: m?.takenAt ?? new Date(0),
        hasThumb: !!m?.thumbnail,
        shareUrl: i.shareUrl,
        sizeBytes: m?.sizeBytes ?? 0n,
      };
    });
    const input = {
      title: report.title,
      projectName: project?.name ?? "專案",
      periodFrom: report.periodFrom,
      periodTo: report.periodTo,
      metric: report.metric as AbundanceMetric,
      markdown: markdownOf(report),
      snapshot: report.snapshot as unknown as ProjectStats,
      items: itemInputs,
      rev,
      publishedAt,
    };
    const { issues } = validateReportMarkdown(input.markdown, itemInputs);
    return { input, issues, gone, mediaIds: items.map((i) => i.mediaId) };
  }

  const stateOf = (r: LoadedReport) => ({
    published: r.publicToken !== null,
    token: r.publicToken,
    url: r.publicToken && deps.viewerUrl ? `${deps.viewerUrl}#${r.publicToken}` : null,
    rev: r.publicRev,
    publishedAt: r.publicPublishedAt,
    viewerConfigured: !!deps.viewerUrl,
  });

  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  /** A report with a copy outside cannot change its address or content when we cannot reach that copy. */
  const unreachable = (r: LoadedReport) => r.publicRemoteAt !== null && !deps.store;
  const NO_STORE = "這份報告在 R2 上有副本，但目前沒有設定 R2（R2_REPORTS_*），無法更新或移除";

  async function load(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply, role: "EDITOR" | "ADMIN") {
    if (!h.local(req, reply)) return null;
    const report = z.uuid().safeParse(req.params.id).success ? await h.loadReport(req.params.id) : null;
    const who = await authorize(prisma, req, reply, report?.projectId, role);
    return who ? { report: report!, who } : null;
  }

  app.get<{ Params: { id: string } }>("/api/reports/:id/viewer", async (req, reply) => {
    const got = await load(req, reply, "EDITOR");
    if (!got) return reply;
    const { report } = got;
    const p = await payloadOf(report, report.publicRev + 1, new Date());
    let upToDate = false;
    if (report.publicPayload && p.gone.length === 0 && !hasBlockingIssues(p.issues)) {
      try {
        upToDate = withoutVolatile(buildReportPayload(p.input)) === withoutVolatile(report.publicPayload as unknown as ReportPayload);
      } catch {
        upToDate = false;
      }
    }
    return {
      markdown: markdownOf(report),
      isCustom: report.bodyMd !== null,
      issues: p.issues,
      goneItems: p.gone.length,
      state: stateOf(report),
      upToDate,
    };
  });

  app.put<{ Params: { id: string } }>("/api/reports/:id/viewer", async (req, reply) => {
    const got = await load(req, reply, "EDITOR");
    if (!got) return reply;
    const parsed = putBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: `內容最多 ${MAX_MARKDOWN_CHARS} 字` });
    const data: Prisma.ReportUpdateInput = {};
    if (parsed.data.markdown !== undefined) data.bodyMd = parsed.data.markdown.replace(/\r\n?/g, "\n");
    await prisma.report.update({ where: { id: got.report.id }, data });
    const md = parsed.data.markdown ?? markdownOf(got.report);
    const p = await payloadOf({ ...got.report, bodyMd: md }, 0, new Date());
    return { ok: true, issues: p.issues };
  });

  app.get<{ Params: { id: string } }>("/api/reports/:id/viewer/preview", async (req, reply) => {
    const got = await load(req, reply, "EDITOR");
    if (!got) return reply;
    const p = await payloadOf(got.report, got.report.publicRev + 1, new Date());
    try {
      // The blocks the editor can move or remove; custom markdown (API only) has none.
      const sections = got.report.bodyMd === null ? reportSectionBlocks(got.report.bodyText, got.report.chartKeys, layoutOf(got.report)) : [];
      return { payload: buildReportPayload(p.input), issues: p.issues, sections, hidden: layoutOf(got.report)?.hidden ?? [] };
    } catch (e) {
      if (e instanceof ReportPayloadError) return reply.code(422).send({ error: "invalid_markdown", message: e.message, issues: e.issues });
      throw e;
    }
  });

  app.get<{ Params: { id: string; n: string } }>("/api/reports/:id/viewer/thumb/:n", async (req, reply) => {
    const got = await load(req, reply, "EDITOR");
    if (!got) return reply;
    const n = Number(req.params.n);
    const item = Number.isInteger(n) ? orderedItems(got.report)[n - 1] : undefined;
    const t = item ? await prisma.mediaThumbnail.findUnique({ where: { mediaId: item.mediaId } }) : null;
    if (!t) return reply.code(404).send({ error: "not_found" });
    return reply.header("Content-Type", t.contentType).header("Cache-Control", "private, max-age=60").send(Buffer.from(t.bytes));
  });

  app.post<{ Params: { id: string } }>("/api/reports/:id/viewer/publish", async (req, reply) => {
    const got = await load(req, reply, "ADMIN");
    if (!got) return reply;
    const { report, who } = got;
    if (report.items.length && !deps.share)
      return reply.code(503).send({ error: "not_configured", message: "尚未設定 pCloud 分享（PCLOUD_ACCESS_TOKEN、PCLOUD_STORAGE_PATH），無法建立原始檔下載連結" });

    // Check the content before any link is made: a mistake in the markdown must not leave public links behind.
    const rev = report.publicRev + 1;
    const first = await payloadOf(report, rev, new Date());
    if (first.gone.length) return reply.code(422).send({ error: "deleted_media", message: "精選清單中有已刪除的檔案，請先移除" });
    if (hasBlockingIssues(first.issues)) return reply.code(422).send({ error: "invalid_markdown", message: "報告內容有錯誤，無法發佈", issues: first.issues });

    // pCloud public links for the originals (items that already have one keep it).
    try {
      const media = await prisma.media.findMany({
        where: { id: { in: report.items.map((i) => i.mediaId) } },
        select: { id: true, pcloudFileId: true, pcloudPath: true },
      });
      const mediaOf = new Map(media.map((m) => [m.id, m]));
      for (const i of report.items) {
        if (i.shareUrl) continue;
        const link = await deps.share!.link(mediaOf.get(i.mediaId)!);
        await prisma.reportItem.update({ where: { id: i.id }, data: { shareUrl: link.url, pcloudLinkId: BigInt(link.linkId) } });
        i.shareUrl = link.url;
      }
    } catch (e) {
      return reply.code(502).send({ error: "publish_failed", message: `建立下載連結失敗：${e instanceof Error ? e.message : String(e)}（可再按一次重試）` });
    }

    const publishedAt = new Date();
    const p = await payloadOf(report, rev, publishedAt);
    const payload = buildReportPayload(p.input);
    const token = report.publicToken ?? newReportToken();
    // R2 before the database: the row never says "published" for a copy readers cannot get.
    if (unreachable(report)) return reply.code(503).send({ error: "not_configured", message: NO_STORE });
    if (deps.store) {
      try {
        await putReport({ prisma, store: deps.store }, { token, payload, mediaIds: p.mediaIds });
      } catch (e) {
        if (!report.publicToken) await deps.store.remove(token).catch(() => undefined);
        return reply.code(502).send({ error: "publish_failed", message: `上傳到 R2 失敗：${message(e)}（可再按一次重試）` });
      }
    }
    const claimed = await prisma.report.updateMany({
      where: { id: report.id, publicRev: report.publicRev },
      data: {
        publicToken: token,
        publicRemoteAt: deps.store ? publishedAt : null,
        publicRev: rev,
        publicPayload: JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue,
        publicMediaIds: p.mediaIds,
        publicPublishedAt: publishedAt,
      },
    });
    if (claimed.count === 0 && !report.publicToken) await deps.store?.remove(token).catch(() => undefined);
    if (claimed.count === 0) return reply.code(409).send({ error: "changed", message: "報告剛剛被別人發佈或修改，請重新整理後再試" });
    await prisma.auditLog.create({
      data: { userId: who.userId, action: "report.viewer.publish", entity: "Report", entityId: report.id, detail: { rev, items: report.items.length } },
    });
    return { state: stateOf((await h.loadReport(report.id))!) };
  });

  app.post<{ Params: { id: string } }>("/api/reports/:id/viewer/unpublish", async (req, reply) => {
    const got = await load(req, reply, "ADMIN");
    if (!got) return reply;
    const { report, who } = got;
    if (report.publicToken === null) return reply.code(409).send({ error: "not_published", message: "這份報告沒有發佈在報告網站上" });
    const taken = await h.teardown(report);
    if (!taken.ok) return reply.code(taken.status).send({ error: "unpublish_failed", message: taken.message });
    await prisma.auditLog.create({ data: { userId: who.userId, action: "report.viewer.unpublish", entity: "Report", entityId: report.id, detail: {} } });
    return { state: stateOf((await h.loadReport(report.id))!) };
  });

  app.post<{ Params: { id: string } }>("/api/reports/:id/viewer/rotate", async (req, reply) => {
    const got = await load(req, reply, "ADMIN");
    if (!got) return reply;
    const { report, who } = got;
    if (report.publicToken === null) return reply.code(409).send({ error: "not_published", message: "這份報告沒有發佈在報告網站上" });
    if (unreachable(report)) return reply.code(503).send({ error: "not_configured", message: NO_STORE });
    const token = newReportToken();
    if (deps.store && report.publicRemoteAt) {
      try {
        await putReport({ prisma, store: deps.store }, { token, payload: report.publicPayload, mediaIds: report.publicMediaIds });
        await deps.store.remove(report.publicToken);
      } catch (e) {
        await deps.store.remove(token).catch(() => undefined);
        return reply.code(502).send({ error: "rotate_failed", message: `更換網址失敗，舊網址可能仍可讀：${message(e)}（請再試一次）` });
      }
    }
    await prisma.report.update({ where: { id: report.id }, data: { publicToken: token } });
    await prisma.auditLog.create({ data: { userId: who.userId, action: "report.viewer.rotate", entity: "Report", entityId: report.id, detail: {} } });
    return { state: stateOf((await h.loadReport(report.id))!) };
  });
}

/** What "no longer on the report website" looks like in the row. Used by the teardown. */
export const clearedPublication = {
  publicToken: null,
  publicRemoteAt: null,
  publicRev: 0,
  publicPayload: Prisma.DbNull,
  publicMediaIds: [],
  publicPublishedAt: null,
} satisfies Prisma.ReportUpdateInput;
