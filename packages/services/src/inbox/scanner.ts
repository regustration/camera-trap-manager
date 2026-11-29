// Inbox scanner: walks the inbox, groups files into batches (project + second-level folder), and watches each
// file until its size and mtime stop changing. Never hashes (that is the processor's job, after assignment).
import { type IgnoreReason, classifyEntry, ignoreReason, matchProject, parseInboxPath } from "@ctm/core";
import type { Prisma, PrismaClient } from "@ctm/db";
import type { InboxEntry, InboxSource } from "./source.ts";

/** Arbitrary constant: one scanner at a time per database. */
const SCAN_LOCK = 7_310_001;

export interface ScanResult {
  skipped: boolean; // another scanner holds the lock
  seen: number; // files that count (right type, matched to a project)
  added: number;
  becameReady: number;
  changed: number;
  disappeared: number;
  batchesDeleted: number;
  warnings: string[];
}

const REASON_TEXT: Record<IgnoreReason, string> = {
  hidden: "隱藏檔",
  temporary: "暫存檔（.part / .tmp / .crdownload）",
  junk: "系統檔",
  empty: "0 位元組檔案",
  unsupported: "不支援的檔案類型",
};

interface Candidate {
  entry: InboxEntry;
  projectId: string;
  folder: string | null;
}

/** Step 1, no database writes: read the folder and decide which files count and which project they belong to. */
async function collect(source: InboxSource, projects: Array<{ id: string; name: string }>) {
  const candidates: Candidate[] = [];
  const ignored = new Map<IgnoreReason, number>();
  const noProject = new Map<string, number>();
  const ambiguous = new Map<string, number>();
  let rootFiles = 0;

  for await (const entry of source.scan()) {
    const loc = parseInboxPath(entry.relPath);
    if (!loc) {
      // Under _quarantine or a hidden folder is expected silence; a file lying directly in the root is worth a warning.
      if (!entry.relPath.includes("/") && ignoreReason(entry.relPath, entry.sizeBytes) === null) rootFiles++;
      continue;
    }
    const name = entry.relPath.slice(entry.relPath.lastIndexOf("/") + 1);
    const why = ignoreReason(name, entry.sizeBytes);
    if (why) {
      ignored.set(why, (ignored.get(why) ?? 0) + 1);
      continue;
    }
    const m = matchProject(loc.projectKey, projects);
    if (m.kind === "none") noProject.set(loc.projectKey, (noProject.get(loc.projectKey) ?? 0) + 1);
    else if (m.kind === "ambiguous") ambiguous.set(loc.projectKey, (ambiguous.get(loc.projectKey) ?? 0) + 1);
    else candidates.push({ entry, projectId: m.projectId, folder: loc.folder });
  }

  const warnings: string[] = [];
  for (const [k, n] of noProject) warnings.push(`資料夾「${k}」對不到任何專案（${n} 個檔案被忽略）。資料夾名稱必須和專案名稱完全相同`);
  for (const [k, n] of ambiguous) warnings.push(`資料夾「${k}」對到不只一個同名專案（${n} 個檔案被忽略）`);
  if (rootFiles) warnings.push(`收件匣最上層有 ${rootFiles} 個檔案，要放進「專案名稱/資料夾」底下才會被偵測`);
  for (const [why, n] of ignored) warnings.push(`忽略 ${n} 個${REASON_TEXT[why]}`);
  return { candidates, warnings };
}

