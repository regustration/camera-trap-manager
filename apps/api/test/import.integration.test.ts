// Needs the Postgres from docker-compose and a migrated `ctm_test` database; skipped otherwise.
//   docker compose exec db psql -U ctm -d postgres -c "CREATE DATABASE ctm_test OWNER ctm;"
//   DATABASE_URL=postgresql://ctm:ctm@localhost:5432/ctm_test pnpm --filter @ctm/db exec prisma migrate deploy
import { LocalStorage, anchorOffsetSec } from "@ctm/core";
import { createPrisma } from "@ctm/db";
import { existsSync } from "node:fs";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { importFiles } from "../src/services/import.ts";
import { applyCorrection, revertCorrection } from "../src/services/time.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgresql://ctm:ctm@localhost:5432/ctm_test";
const samples = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../tmp");
const names = [
  "browning-IMG_0022.MP4",
  "browning-IMG_0053.MP4",
  "bushnell-01220006.MOV",
  "bushnell-07090001.MOV",
  "bushnell-07220012.MOV",
];
const paths = names.map((n) => join(samples, n));

const prisma = createPrisma(TEST_URL);
let dbUp = false;
try {
  await prisma.$queryRaw`SELECT 1`;
  dbUp = true;
} catch {
  dbUp = false;
}
const run = dbUp && paths.every(existsSync);

describe.skipIf(!run)("import + time correction against Postgres", () => {
  let root: string;
  let storage: LocalStorage;
  let ids: { userId: string; deploymentId: string };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-int-"));
    storage = new LocalStorage(root);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE "AuditLog","Job","Observation","MediaTag","AlbumMedia","Media","Event","TimeCorrection","ImportBatch","Deployment","Camera","Species","Tag","Album","ProjectMember","Project","User" CASCADE`,
    );
    await rm(root, { recursive: true, force: true });
    const user = await prisma.user.create({ data: { email: "t@example.com", passwordHash: "x" } });
    const project = await prisma.project.create({ data: { name: "p" } });
    const camera = await prisma.camera.create({ data: { projectId: project.id, name: "c", brand: "BUSHNELL" } });
    const dep = await prisma.deployment.create({
      data: {
        projectId: project.id,
        cameraId: camera.id,
        timezone: "Asia/Taipei",
        deploymentStart: new Date("2026-07-01T00:00:00Z"),
        deploymentEnd: new Date("2026-10-01T00:00:00Z"),
      },
    });
    ids = { userId: user.id, deploymentId: dep.id };
  });

  const doImport = () =>
    importFiles({ prisma, storage }, { deploymentId: ids.deploymentId, uploadedById: ids.userId, paths });

  it("imports 5 samples, stores them by id only, and puts the batch in REVIEW", async () => {
    const res = await doImport();
    expect(res.failed).toEqual([]);
    expect(res.imported).toHaveLength(5);

    const rows = await prisma.media.findMany({ where: { deploymentId: ids.deploymentId } });
    expect(rows).toHaveLength(5);
    const bad = rows.find((r) => r.originalFilename === "bushnell-01220006.MOV")!;
    expect(bad.timeStatus).toBe("SUSPECT");
    expect(rows.filter((r) => r.timeStatus === "OK")).toHaveLength(4);

    for (const r of rows) {
      expect(r.pcloudPath).toBe(`originals/${r.id.slice(0, 2)}/${r.id}${r.originalFilename.slice(r.originalFilename.lastIndexOf(".")).toLowerCase()}`);
      expect(await storage.exists(r.pcloudPath!)).toBe(true);
    }
    expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: res.batchId } })).status).toBe("REVIEW");
    expect(await prisma.job.count()).toBe(15); // thumbnail + proxy + overlay reading, 5 files
    expect(await prisma.event.count()).toBeGreaterThan(0);
    expect(await prisma.media.count({ where: { eventId: null } })).toBe(0);
  });

  it("re-importing the same files adds nothing", async () => {
    await doImport();
    const again = await doImport();
    expect(again.imported).toEqual([]);
    expect(again.duplicates).toHaveLength(5);
    expect(await prisma.media.count()).toBe(5);
    const stored = await readdir(join(root, "originals"), { recursive: true });
    expect(stored.filter((f) => /\.(mov|mp4)$/.test(f))).toHaveLength(5);
  });

  it("a failing file does not sink the batch", async () => {
    const res = await importFiles(
      { prisma, storage },
      { deploymentId: ids.deploymentId, uploadedById: ids.userId, paths: [...paths.slice(0, 2), join(samples, "missing.mov")] },
    );
    expect(res.imported).toHaveLength(2);
    expect(res.failed).toHaveLength(1);
  });

  it("apply then revert a correction; raw time never changes and storage is untouched", async () => {
    await doImport();
    const bad = await prisma.media.findFirstOrThrow({ where: { originalFilename: "bushnell-01220006.MOV" } });
    const keyBefore = bad.pcloudPath;
    const rawBefore = bad.cameraTimeRaw.toISOString();

    const r = await applyCorrection(prisma, {
      deploymentId: ids.deploymentId,
      userId: ids.userId,
      input: { method: "ANCHOR", anchorId: bad.id, trueWall: new Date("2026-07-15T08:00:00Z") },
    });
    expect(r.affected).toBe(1);
    expect(r.offsetSec).toBe(anchorOffsetSec(bad.cameraTimeRaw, new Date("2026-07-15T08:00:00Z")));

    const fixed = await prisma.media.findUniqueOrThrow({ where: { id: bad.id } });
    expect(fixed.timeStatus).toBe("CORRECTED");
    expect(fixed.takenAt.toISOString()).toBe("2026-07-15T00:00:00.000Z");
    expect(fixed.cameraTimeRaw.toISOString()).toBe(rawBefore);
    expect(fixed.pcloudPath).toBe(keyBefore);
    expect(await prisma.media.count({ where: { timeStatus: "SUSPECT" } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "time_correction.apply" } })).toBe(1);

    await revertCorrection(prisma, { correctionId: r.correctionId, userId: ids.userId });
    const back = await prisma.media.findUniqueOrThrow({ where: { id: bad.id } });
    expect(back.timeStatus).toBe("SUSPECT");
    expect(back.appliedOffsetSec).toBe(0);
    expect(back.cameraTimeRaw.toISOString()).toBe(rawBefore);
  });
});
