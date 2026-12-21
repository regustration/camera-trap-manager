// Linking an inspection (FieldVisit) to the card that was imported for it (P9, reworked in R1/R2).
//   * One visit <-> one batch, both ways (FieldVisit.importBatchId is unique). A batch of another deployment or project is refused.
//   * "Imported" is judged from the batch's file records, never from the link or from "has at least one media":
//       web upload  -> every file of the picked list is IMPORTED or DUPLICATE (UploadItem)
//       inbox       -> every InboxFile is IMPORTED or DUPLICATE
//       older batch -> no records exist; it keeps the old reading (finished and holds media) but is flagged unverifiable.
//   * Linking is a conditional update: two screens racing for the same visit leave exactly one link, the loser gets 409.
//   * A day that differs between the visit and the batch is shown to the person and needs a yes.
import { Prisma, type PrismaClient } from "@ctm/db";

export type ImportState = "none" | "running" | "partial" | "failed" | "imported";

const RUNNING = new Set(["UPLOADING", "PENDING_ASSIGN", "ASSIGNED", "PROCESSING"]);
export const toDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export const batchSelect = {
  id: true,
  name: true,
  status: true,
  source: true,
  retrievedOn: true,
  curation: true,
  fileCount: true,
  _count: { select: { media: true, uploadItems: true, inboxFiles: true } },
  // the files that are not accounted for yet (bounded: the count is what matters, the rows give the reason)
  uploadItems: { where: { state: { in: ["PENDING", "FAILED"] } }, select: { state: true }, take: 1000 },
  inboxFiles: { where: { state: { notIn: ["IMPORTED", "DUPLICATE"] } }, select: { state: true }, take: 1000 },
} satisfies Prisma.ImportBatchSelect;
export type BatchBrief = Prisma.ImportBatchGetPayload<{ select: typeof batchSelect }>;

export interface Completeness {
  /** Files the card was meant to bring, when that is known. */
  expected: number | null;
  /** Files not yet accounted for (never arrived, cancelled, failed, vanished from the inbox). */
  missing: number;
  failed: number;
  /** false for batches that predate the file records: nothing can confirm they were complete. */
  verifiable: boolean;
}

export function completenessOf(b: Pick<BatchBrief, "_count" | "uploadItems" | "inboxFiles">): Completeness {
  if (b._count.uploadItems > 0) {
    return { expected: b._count.uploadItems, missing: b.uploadItems.length, failed: b.uploadItems.filter((i) => i.state === "FAILED").length, verifiable: true };
  }
  if (b._count.inboxFiles > 0) {
    return { expected: b._count.inboxFiles, missing: b.inboxFiles.length, failed: b.inboxFiles.filter((i) => i.state === "FAILED").length, verifiable: true };
  }
  return { expected: null, missing: 0, failed: 0, verifiable: false };
}

/** Where the import of a collected card stands. null when the visit has nothing to import. */
export function importStateOf(visit: { status: string; result: string | null }, batch: BatchBrief | null): ImportState | null {
  if (visit.status !== "DONE" || visit.result !== "COLLECTED") return null;
  if (!batch) return "none";
  if (RUNNING.has(batch.status)) return "running";
  const c = completenessOf(batch);
  if (!c.verifiable) return batch._count.media > 0 ? "imported" : "failed";
  // short of files: some are accounted for (imported here, or found already stored) -> partial; none at all -> failed
  if (c.missing > 0) return (c.expected ?? 0) - c.missing > 0 || batch._count.media > 0 ? "partial" : "failed";
  return batch._count.media > 0 || (c.expected ?? 0) > 0 ? "imported" : "failed";
}

export const batchView = (b: BatchBrief | null) => {
  if (!b) return null;
  const c = completenessOf(b);
  return {
    id: b.id,
    name: b.name,
    status: b.status,
    source: b.source,
    retrievedOn: toDay(b.retrievedOn),
    curation: b.curation,
    fileCount: b.fileCount,
    mediaCount: b._count.media,
    expected: c.expected,
    missing: c.missing,
    failedCount: c.failed,
    verifiable: c.verifiable,
  };
};

