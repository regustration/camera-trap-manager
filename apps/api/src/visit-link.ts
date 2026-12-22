// Linking an inspection (FieldVisit) to the card that was imported for it (P9).
//   * One visit <-> one batch (FieldVisit.importBatchId is unique). A batch of another deployment or project is refused.
//   * "Imported" is judged from the batch itself (finished, and it holds files), never from the link alone:
//     creating a batch does not close the to-do, and a restart halfway through changes nothing.
//   * A day that differs between the visit and the batch is shown to the person and needs a yes.
import type { Prisma, PrismaClient } from "@ctm/db";

export type ImportState = "none" | "running" | "failed" | "imported";

const RUNNING = new Set(["UPLOADING", "PENDING_ASSIGN", "ASSIGNED", "PROCESSING"]);
export const toDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export const batchSelect = {
  id: true,
  name: true,
  status: true,
  retrievedOn: true,
  curation: true,
  fileCount: true,
  _count: { select: { media: true } },
} satisfies Prisma.ImportBatchSelect;
export type BatchBrief = Prisma.ImportBatchGetPayload<{ select: typeof batchSelect }>;

/** Where the import of a collected card stands. null when the visit has nothing to import. */
export function importStateOf(visit: { status: string; result: string | null }, batch: Pick<BatchBrief, "status" | "_count"> | null): ImportState | null {
  if (visit.status !== "DONE" || visit.result !== "COLLECTED") return null;
  if (!batch) return "none";
  if (RUNNING.has(batch.status)) return "running";
  return batch._count.media > 0 ? "imported" : "failed";
}

export const batchView = (b: BatchBrief | null) =>
  b ? { id: b.id, name: b.name, status: b.status, retrievedOn: toDay(b.retrievedOn), curation: b.curation, fileCount: b.fileCount, mediaCount: b._count.media } : null;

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
  if (visit.importBatch && importStateOf(visit, visit.importBatch) === "imported") {
    return { ok: false, code: 409, error: "already_imported", message: "這筆巡檢已經有匯入完成的批次，請先解除連結再換批次" };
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
  await tx.fieldVisit.update({ where: { id: visit.id }, data: { importBatchId: batch.id } });
  return { ok: true };
}
