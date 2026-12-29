// Species list and event-level observations (Camtrap DP "observations"). Reading needs VIEWER,
// changing anything needs EDITOR. Species must belong to the same project as the event they tag.
import { isAlienSpecies } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import { lockedBatch } from "./routes-batches.ts";

const OBSERVATION_TYPES = ["animal", "human", "vehicle", "blank", "unknown", "unclassified"] as const;

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .optional();

const speciesBody = z.object({
  commonName: z.string().trim().min(1).max(100),
  scientificName: text(200),
  // a hint only: tagging a rare species suggests keeping a backup of the video
  rare: z.boolean().optional(),
  // alien (non-native) species; omitted = decided from the name when added, left as is when edited
  alien: z.boolean().optional(),
});

const fromCatalogBody = z.object({ taicolId: z.string().trim().min(1).max(40), rare: z.boolean().optional(), alien: z.boolean().optional() });

type SpeciesRow = { id: string; commonName: string; scientificName: string | null; rare: boolean; alien: boolean; taicolId: string | null; gbifKey: number | null };
const speciesJson = (s: SpeciesRow, usageCount: number) => ({
  id: s.id,
  commonName: s.commonName,
  scientificName: s.scientificName,
  rare: s.rare,
  alien: s.alien,
  taicolId: s.taicolId,
  gbifKey: s.gbifKey,
  usageCount,
});

const observationBody = z.object({
  type: z.enum(OBSERVATION_TYPES).default("animal"),
  speciesId: z.uuid().nullable().optional(),
  count: z.number().int().min(1).max(9999).nullable().optional(),
  lifeStage: z.enum(["adult", "subadult", "juvenile"]).nullable().optional(),
  sex: z.enum(["female", "male"]).nullable().optional(),
  behavior: text(200),
  comments: text(1000),
});
type ObservationInput = z.infer<typeof observationBody>;

/** Business rules shared by create and update. Returns an error message or the normalized fields. */
function normalize(b: ObservationInput): { error: string } | { data: Record<string, unknown> } {
  if (b.type === "animal") {
    if (!b.speciesId) return { error: "動物必須選擇物種" };
    return {
      data: {
        observationType: "animal",
        speciesId: b.speciesId,
        count: b.count ?? 1,
        lifeStage: b.lifeStage ?? null,
        sex: b.sex ?? null,
        behavior: b.behavior ?? null,
        comments: b.comments ?? null,
      },
    };
  }
  if (b.speciesId) return { error: "只有「動物」可以指定物種" };
  return {
    data: {
      observationType: b.type,
      speciesId: null,
      count: b.count ?? null,
      lifeStage: null,
      sex: null,
      behavior: null,
      comments: b.comments ?? null,
    },
  };
}

