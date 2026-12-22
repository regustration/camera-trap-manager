import {
  type Correction,
  type CorrectionInput,
  findBatchOutliers,
  planCorrection,
  resolveTime,
} from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { createHash } from "node:crypto";
import { archivedBatchIds, archivedMediaInScope } from "./batch.ts";
import { rebuildEvents } from "./events.ts";

/** A correction reaches the files whose raw time is in [rawFrom, rawTo]; with a batchId, only that batch's files. */
type Scope = { rawFrom?: string | null; rawTo?: string | null; batchId?: string | null };

export function toCoreCorrection(row: {
  id: string;
  offsetSec: number;
  scope: unknown;
  createdAt: Date;
  revertedAt: Date | null;
}): Correction {
  const s = (row.scope ?? {}) as Scope;
  return {
    id: row.id,
    offsetSec: row.offsetSec,
    rawFrom: s.rawFrom ? new Date(s.rawFrom) : null,
    rawTo: s.rawTo ? new Date(s.rawTo) : null,
    createdAt: row.createdAt,
    revertedAt: row.revertedAt,
  };
}

/**
 * Recompute takenAt / timeStatus for every media in a deployment from the stored raw times and the
 * currently active corrections. Pure derivation: raw columns are never modified.
 */
export async function recomputeDeploymentTimes(prisma: PrismaClient, deploymentId: string, now = new Date()) {
  const deployment = await prisma.deployment.findUniqueOrThrow({ where: { id: deploymentId } });
  const rows = await prisma.timeCorrection.findMany({ where: { deploymentId } });
  const corrections = rows.map((r) => ({ core: toCoreCorrection(r), batchId: ((r.scope ?? {}) as Scope).batchId ?? null }));
  // Files of an archived batch keep the times they were archived with.
  const frozen = await archivedBatchIds(prisma, deploymentId);
  const media = await prisma.media.findMany({
    where: { deploymentId, deletedAt: null, ...(frozen.length ? { OR: [{ batchId: null }, { batchId: { notIn: frozen } }] } : {}) },
  });
  const outliers = findBatchOutliers(media.map((m) => m.cameraTimeRaw));

  const dep = { tz: deployment.timezone, start: deployment.deploymentStart, end: deployment.deploymentEnd };
  await prisma.$transaction(
    media.map((m, i) => {
      const r = resolveTime({
        containerWall: m.containerTime,
        exifWall: m.cameraTimeSource === "EXIF" ? m.cameraTimeRaw : null,
        mtimeWall: m.fileMtime,
        deployment: dep,
        // a batch-scoped correction applies to that batch's files only
        corrections: corrections.filter((c) => c.batchId === null || c.batchId === m.batchId).map((c) => c.core),
        batchOutlier: outliers[i],
        // The filename month/day check needs the parsed name; recompute it from the stored sequence name.
        filenameMonthDay: monthDayFromName(m.originalFilename),
        now,
      });
      return prisma.media.update({
        where: { id: m.id },
        data: {
          takenAt: r.takenAt,
          appliedOffsetSec: r.appliedOffsetSec,
          timeStatus: r.timeStatus,
          timeNote: r.issues.length ? r.issues.map((x) => `${x.code}: ${x.message}`).join("; ") : null,
        },
      });
    }),
  );
  await rebuildEvents(prisma, deploymentId);
  return media.length;
}

function monthDayFromName(name: string): { month: number; day: number } | null {
  const m = /^(?:bushnell-|browning-)?(\d{2})(\d{2})\d{4}\.[A-Za-z0-9]+$/i.exec(name);
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? { month, day } : null;
}

/** A time change that would reach files of an archived batch: those are locked until the batch is reopened. */
export class BatchArchivedError extends Error {
  count: number;
  constructor(count: number) {
    super(`有 ${count} 個檔案屬於已歸檔的批次，需先解鎖才能校正時間`);
    this.count = count;
  }
}

/** The correction touches a batch that cannot change: its own one when batch-scoped, otherwise any archived file in range. */
async function assertNoArchivedInScope(
  prisma: PrismaClient,
  deploymentId: string,
  scope: { rawFrom: Date | null; rawTo: Date | null; batchId?: string | null },
) {
  if (scope.batchId) {
    if ((await archivedBatchIds(prisma, deploymentId)).includes(scope.batchId)) throw new BatchArchivedError(1);
    return;
  }
  const n = await archivedMediaInScope(prisma, deploymentId, scope);
  if (n) throw new BatchArchivedError(n);
}

