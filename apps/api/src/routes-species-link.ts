// Tying a project's species to the reference list (TaiCOL) and to GBIF, after the fact:
// species added by hand, and list entries that have no safe GBIF key. Changing a species needs EDITOR.
import { parseGbifKey } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import { type FetchJson, HttpError, httpJson } from "./services/taxa-import.ts";

const linkBody = z.object({ taicolId: z.string().trim().min(1).max(40) });
const gbifBody = z.object({ gbifKey: z.union([z.number().int().positive(), z.string().trim().max(200), z.null()]) });
const candidatesQuery = z.object({ name: z.string().trim().min(2).max(200) });

interface GbifUsage {
  key?: number;
  nubKey?: number;
  acceptedKey?: number;
  scientificName?: string;
  canonicalName?: string;
  rank?: string;
  status?: string;
  family?: string;
  kingdom?: string;
}

const GBIF = "https://api.gbif.org/v1";

export function registerSpeciesLinkRoutes(app: FastifyInstance, prisma: PrismaClient, fetchJson: FetchJson = httpJson) {
  const audit = (userId: string, action: string, entityId: string, detail?: object) =>
    prisma.auditLog.create({ data: { userId, action, entity: "Species", entityId, detail } });
  const load = (id: string) => prisma.species.findUnique({ where: { id } });
  const shape = (s: { id: string; commonName: string; scientificName: string | null; taicolId: string | null; gbifKey: number | null }) => ({
    id: s.id,
    commonName: s.commonName,
    scientificName: s.scientificName,
    taicolId: s.taicolId,
    gbifKey: s.gbifKey,
  });

  // ---- link one species to a list entry
  app.post<{ Params: { id: string } }>("/api/species/:id/link-catalog", async (req, reply) => {
    const sp = await load(req.params.id);
    const who = await authorize(prisma, req, reply, sp?.projectId, "EDITOR");
    if (!who || !sp) return reply;
    const parsed = linkBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請選擇名錄中的物種" });
    const entry = await prisma.taxonCatalog.findUnique({ where: { taicolId: parsed.data.taicolId } });
    if (!entry) return reply.code(404).send({ error: "not_found", message: "名錄裡沒有這個物種" });
    const other = await prisma.species.findFirst({ where: { projectId: sp.projectId, taicolId: entry.taicolId, id: { not: sp.id } } });
    if (other) return reply.code(409).send({ error: "duplicate", message: `這個專案已經有「${other.commonName}」對應到同一個名錄物種` });

    const updated = await prisma.species.update({
      where: { id: sp.id },
      data: { taicolId: entry.taicolId, gbifKey: entry.gbifKey, scientificName: entry.scientificName },
    });
    await audit(who.userId, "species.link", sp.id, { name: sp.commonName, taicolId: entry.taicolId, from: sp.scientificName, to: entry.scientificName });
    return { ...shape(updated), scientificNameChanged: sp.scientificName !== entry.scientificName };
  });

  app.delete<{ Params: { id: string } }>("/api/species/:id/link-catalog", async (req, reply) => {
    const sp = await load(req.params.id);
    const who = await authorize(prisma, req, reply, sp?.projectId, "EDITOR");
    if (!who || !sp) return reply;
    const updated = await prisma.species.update({ where: { id: sp.id }, data: { taicolId: null, gbifKey: null } });
    await audit(who.userId, "species.unlink", sp.id, { name: sp.commonName, taicolId: sp.taicolId });
    return shape(updated);
  });

  // ---- link every species whose scientific name is exactly one list entry's
  app.post<{ Params: { id: string } }>("/api/projects/:id/species/link-exact", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "EDITOR");
    if (!who) return reply;
    const projectId = req.params.id;
    const loose = await prisma.species.findMany({ where: { projectId, taicolId: null, scientificName: { not: null } } });
    const taken = new Set((await prisma.species.findMany({ where: { projectId, taicolId: { not: null } }, select: { taicolId: true } })).map((s) => s.taicolId!));
    const linked: Array<{ id: string; commonName: string; scientificName: string }> = [];
    let skipped = 0;
    for (const sp of loose) {
      const name = sp.scientificName!.trim();
      const matches = await prisma.taxonCatalog.findMany({ where: { scientificName: { equals: name, mode: "insensitive" } } });
      const only = matches.length === 1 ? matches[0]! : null;
      if (!only || taken.has(only.taicolId)) {
        skipped++;
        continue;
      }
      taken.add(only.taicolId);
      await prisma.species.update({ where: { id: sp.id }, data: { taicolId: only.taicolId, gbifKey: only.gbifKey, scientificName: only.scientificName } });
      await audit(who.userId, "species.link", sp.id, { name: sp.commonName, taicolId: only.taicolId, exact: true });
      linked.push({ id: sp.id, commonName: sp.commonName, scientificName: only.scientificName });
    }
    return { linked, skipped };
  });

  // ---- GBIF: candidates to choose from, and setting the key by hand
  app.get("/api/gbif/candidates", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthenticated", message: "請先登入" });
    const parsed = candidatesQuery.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_query", message: "請輸入至少兩個字" });
    try {
      const rows = (await fetchJson(`${GBIF}/species/suggest?q=${encodeURIComponent(parsed.data.name)}&limit=12`)) as GbifUsage[];
      return {
        items: rows
          .filter((r) => (r.nubKey ?? r.key) && r.scientificName && r.kingdom === "Animalia")
          .map((r) => ({
            key: (r.nubKey ?? r.key)!,
            scientificName: r.scientificName!,
            rank: r.rank ?? null,
            status: r.status ?? null,
            family: r.family ?? null,
          })),
      };
    } catch {
      return reply.code(502).send({ error: "gbif_unreachable", message: "無法連到 GBIF，請稍後再試，或直接貼上 GBIF 的物種網址" });
    }
  });

  app.put<{ Params: { id: string } }>("/api/species/:id/gbif-key", async (req, reply) => {
    const sp = await load(req.params.id);
    const who = await authorize(prisma, req, reply, sp?.projectId, "EDITOR");
    if (!who || !sp) return reply;
    const parsed = gbifBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請輸入 GBIF 識別碼" });

    if (parsed.data.gbifKey === null) {
      const updated = await prisma.species.update({ where: { id: sp.id }, data: { gbifKey: null } });
      await audit(who.userId, "species.gbif_key", sp.id, { name: sp.commonName, from: sp.gbifKey, to: null });
      return { ...shape(updated), checked: null };
    }
    const typed = typeof parsed.data.gbifKey === "number" ? parsed.data.gbifKey : parseGbifKey(parsed.data.gbifKey);
    if (!typed) return reply.code(400).send({ error: "invalid_body", message: "請輸入 GBIF 識別碼（數字），或貼上 gbif.org 的物種網址" });

    // Ask GBIF whether this key exists, and follow a synonym to the accepted name: an unchecked key would put a wrong id in the export.
    let usage: GbifUsage;
    try {
      usage = (await fetchJson(`${GBIF}/species/${typed}`)) as GbifUsage;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return reply.code(400).send({ error: "not_found", message: "GBIF 找不到這個識別碼" });
      return reply.code(502).send({ error: "gbif_unreachable", message: "無法連到 GBIF 確認這個識別碼，請稍後再試" });
    }
    if (!usage?.key) return reply.code(400).send({ error: "not_found", message: "GBIF 找不到這個識別碼" });
    const final = usage.status === "SYNONYM" && usage.acceptedKey ? usage.acceptedKey : usage.key;

    const updated = await prisma.species.update({ where: { id: sp.id }, data: { gbifKey: final } });
    await audit(who.userId, "species.gbif_key", sp.id, { name: sp.commonName, from: sp.gbifKey, to: final, typed });
    return {
      ...shape(updated),
      checked: { name: usage.scientificName ?? null, rank: usage.rank ?? null, status: usage.status ?? null, followedSynonym: final !== usage.key },
    };
  });
}