export function registerTaggingRoutes(app: FastifyInstance, prisma: PrismaClient) {
  const audit = (userId: string, action: string, entityId: string, detail?: object) =>
    prisma.auditLog.create({ data: { userId, action, entity: "Observation", entityId, detail } });

  // ------------------------------------------------------------------ species

  app.get<{ Params: { id: string } }>("/api/projects/:id/species", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const rows = await prisma.species.findMany({
      where: { projectId: req.params.id },
      orderBy: { commonName: "asc" },
      include: { _count: { select: { observations: true } } },
    });
    // The protection level lives only in the reference list: read it by the TaiCOL id, never copied into the project.
    const ids = rows.flatMap((s) => (s.taicolId ? [s.taicolId] : []));
    const levels = new Map(
      (ids.length ? await prisma.taxonCatalog.findMany({ where: { taicolId: { in: ids } }, select: { taicolId: true, protectedLevel: true } }) : []).map((e) => [e.taicolId, e.protectedLevel]),
    );
    return rows.map((s) => ({
      id: s.id,
      commonName: s.commonName,
      scientificName: s.scientificName,
      rare: s.rare,
      alien: s.alien,
      taicolId: s.taicolId,
      gbifKey: s.gbifKey,
      protectedLevel: (s.taicolId && levels.get(s.taicolId)) || null,
      usageCount: s._count.observations,
    }));
  });

  // Add a species from the reference list (TaxonCatalog). The names and the GBIF key are copied, so the project keeps
  // what it was tagged with even when the list is updated. Asking again for the same entry returns the existing one.
  app.post<{ Params: { id: string } }>("/api/projects/:id/species/from-catalog", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "EDITOR");
    if (!who) return reply;
    const parsed = fromCatalogBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請選擇名錄中的物種" });
    const projectId = req.params.id;
    const { taicolId, rare, alien } = parsed.data;

    const have = await prisma.species.findUnique({ where: { projectId_taicolId: { projectId, taicolId } }, include: { _count: { select: { observations: true } } } });
    if (have) return reply.code(200).send(speciesJson(have, have._count.observations));

    const entry = await prisma.taxonCatalog.findUnique({ where: { taicolId } });
    if (!entry) return reply.code(404).send({ error: "not_found", message: "名錄裡沒有這個物種" });

    // Two entries can share a Chinese name (a species and its subspecies): the second gets its scientific name appended.
    const plain = entry.commonNameZh ?? entry.scientificName;
    const taken = async (name: string) => !!(await prisma.species.findUnique({ where: { projectId_commonName: { projectId, commonName: name } } }));
    let commonName = plain;
    if (await taken(commonName)) commonName = `${plain}（${entry.scientificName}）`.slice(0, 100);
    if (await taken(commonName)) return reply.code(409).send({ error: "duplicate", message: "已經有同名的物種" });

    const s = await prisma.species.create({
      data: { projectId, commonName, scientificName: entry.scientificName, rare: rare ?? false, alien: alien ?? isAlienSpecies({ scientificName: entry.scientificName }), taicolId: entry.taicolId, gbifKey: entry.gbifKey },
    });
    await audit(who.userId, "species.create", s.id, { projectId, name: s.commonName, taicolId: entry.taicolId });
    return reply.code(201).send(speciesJson(s, 0));
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/species", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "EDITOR");
    if (!who) return reply;
    const parsed = speciesBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請輸入物種名稱" });
    const dup = await prisma.species.findUnique({
      where: { projectId_commonName: { projectId: req.params.id, commonName: parsed.data.commonName } },
    });
    if (dup) return reply.code(409).send({ error: "duplicate", message: "已經有同名的物種" });
    const s = await prisma.species.create({
      data: { projectId: req.params.id, commonName: parsed.data.commonName, scientificName: parsed.data.scientificName ?? null, rare: parsed.data.rare ?? false, alien: parsed.data.alien ?? isAlienSpecies({ scientificName: parsed.data.scientificName, commonName: parsed.data.commonName }) },
    });
    await audit(who.userId, "species.create", s.id, { projectId: req.params.id, name: s.commonName });
    return reply.code(201).send(speciesJson(s, 0));
  });

  const loadSpecies = (id: string) => prisma.species.findUnique({ where: { id } });

  app.patch<{ Params: { id: string } }>("/api/species/:id", async (req, reply) => {
    const sp = await loadSpecies(req.params.id);
    const who = await authorize(prisma, req, reply, sp?.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = speciesBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請輸入物種名稱" });
    const clash = await prisma.species.findFirst({
      where: { projectId: sp!.projectId, commonName: parsed.data.commonName, id: { not: sp!.id } },
    });
    if (clash) return reply.code(409).send({ error: "duplicate", message: "已經有同名的物種" });
    await prisma.species.update({
      where: { id: sp!.id },
      data: {
        commonName: parsed.data.commonName,
        scientificName: parsed.data.scientificName ?? null,
        ...(parsed.data.rare === undefined ? {} : { rare: parsed.data.rare }), // omitted = leave as is
        ...(parsed.data.alien === undefined ? {} : { alien: parsed.data.alien }),
      },
    });
    await audit(who.userId, "species.update", sp!.id, { name: parsed.data.commonName, rare: parsed.data.rare, alien: parsed.data.alien });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/species/:id", async (req, reply) => {
    const sp = await loadSpecies(req.params.id);
    const who = await authorize(prisma, req, reply, sp?.projectId, "EDITOR");
    if (!who) return reply;
    const used = await prisma.observation.count({ where: { speciesId: sp!.id } });
    if (used > 0) return reply.code(409).send({ error: "in_use", message: `這個物種已被 ${used} 筆觀察紀錄使用，無法刪除` });
    await prisma.species.delete({ where: { id: sp!.id } });
    await audit(who.userId, "species.delete", sp!.id, { name: sp!.commonName });
    return { ok: true };
  });

  // ------------------------------------------------------------------ events + observations

  const observationView = (o: {
    id: string;
    observationType: string;
    speciesId: string | null;
    count: number | null;
    lifeStage: string | null;
    sex: string | null;
    behavior: string | null;
    comments: string | null;
    updatedAt: Date;
    species: { commonName: string; scientificName: string | null } | null;
    createdBy: { name: string | null; email: string } | null;
  }) => ({
    id: o.id,
    type: o.observationType,
    speciesId: o.speciesId,
    speciesName: o.species?.commonName ?? null,
    scientificName: o.species?.scientificName ?? null,
    count: o.count,
    lifeStage: o.lifeStage,
    sex: o.sex,
    behavior: o.behavior,
    comments: o.comments,
    updatedAt: o.updatedAt,
    taggedBy: o.createdBy ? (o.createdBy.name ?? o.createdBy.email) : null,
  });
  const obsInclude = {
    species: { select: { commonName: true, scientificName: true } },
    createdBy: { select: { name: true, email: true } },
  } as const;

  app.get<{ Params: { id: string } }>("/api/deployments/:id/events", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({ where: { id: req.params.id } });
    if (!(await authorize(prisma, req, reply, dep?.projectId, "VIEWER"))) return reply;
    const q = z.object({ batchId: z.uuid().optional() }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "invalid_query", message: "批次編號不正確" });
    const events = await prisma.event.findMany({
      // a batch id from another deployment simply matches nothing
      where: { deploymentId: dep!.id, ...(q.data.batchId ? { batchId: q.data.batchId } : {}) },
      orderBy: { startAt: "asc" },
      include: {
        media: {
          where: { deletedAt: null },
          orderBy: { takenAt: "asc" },
          select: { id: true, type: true, originalFilename: true, thumbnail: { select: { mediaId: true } }, proxyPath: true, durationSec: true, backedUpAt: true, rating: true, note: true },
        },
        observations: { orderBy: { createdAt: "asc" }, include: obsInclude },
      },
    });
    return {
      timezone: dep!.timezone,
      events: events.map((e) => ({
        id: e.id,
        batchId: e.batchId,
        startAt: e.startAt,
        endAt: e.endAt,
        keepBackup: e.keepBackup,
        media: e.media.map((m) => ({
          id: m.id,
          filename: m.originalFilename,
          type: m.type,
          hasThumb: m.thumbnail !== null,
          hasProxy: m.proxyPath !== null,
          durationSec: m.durationSec,
          backedUp: m.backedUpAt !== null,
          rating: m.rating,
          note: m.note,
        })),
        observations: e.observations.map(observationView),
      })),
    };
  });

  const loadEvent = (id: string) =>
    prisma.event.findUnique({ where: { id }, include: { deployment: { select: { projectId: true } } } });

  app.get<{ Params: { id: string } }>("/api/events/:id/target", async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(404).send({ error: "not_found" });
    const ev = await loadEvent(req.params.id);
    if (!(await authorize(prisma, req, reply, ev?.deployment.projectId, "VIEWER")) || !ev) return reply;
    return { projectId: ev.deployment.projectId, deploymentId: ev.deploymentId, batchId: ev.batchId };
  });

  /** Species ids must belong to the project (never trust an id from the client). */
  async function speciesProblem(projectId: string, speciesId: string | null | undefined): Promise<string | null> {
    if (!speciesId) return null;
    const sp = await prisma.species.findUnique({ where: { id: speciesId } });
    return sp && sp.projectId === projectId ? null : "找不到這個物種";
  }

  /**
   * Flag (or unflag) an event as a "key video": its originals will be copied by `backup-videos`.
   * A person decides; a rare species only produces a hint in the UI. Unflagging does not delete a copy already made.
   */
  app.put<{ Params: { id: string } }>("/api/events/:id/keep-backup", async (req, reply) => {
    const ev = await loadEvent(req.params.id);
    const who = await authorize(prisma, req, reply, ev?.deployment.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = z.object({ keep: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "keep 必須是 true 或 false" });
    if (await lockedBatch(prisma, reply, [ev!.batchId])) return reply;
    await prisma.event.update({
      where: { id: ev!.id },
      data: parsed.data.keep
        ? { keepBackup: true, keepBackupAt: new Date(), keepBackupById: who.userId }
        : { keepBackup: false, keepBackupAt: null, keepBackupById: null },
    });
    await prisma.auditLog.create({
      data: { userId: who.userId, action: parsed.data.keep ? "event.keep_backup" : "event.unkeep_backup", entity: "Event", entityId: ev!.id },
    });
    return { keepBackup: parsed.data.keep };
  });

  /**
   * Stars (1-5) and a free note on one file, set while tagging so the file can be found again later (the note is
   * searchable). A field left out stays as it is; null clears it.
   */
  app.patch<{ Params: { id: string } }>("/api/media/:id/annotation", async (req, reply) => {
    const m = await prisma.media.findUnique({
      where: { id: req.params.id },
      select: { id: true, deletedAt: true, batchId: true, deployment: { select: { projectId: true } } },
    });
    const who = await authorize(prisma, req, reply, m && !m.deletedAt ? m.deployment.projectId : undefined, "EDITOR");
    if (!who) return reply;
    const parsed = z
      .object({ rating: z.number().int().min(1).max(3).nullable().optional(), note: text(1000) })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "星等需為 1 到 3，備註最多 1000 字" });
    if (await lockedBatch(prisma, reply, [m!.batchId])) return reply;
    const { rating, note } = parsed.data;
    const updated = await prisma.media.update({
      where: { id: m!.id },
      data: { ...(rating === undefined ? {} : { rating }), ...(note === undefined ? {} : { note }) },
      select: { rating: true, note: true },
    });
    await prisma.auditLog.create({
      data: { userId: who.userId, action: "media.annotate", entity: "Media", entityId: m!.id, detail: { rating, note: note === undefined ? undefined : note !== null } },
    });
    return updated;
  });

  /**
   * Temperature / pressure read off the burned-in strip, corrected by hand. Same ranges the reader accepts; null
   * clears a value, a field left out stays. Only for a file the strip was already read on: an unread file would
   * have the value overwritten when the worker gets to it.
   */
  app.patch<{ Params: { id: string } }>("/api/media/:id/overlay", async (req, reply) => {
    const m = await prisma.media.findUnique({
      where: { id: req.params.id },
      select: { id: true, deletedAt: true, batchId: true, overlayReadAt: true, deployment: { select: { projectId: true } } },
    });
    const who = await authorize(prisma, req, reply, m && !m.deletedAt ? m.deployment.projectId : undefined, "EDITOR");
    if (!who) return reply;
    const parsed = z
      .object({
        temperatureC: z.number().min(-40).max(60).nullable().optional(),
        pressureInHg: z.number().min(24).max(32).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "溫度需在 -40 到 60 °C，氣壓需在 24 到 32 inHg" });
    if (!m!.overlayReadAt) return reply.code(409).send({ error: "not_read", message: "背景程式還沒讀這個檔案的資訊條，讀完後再修正" });
    if (await lockedBatch(prisma, reply, [m!.batchId])) return reply;
    const { temperatureC, pressureInHg } = parsed.data;
    const updated = await prisma.media.update({
      where: { id: m!.id },
      data: {
        ...(temperatureC === undefined ? {} : { temperatureC: temperatureC === null ? null : Math.round(temperatureC * 10) / 10 }),
        ...(pressureInHg === undefined ? {} : { pressureInHg: pressureInHg === null ? null : Math.round(pressureInHg * 100) / 100 }),
      },
      select: { temperatureC: true, pressureInHg: true },
    });
    await prisma.auditLog.create({
      data: { userId: who.userId, action: "media.overlay_values", entity: "Media", entityId: m!.id, detail: { temperatureC, pressureInHg } },
    });
    return updated;
  });

  /**
   * "These files are this camera; the OCR misread the name." Sets the stored strip name of the given files to the
   * name registered on the deployment's camera. The raw OCR text (overlayText) is left as it was, and a name is
   * only ever set to the registered one, so this cannot be used to type in an arbitrary value.
   */
  app.post<{ Params: { id: string } }>("/api/deployments/:id/overlay-name", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({
      where: { id: req.params.id },
      select: { id: true, projectId: true, camera: { select: { overlayName: true } } },
    });
    const who = await authorize(prisma, req, reply, dep?.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = z.object({ mediaIds: z.array(z.uuid()).min(1).max(1000) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請指定要修正的檔案" });
    const rows = await prisma.media.findMany({
      where: { id: { in: parsed.data.mediaIds }, deploymentId: dep!.id, deletedAt: null, overlayCameraName: { not: null } },
      select: { id: true, batchId: true, batch: { select: { camera: { select: { overlayName: true } } } } },
    });
    if (!rows.length) return reply.code(404).send({ error: "not_found", message: "找不到可修正的檔案" });
    // Each file takes the name registered on the camera of its own card.
    const byName = new Map<string, string[]>();
    for (const r of rows) {
      const registered = r.batch?.camera ? r.batch.camera.overlayName : dep!.camera.overlayName;
      if (!registered) return reply.code(422).send({ error: "no_registered_name", message: "這台相機還沒登錄畫面上的名稱，沒有可以改成的值" });
      byName.set(registered, [...(byName.get(registered) ?? []), r.id]);
    }
    if (await lockedBatch(prisma, reply, rows.map((r) => r.batchId))) return reply;
    let count = 0;
    for (const [overlayName, ids] of byName) {
      count += (await prisma.media.updateMany({ where: { id: { in: ids } }, data: { overlayCameraName: overlayName } })).count;
    }
    const name = [...byName.keys()].join("、");
    await prisma.auditLog.create({
      data: { userId: who.userId, action: "media.overlay_name", entity: "Deployment", entityId: dep!.id, detail: { count, name } },
    });
    return { updated: count, name };
  });

  app.post<{ Params: { id: string } }>("/api/events/:id/observations", async (req, reply) => {
    const ev = await loadEvent(req.params.id);
    const who = await authorize(prisma, req, reply, ev?.deployment.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = observationBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "欄位不正確", issues: parsed.error.issues });
    const rule = normalize(parsed.data);
    if ("error" in rule) return reply.code(422).send({ error: "invalid_observation", message: rule.error });
    const bad = await speciesProblem(ev!.deployment.projectId, parsed.data.speciesId);
    if (bad) return reply.code(422).send({ error: "invalid_species", message: bad });
    if (await lockedBatch(prisma, reply, [ev!.batchId])) return reply;

    const o = await prisma.observation.create({
      data: { ...rule.data, eventId: ev!.id, observationLevel: "event", classificationMethod: "human", createdById: who.userId },
      include: obsInclude,
    });
    await audit(who.userId, "observation.create", o.id, { eventId: ev!.id, type: o.observationType });
    return reply.code(201).send(observationView(o));
  });

  /**
   * Mark many events as "no animal" at once (empty shots are usually the bulk of a card).
   * Never overwrites someone's tagging: an event that already has anything other than the "unclassified"
   * placeholder is skipped and reported. The placeholder itself is replaced, since "blank" is the answer to it.
   */
  app.post<{ Params: { id: string } }>("/api/deployments/:id/events/mark-blank", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({ where: { id: req.params.id }, select: { id: true, projectId: true } });
    const who = await authorize(prisma, req, reply, dep?.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = z.object({ eventIds: z.array(z.uuid()).min(1).max(500) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請選擇 1 到 500 個事件" });
    const ids = [...new Set(parsed.data.eventIds)];
    const batchesOfIds = await prisma.event.findMany({ where: { id: { in: ids }, deploymentId: dep!.id }, select: { batchId: true } });
    if (await lockedBatch(prisma, reply, batchesOfIds.map((e) => e.batchId))) return reply;

    const result = await prisma.$transaction(async (tx) => {
      // Read inside the transaction: someone may have tagged an event a moment ago.
      const events = await tx.event.findMany({
        where: { id: { in: ids }, deploymentId: dep!.id }, // ids of other deployments are simply not found
        select: { id: true, observations: { select: { observationType: true } } },
      });
      const todo = events.filter((e) => !e.observations.some((o) => o.observationType !== "unclassified")).map((e) => e.id);
      if (todo.length) {
        await tx.observation.deleteMany({ where: { eventId: { in: todo }, observationType: "unclassified" } });
        await tx.observation.createMany({
          data: todo.map((eventId) => ({
            eventId,
            observationType: "blank",
            observationLevel: "event",
            classificationMethod: "human",
            createdById: who.userId,
          })),
        });
      }
      return { marked: todo.length, skipped: events.length - todo.length, notFound: ids.length - events.length, todo };
    });
    if (result.marked) await audit(who.userId, "observation.batch_blank", dep!.id, { count: result.marked, eventIds: result.todo });
    const { todo: _todo, ...summary } = result;
    return summary;
  });

  const loadObservation = (id: string) =>
    prisma.observation.findUnique({
      where: { id },
      include: { event: { include: { deployment: { select: { projectId: true } } } } },
    });

  app.patch<{ Params: { id: string } }>("/api/observations/:id", async (req, reply) => {
    const ob = await loadObservation(req.params.id);
    const who = await authorize(prisma, req, reply, ob?.event?.deployment.projectId, "EDITOR");
    if (!who) return reply;
    const parsed = observationBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "欄位不正確", issues: parsed.error.issues });
    const rule = normalize(parsed.data);
    if ("error" in rule) return reply.code(422).send({ error: "invalid_observation", message: rule.error });
    const bad = await speciesProblem(ob!.event!.deployment.projectId, parsed.data.speciesId);
    if (bad) return reply.code(422).send({ error: "invalid_species", message: bad });
    if (await lockedBatch(prisma, reply, [ob!.event!.batchId])) return reply;

    const o = await prisma.observation.update({ where: { id: ob!.id }, data: rule.data, include: obsInclude });
    await audit(who.userId, "observation.update", o.id, { type: o.observationType });
    return observationView(o);
  });

  app.delete<{ Params: { id: string } }>("/api/observations/:id", async (req, reply) => {
    const ob = await loadObservation(req.params.id);
    const who = await authorize(prisma, req, reply, ob?.event?.deployment.projectId, "EDITOR");
    if (!who) return reply;
    if (await lockedBatch(prisma, reply, [ob!.event?.batchId])) return reply;
    await prisma.observation.delete({ where: { id: ob!.id } });
    await audit(who.userId, "observation.delete", ob!.id, { eventId: ob!.eventId });
    return { ok: true };
  });
}