export type LinkResult =
  | { ok: true }
  | { ok: false; code: number; error: string; message: string; extra?: object };

/**
 * Attach `batchId` to the visit. `batchDay` is the batch's collection day when known. Runs inside the caller's
 * transaction so that creating a batch and linking it succeed or fail together.
 */
export async function linkVisitToBatch(
  tx: Prisma.TransactionClient | PrismaClient,
  visitId: string,
  batchId: string,
  opts: { confirmDateMismatch?: boolean; batchDay?: string | null } = {},
): Promise<LinkResult> {
  const visit = await tx.fieldVisit.findUnique({ where: { id: visitId }, include: { importBatch: { select: batchSelect } } });
  if (!visit) return { ok: false, code: 404, error: "not_found", message: "找不到這筆巡檢" };
  if (visit.status !== "DONE" || visit.result !== "COLLECTED") {
    return { ok: false, code: 409, error: "visit_not_collected", message: "只有結果為「已回收」的巡檢可以連結匯入批次" };
  }
  const batch = await tx.importBatch.findUnique({ where: { id: batchId }, select: { ...batchSelect, deploymentId: true, projectId: true, visit: { select: { id: true } }, deployment: { select: { projectId: true } } } });
  const batchProject = batch?.projectId ?? batch?.deployment?.projectId;
  if (!batch || batchProject !== visit.projectId) return { ok: false, code: 404, error: "not_found", message: "找不到這個批次" };
  if (batch.deploymentId !== visit.deploymentId) {
    return { ok: false, code: 400, error: "wrong_deployment", message: "這個批次屬於另一個佈設，不能連到這筆巡檢" };
  }
  if (batch.visit && batch.visit.id !== visit.id) return { ok: false, code: 409, error: "batch_taken", message: "這個批次已經連到另一筆巡檢" };
  if (visit.importBatchId === batch.id) return { ok: true };
  if (batch.curation === "ARCHIVED") return { ok: false, code: 409, error: "batch_archived", message: "這個批次已經歸檔，請先解除歸檔再連結" };
  if (visit.importBatch) {
    const prev = importStateOf(visit, visit.importBatch);
    if (prev === "imported") {
      return { ok: false, code: 409, error: "already_imported", message: "這筆巡檢已經有匯入完成的批次，請先解除連結再換批次" };
    }
    // a running or partly imported card keeps its link until a person unlinks it: replacing it would hide the missing files
    if (prev === "running" || prev === "partial") {
      return { ok: false, code: 409, error: "visit_has_batch", message: "這筆巡檢已經有尚未完成的匯入批次，請先補齊檔案，或解除連結後再換批次" };
    }
  }
  const visitDay = toDay(visit.actualOn);
  const day = opts.batchDay === undefined ? toDay(batch.retrievedOn) : opts.batchDay;
  if (visitDay && day && visitDay !== day && !opts.confirmDateMismatch) {
    return {
      ok: false,
      code: 409,
      error: "date_mismatch",
      message: `巡檢日期是 ${visitDay}，批次的回收日是 ${day}，請確認後再連結`,
      extra: { visitDay, batchDay: day },
    };
  }
  // Conditional on the link the visit had when it was read: a second writer finds nothing to update.
  try {
    const moved = await tx.fieldVisit.updateMany({ where: { id: visit.id, importBatchId: visit.importBatchId }, data: { importBatchId: batch.id } });
    if (moved.count === 0) return { ok: false, code: 409, error: "visit_changed", message: "這筆巡檢剛被別處更新，請重新整理後再試" };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { ok: false, code: 409, error: "batch_taken", message: "這個批次已經連到另一筆巡檢" };
    }
    throw e;
  }
  return { ok: true };
}
