// The species reference list (TaiCOL + GBIF key). Read-only here: it is filled by `pnpm cli import-taxa`.
// Any logged-in user may search it; it holds no project data.
import { isAlienSpecies, normalizeSearch, rankTaxa } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const searchQuery = z.object({
  q: z.string().trim().min(1, "請輸入要搜尋的名稱").max(100),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** More than the page asks for: ranking happens after the database filter, so the best match must be among them. */
const CANDIDATES = 300;

export function registerTaxaRoutes(app: FastifyInstance, prisma: PrismaClient) {
  app.get("/api/taxa/search", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    const parsed = searchQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_query", message: parsed.error.issues[0]?.message ?? "查詢條件不正確" });
    }
    const { q, limit } = parsed.data;
    const key = normalizeSearch(q);
    const rows = await prisma.taxonCatalog.findMany({ where: { searchKey: { contains: key } }, take: CANDIDATES });
    const items = rankTaxa(key, rows, limit).map((r) => ({
      id: r.id,
      taicolId: r.taicolId,
      gbifKey: r.gbifKey,
      rank: r.rank,
      scientificName: r.scientificName,
      author: r.author,
      commonNameZh: r.commonNameZh,
      aliases: r.aliases,
      className: r.className,
      orderName: r.orderName,
      familyName: r.familyName,
      isEndemic: r.isEndemic,
      protectedLevel: r.protectedLevel,
      isAlien: isAlienSpecies({ scientificName: r.scientificName }),
      iucn: r.iucn,
      matchedOn: r.matchedOn,
    }));
    return { items };
  });

  // Is there a list at all, and how old? The tagging screen uses this to say "名錄還沒匯入" instead of finding nothing.
  app.get("/api/taxa/info", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    const [count, latest] = await Promise.all([
      prisma.taxonCatalog.count(),
      prisma.taxonCatalog.findFirst({ orderBy: { importedAt: "desc" }, select: { sourceVersion: true, importedAt: true } }),
    ]);
    return { count, sourceVersion: latest?.sourceVersion ?? null, importedAt: latest?.importedAt ?? null };
  });
}