/** The same scope is used by preview and apply, including other batches and archive protection. */
export async function previewDeploymentCorrection(
  prisma: PrismaClient,
  args: { deploymentId: string; input: CorrectionInput; batchId?: string | null },
) {
  const deployment = await prisma.deployment.findUniqueOrThrow({ where: { id: args.deploymentId } });
  if (args.batchId) {
    const mine = await prisma.importBatch.count({ where: { id: args.batchId, deploymentId: args.deploymentId } });
    if (!mine) throw new Error("找不到這個批次");
  }
  const media = await prisma.media.findMany({
    where: { deploymentId: args.deploymentId, deletedAt: null, ...(args.batchId ? { batchId: args.batchId } : {}) },
    select: { id: true, cameraTimeRaw: true, batchId: true, originalFilename: true, timeStatus: true, batch: { select: { name: true, curation: true } } },
  });
  const plan = planCorrection(
    media.map((m) => ({ id: m.id, rawWall: m.cameraTimeRaw })),
    args.input,
    deployment.timezone,
  );
  await assertNoArchivedInScope(prisma, args.deploymentId, { rawFrom: plan.rawFrom, rawTo: plan.rawTo, batchId: args.batchId });
  const byId = new Map(media.map((m) => [m.id, m]));
  const groups = new Map<string | null, { id: string | null; name: string | null; count: number }>();
  for (const a of plan.affected) {
    const m = byId.get(a.id)!;
    const group = groups.get(m.batchId) ?? { id: m.batchId, name: m.batch?.name ?? null, count: 0 };
    group.count++;
    groups.set(m.batchId, group);
  }
  const fingerprint = createHash("sha256").update(JSON.stringify({
    method: plan.method,
    offsetSec: plan.offsetSec,
    rawFrom: plan.rawFrom,
    rawTo: plan.rawTo,
    scope: args.batchId ?? null,
    files: plan.affected.map((a) => [a.id, a.rawWall, byId.get(a.id)!.batchId]).sort((a,b) => String(a[0]).localeCompare(String(b[0]))),
  })).digest("hex");
  return { plan, fingerprint, batches: [...groups.values()], names: Object.fromEntries(plan.affected.map((a) => [a.id, byId.get(a.id)!.originalFilename])), alreadyFine: plan.affected.filter((a) => byId.get(a.id)!.timeStatus === "OK").length };
}

/** Persist a correction the user confirmed from a preview, then recompute the deployment. */
export async function applyCorrection(
  prisma: PrismaClient,
  args: { deploymentId: string; userId: string; input: CorrectionInput; reason?: string; batchId?: string | null; fingerprint?: string },
) {
  const { plan, fingerprint } = await previewDeploymentCorrection(prisma, args);
  if (args.fingerprint && args.fingerprint !== fingerprint) throw new Error("影響檔案已變更，請重新預覽後再套用");
  const row = await prisma.timeCorrection.create({
    data: {
      deploymentId: args.deploymentId,
      appliedById: args.userId,
      offsetSec: plan.offsetSec,
      method: plan.method,
      anchorMediaId: args.input.method === "ANCHOR" ? args.input.anchorId : null,
      anchorTrueTime: args.input.method === "ANCHOR" ? args.input.trueWall : null,
      scope: {
        rawFrom: plan.rawFrom?.toISOString() ?? null,
        rawTo: plan.rawTo?.toISOString() ?? null,
        ...(args.batchId ? { batchId: args.batchId } : {}),
      },
      affectedCount: plan.affected.length,
      reason: args.reason,
    },
  });
  await prisma.auditLog.create({
    data: {
      userId: args.userId,
      action: "time_correction.apply",
      entity: "TimeCorrection",
      entityId: row.id,
      detail: { offsetSec: plan.offsetSec, affected: plan.affected.length, batchId: args.batchId ?? undefined },
    },
  });
  await recomputeDeploymentTimes(prisma, args.deploymentId);
  return { correctionId: row.id, offsetSec: plan.offsetSec, affected: plan.affected.length };
}

export async function revertCorrection(prisma: PrismaClient, args: { correctionId: string; userId: string }) {
  const before = await prisma.timeCorrection.findUniqueOrThrow({ where: { id: args.correctionId } });
  const scope = toCoreCorrection(before);
  await assertNoArchivedInScope(prisma, before.deploymentId, {
    rawFrom: scope.rawFrom ?? null,
    rawTo: scope.rawTo ?? null,
    batchId: ((before.scope ?? {}) as Scope).batchId,
  });
  const row = await prisma.timeCorrection.update({
    where: { id: args.correctionId },
    data: { revertedAt: new Date() },
  });
  await prisma.auditLog.create({
    data: { userId: args.userId, action: "time_correction.revert", entity: "TimeCorrection", entityId: row.id },
  });
  await recomputeDeploymentTimes(prisma, row.deploymentId);
}
