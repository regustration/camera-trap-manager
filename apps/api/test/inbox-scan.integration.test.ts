import { LocalInbox, scanInbox } from "@ctm/services";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connect, makeWorld, truncateAll } from "./helpers.ts";

const { prisma, up } = await connect();

describe.skipIf(!up)("inbox scanner", () => {
  let dir: string;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  const MTIME = new Date("2026-07-09T09:48:55Z");
  const T0 = new Date("2026-11-29T10:00:00Z");
  const at = (sec: number) => new Date(T0.getTime() + sec * 1000);
  const scan = (now: Date) => scanInbox({ prisma, source: new LocalInbox(dir) }, { now, settleSec: 30 });

  async function drop(rel: string, content = "data", mtime = MTIME) {
    const p = join(dir, ...rel.split("/"));
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, content);
    await utimes(p, mtime, mtime);
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "ctm-scan-"));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    w = await makeWorld(prisma);
  });

  it("turns new files into one PENDING_ASSIGN batch per project + folder", async () => {
    await drop("Project A/SD1/DCIM/100/a.mp4");
    await drop("Project A/SD1/b.mp4");
    await drop("Project A/SD2/c.mp4");
    await drop("Project A/loose.jpg");
    const r = await scan(T0);
    expect(r).toMatchObject({ seen: 4, added: 4, skipped: false });

    const batches = await prisma.importBatch.findMany({ orderBy: { inboxFolder: "asc" }, include: { inboxFiles: true } });
    expect(batches.map((b) => [b.inboxFolder, b.fileCount, b.status, b.projectId, b.source])).toEqual([
      ["SD1", 2, "PENDING_ASSIGN", w.projectA.id, "LOCAL_INBOX"],
      ["SD2", 1, "PENDING_ASSIGN", w.projectA.id, "LOCAL_INBOX"],
      [null, 1, "PENDING_ASSIGN", w.projectA.id, "LOCAL_INBOX"],
    ]);
    expect(batches.every((b) => b.uploadedById === null && b.deploymentId === null)).toBe(true);
    const f = batches[0]!.inboxFiles.find((x) => x.relPath.endsWith("a.mp4"))!;
    expect(f).toMatchObject({ state: "SEEN", source: "LOCAL", sizeBytes: 4n });
    expect(f.mtime.getTime()).toBe(MTIME.getTime()); // the file's own clock, not the scan time
  });

  it("does not duplicate rows on repeated scans, and becomes READY only after the settle time", async () => {
    await drop("Project A/SD1/a.mp4");
    await scan(T0);
    expect((await scan(at(10))).added).toBe(0);
    expect(await prisma.inboxFile.count({ where: { state: "SEEN" } })).toBe(1);

    const r = await scan(at(30)); // exactly the settle time
    expect(r.becameReady).toBe(1);
    expect(await prisma.inboxFile.count({ where: { state: "READY" } })).toBe(1);
    expect(await prisma.inboxFile.count()).toBe(1);
    expect(await prisma.importBatch.count()).toBe(1);
  });

  it("keeps a growing file SEEN and restarts its settle clock", async () => {
    await drop("Project A/SD1/a.mp4", "12");
    await scan(T0);
    await drop("Project A/SD1/a.mp4", "123456");
    expect((await scan(at(25))).changed).toBe(1);
    // 25 s after the change is not enough, 30 s after the *first* sighting no longer counts
    expect((await scan(at(40))).becameReady).toBe(0);
    const row = await prisma.inboxFile.findFirstOrThrow();
    expect(row).toMatchObject({ state: "SEEN", sizeBytes: 6n });
    expect((await scan(at(55))).becameReady).toBe(1);
  });

  it("marks a file that vanished IGNORED and deletes an unassigned batch left empty", async () => {
    await drop("Project A/SD1/a.mp4");
    await drop("Project A/SD2/b.mp4");
    await scan(T0);
    await rm(join(dir, "Project A", "SD1"), { recursive: true });
    const r = await scan(at(5));
    expect(r).toMatchObject({ disappeared: 1, batchesDeleted: 1 });
    expect((await prisma.importBatch.findMany()).map((b) => b.inboxFolder)).toEqual(["SD2"]);
    expect(await prisma.inboxFile.count({ where: { state: "IGNORED" } })).toBe(0); // went with its batch (cascade)
  });

  it("files that arrive after assignment go into a new batch; the assigned batch is left alone", async () => {
    await drop("Project A/SD1/a.mp4");
    await scan(T0);
    const first = await prisma.importBatch.findFirstOrThrow();
    await prisma.importBatch.update({ where: { id: first.id }, data: { status: "ASSIGNED", deploymentId: w.depA.id } });

    await drop("Project A/SD1/late.mp4");
    await scan(at(60));
    const batches = await prisma.importBatch.findMany({ orderBy: { createdAt: "asc" } });
    expect(batches.map((b) => [b.status, b.fileCount])).toEqual([["ASSIGNED", 1], ["PENDING_ASSIGN", 1]]);
    expect((await prisma.inboxFile.findFirstOrThrow({ where: { relPath: { endsWith: "late.mp4" } } })).batchId).toBe(batches[1]!.id);
  });

  it("detects the same path and size again after a successful import (SD cards reuse names)", async () => {
    await drop("Project A/SD1/IMG_0001.mp4");
    await scan(T0);
    await prisma.inboxFile.updateMany({ data: { state: "IMPORTED" } });
    await rm(join(dir, "Project A", "SD1", "IMG_0001.mp4")); // the importer moved it away
    await scan(at(5));

    await drop("Project A/SD1/IMG_0001.mp4"); // next card, same name, same size
    const r = await scan(at(100));
    expect(r.added).toBe(1);
    expect(await prisma.inboxFile.count()).toBe(2);
    expect(await prisma.inboxFile.count({ where: { state: "SEEN" } })).toBe(1);
  });

  it("never touches a file the processor is working on, even if it is not in the folder any more", async () => {
    await drop("Project A/SD1/a.mp4");
    await scan(T0);
    await prisma.inboxFile.updateMany({ data: { state: "RUNNING" } });
    await rm(join(dir, "Project A", "SD1", "a.mp4")); // adopt moved it
    const r = await scan(at(60));
    expect(r.disappeared).toBe(0);
    expect((await prisma.inboxFile.findFirstOrThrow()).state).toBe("RUNNING");
    expect((await prisma.importBatch.findFirstOrThrow()).fileCount).toBe(1);
  });

  it("matches the project by name or id, and warns about folders it cannot place", async () => {
    await drop(`${w.projectA.id}/SD1/a.mp4`);
    await drop("Nonexistent/SD1/b.mp4");
    await drop("Project A/SD1/notes.txt");
    await drop("Project A/SD1/.hidden.mp4");
    await drop("Project A/SD1/c.mp4.part");
    await drop("root-file.mp4");
    await drop("_quarantine/duplicate/x/Project A/SD1/q.mp4"); // must be invisible
    const r = await scan(T0);
    expect(r.seen).toBe(1);
    expect(r.warnings.join("\n")).toContain("Nonexistent");
    expect(r.warnings.join("\n")).toContain("最上層有 1 個檔案");
    expect(r.warnings.join("\n")).not.toContain("q.mp4");
    expect(r.warnings.some((x) => x.includes("不支援的檔案類型"))).toBe(true);
    expect((await prisma.importBatch.findFirstOrThrow()).projectId).toBe(w.projectA.id);
    expect((await prisma.inboxScan.findUniqueOrThrow({ where: { source: "LOCAL" } })).warnings).toEqual(r.warnings);
  });

  it("refuses to place files of a name shared by two projects", async () => {
    await prisma.project.create({ data: { name: "Project A" } });
    await drop("Project A/SD1/a.mp4");
    const r = await scan(T0);
    expect(r.seen).toBe(0);
    expect(r.warnings.join("\n")).toContain("不只一個同名專案");
    expect(await prisma.importBatch.count()).toBe(0);
  });

  it("only one scanner runs at a time", async () => {
    await drop("Project A/SD1/a.mp4");
    const [a, b] = await Promise.all([scan(T0), scan(T0)]);
    // Whether the second one was skipped or simply ran afterwards, the file exists exactly once.
    expect(a.added + b.added).toBe(1);
    expect(await prisma.inboxFile.count()).toBe(1);
    expect(await prisma.importBatch.count()).toBe(1);
  });

  it("an unreadable inbox folder fails the scan instead of wiping the state", async () => {
    await drop("Project A/SD1/a.mp4");
    await scan(T0);
    const gone = new LocalInbox(join(dir, "not-here"));
    await expect(scanInbox({ prisma, source: gone }, { now: at(5), settleSec: 30 })).rejects.toThrow(/does not exist/);
    expect(await prisma.inboxFile.count({ where: { state: "SEEN" } })).toBe(1);
  });
});