export async function scanInbox(
  deps: { prisma: PrismaClient; source: InboxSource },
  opts: { now?: Date; settleSec: number },
): Promise<ScanResult> {
  const { prisma, source } = deps;
  const started = Date.now();
  const now = opts.now ?? new Date();
  const sourceKind = source.kind;
  const batchSource = sourceKind === "LOCAL" ? "LOCAL_INBOX" : "PCLOUD_INBOX";

  const projects = await prisma.project.findMany({ select: { id: true, name: true } });
  const { candidates, warnings } = await collect(source, projects);

  const result: ScanResult = {
    skipped: false,
    seen: candidates.length,
    added: 0,
    becameReady: 0,
    changed: 0,
    disappeared: 0,
    batchesDeleted: 0,
    warnings,
  };

  await prisma.$transaction(
    async (tx) => {
      // Transaction-scoped lock: released at commit/rollback even if the connection is pooled.
      const lock = await tx.$queryRaw<Array<{ got: boolean }>>`SELECT pg_try_advisory_xact_lock(${SCAN_LOCK}) AS got`;
      if (!lock[0]?.got) {
        result.skipped = true;
        return;
      }

      const known = await tx.inboxFile.findMany({
        where: { source: sourceKind, state: { in: ["SEEN", "READY", "RUNNING"] } },
        select: { id: true, ref: true, state: true, sizeBytes: true, mtime: true, lastChangedAt: true, batchId: true },
      });
      const byRef = new Map(known.map((k) => [k.ref, k]));
      const stillThere = new Set<string>();
      const touchedBatches = new Set<string>();
      const batchCache = new Map<string, string>();
      const toReady: string[] = [];

      // The batch a new file joins: an unassigned one for the same project + folder. Locked so a click on "assign"
      // in the API cannot slip in between the lookup and the insert (the file would then join an assigned batch).
      async function pendingBatch(projectId: string, folder: string | null): Promise<string> {
        const key = `${projectId}|${folder === null ? "-" : "+" + folder}`;
        const cached = batchCache.get(key);
        if (cached) return cached;
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "ImportBatch"
          WHERE source = ${batchSource} AND "projectId" = ${projectId}::uuid
            AND "inboxFolder" IS NOT DISTINCT FROM ${folder}::text AND status = 'PENDING_ASSIGN'
          ORDER BY "createdAt" LIMIT 1 FOR UPDATE`;
        const id =
          rows[0]?.id ??
          (
            await tx.importBatch.create({
              data: { projectId, inboxFolder: folder, source: batchSource, status: "PENDING_ASSIGN" },
              select: { id: true },
            })
          ).id;
        batchCache.set(key, id);
        return id;
      }

      const fresh: Prisma.InboxFileCreateManyInput[] = [];
      for (const c of candidates) {
        const k = byRef.get(c.entry.ref) ?? null;
        if (k) stillThere.add(k.ref);
        const cls = classifyEntry(
          { sizeBytes: c.entry.sizeBytes, mtimeMs: c.entry.mtimeMs },
          k && {
            state: k.state as "SEEN" | "READY" | "RUNNING",
            sizeBytes: Number(k.sizeBytes),
            mtimeMs: k.mtime.getTime(),
            lastChangedAt: k.lastChangedAt,
          },
          now,
          opts.settleSec,
        );
        if (cls.action === "new") {
          const batchId = await pendingBatch(c.projectId, c.folder);
          touchedBatches.add(batchId);
          fresh.push({
            batchId,
            source: sourceKind,
            ref: c.entry.ref,
            relPath: c.entry.relPath,
            sizeBytes: BigInt(c.entry.sizeBytes),
            mtime: new Date(c.entry.mtimeMs),
            state: "SEEN",
            firstSeenAt: now,
            lastChangedAt: now,
          });
          result.added++;
        } else if (cls.action === "changed" && k) {
          await tx.inboxFile.update({
            where: { id: k.id },
            data: { sizeBytes: BigInt(c.entry.sizeBytes), mtime: new Date(c.entry.mtimeMs), state: "SEEN", lastChangedAt: now },
          });
          touchedBatches.add(k.batchId);
          result.changed++;
        } else if (cls.action === "ready" && k) {
          toReady.push(k.id);
          touchedBatches.add(k.batchId);
          result.becameReady++;
        }
      }
      if (fresh.length) await tx.inboxFile.createMany({ data: fresh });
      if (toReady.length) await tx.inboxFile.updateMany({ where: { id: { in: toReady } }, data: { state: "READY" } });

      // Rows we expected but did not see. RUNNING is the processor's: it may be moving the file right now.
      const gone = known.filter((k) => !stillThere.has(k.ref) && k.state !== "RUNNING");
      if (gone.length) {
        await tx.inboxFile.updateMany({ where: { id: { in: gone.map((g) => g.id) } }, data: { state: "IGNORED", error: "disappeared" } });
        for (const g of gone) touchedBatches.add(g.batchId);
        result.disappeared = gone.length;
      }

      // fileCount is the scanner's number: every file of the batch that did not vanish.
      // Unassigned batches with nothing left are removed (someone took the files away again).
      const batches = await tx.importBatch.findMany({
        where: { source: batchSource, OR: [{ id: { in: [...touchedBatches] } }, { status: "PENDING_ASSIGN" }] },
        select: { id: true, status: true, fileCount: true },
      });
      const counts = await tx.inboxFile.groupBy({
        by: ["batchId"],
        where: { batchId: { in: batches.map((b) => b.id) }, state: { not: "IGNORED" } },
        _count: true,
      });
      const countOf = new Map(counts.map((c) => [c.batchId, c._count]));
      for (const b of batches) {
        const n = countOf.get(b.id) ?? 0;
        if (n === 0 && b.status === "PENDING_ASSIGN") {
          await tx.importBatch.delete({ where: { id: b.id } });
          result.batchesDeleted++;
        } else if (n !== b.fileCount) {
          await tx.importBatch.update({ where: { id: b.id }, data: { fileCount: n } });
        }
      }

      const scanFields = { scannedAt: now, durationMs: Date.now() - started, fileCount: candidates.length, warnings };
      await tx.inboxScan.upsert({
        where: { source: sourceKind },
        create: { source: sourceKind, ...scanFields },
        update: scanFields,
      });
    },
    { timeout: 120_000, maxWait: 10_000 },
  );

  return result;
}
