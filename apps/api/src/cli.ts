// Dev CLI (no auth yet):
//   pnpm --filter @ctm/api cli seed-dev                 create demo user/project/camera/deployment, print ids
//   pnpm --filter @ctm/api cli import <dir> <deploymentId> <userId>
//   pnpm --filter @ctm/api cli list <deploymentId>
//   pnpm --filter @ctm/api cli import-taxa [--fetch]   species reference list (TaiCOL + GBIF key)
//   pnpm --filter @ctm/api cli reread-overlay-names     redo camera names that were read as the maker's logo
//   pnpm --filter @ctm/api cli inbox scan | status      inbox folder (INBOX_DIR): scan once / show batches and files
import { CATALOG_GROUPS, LocalStorage, toCsv } from "@ctm/core";
import { createPrisma } from "@ctm/db";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { hashPassword, validatePassword } from "./auth/password.ts";
import { LocalInbox, importFiles, inboxConfig, pendingProxies, putReport, r2FromEnv, reportStoreFromEnv, scanInbox, syncProxies } from "@ctm/services";
import { type TaxaSnapshot, collectTaxa, importSnapshot } from "./services/taxa-import.ts";
import { logTaxaImport } from "./services/taxa-update.ts";
import { enqueueMissingDerived, jobSummary, migrateThumbnailsToDb, requeueFailed } from "./services/jobs.ts";
import { recomputeDeploymentTimes, rereadOverlayNames } from "@ctm/services";
import { backupKeyVideos } from "./services/video-backup.ts";

const [cmd, ...args] = process.argv.slice(2);
const prisma = createPrisma();
const storage = new LocalStorage(process.env.STORAGE_DIR ?? resolve(process.cwd(), "../../.storage"));

/** Password from CTM_PASSWORD (scripts) or a hidden terminal prompt. Never echoed, never logged. */
async function readPassword(): Promise<string> {
  const fromEnv = process.env.CTM_PASSWORD;
  const pw =
    fromEnv ??
    (await new Promise<string>((done) => {
      const prompt = "Password (hidden): ";
      const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
      (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s) => {
        if (s.includes(prompt)) process.stdout.write(s);
      };
      rl.question(prompt, (a) => {
        rl.close();
        process.stdout.write("\n");
        done(a);
      });
    }));
  const weak = validatePassword(pw);
  if (weak) throw new Error(weak);
  return pw;
}

async function createUser(email: string, name?: string) {
  const addr = email.trim().toLowerCase();
  if (await prisma.user.findUnique({ where: { email: addr } })) throw new Error(`User exists: ${addr} (use set-password)`);
  // The very first account is the system administrator; otherwise nobody could manage accounts in the web UI.
  const first = (await prisma.user.count({ where: { isSuperuser: true } })) === 0;
  const user = await prisma.user.create({
    data: { email: addr, name: name ?? null, passwordHash: await hashPassword(await readPassword()), isSuperuser: first },
  });
  console.log(`created ${user.email}${first ? " (system administrator: no one else had that role yet)" : ""}`);
}

async function setSuperuser(email: string, on: boolean) {
  const addr = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: addr } });
  if (!user) throw new Error(`No such user: ${addr}`);
  await prisma.user.update({ where: { id: user.id }, data: { isSuperuser: on } });
  console.log(`${addr} is ${on ? "now" : "no longer"} a system administrator`);
}

async function setPassword(email: string) {
  const addr = email.trim().toLowerCase();
  const user = await prisma.user.findUniqueOrThrow({ where: { email: addr } });
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(await readPassword()) } });
  await prisma.session.deleteMany({ where: { userId: user.id } }); // force re-login everywhere
  console.log(`password updated for ${addr}; existing sessions revoked`);
}

async function addMember(projectId: string, email: string, role: string) {
  if (!["VIEWER", "EDITOR", "ADMIN"].includes(role)) throw new Error("role must be VIEWER | EDITOR | ADMIN");
  const user = await prisma.user.findUniqueOrThrow({ where: { email: email.trim().toLowerCase() } });
  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId, userId: user.id } },
    update: { role: role as "VIEWER" | "EDITOR" | "ADMIN" },
    create: { projectId, userId: user.id, role: role as "VIEWER" | "EDITOR" | "ADMIN" },
  });
  console.log(`${user.email} is now ${role} of ${projectId}`);
}

async function seedDev() {
  // No usable password on purpose: run `pnpm cli set-password dev@example.com` to choose one.
  const user = await prisma.user.upsert({
    where: { email: "dev@example.com" },
    update: {},
    create: { email: "dev@example.com", name: "Dev", passwordHash: "!", isSuperuser: true },
  });
  const project =
    (await prisma.project.findFirst({ where: { name: "Dev Project" } })) ??
    (await prisma.project.create({ data: { name: "Dev Project" } }));
  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: project.id, userId: user.id } },
    update: {},
    create: { projectId: project.id, userId: user.id, role: "ADMIN" },
  });
  const camera =
    (await prisma.camera.findFirst({ where: { projectId: project.id, name: "dev-cam" } })) ??
    (await prisma.camera.create({ data: { projectId: project.id, name: "dev-cam", brand: "BUSHNELL" } }));
  const deployment =
    (await prisma.deployment.findFirst({ where: { cameraId: camera.id } })) ??
    (await prisma.deployment.create({
      data: {
        projectId: project.id,
        cameraId: camera.id,
        timezone: "Asia/Taipei",
        deploymentStart: new Date("2026-07-01T00:00:00Z"),
        deploymentEnd: new Date("2026-10-01T00:00:00Z"),
      },
    }));
  console.log(JSON.stringify({ userId: user.id, projectId: project.id, deploymentId: deployment.id }, null, 2));
}

async function importDir(dir: string, deploymentId: string, userId: string) {
  const names = (await readdir(dir)).filter((n) => /\.(mp4|mov|avi|jpe?g)$/i.test(n)).sort();
  const res = await importFiles(
    { prisma, storage },
    { deploymentId, uploadedById: userId, paths: names.map((n) => join(dir, n)) },
  );
  console.log(JSON.stringify(res, null, 2));
}

async function inboxCommand(sub: string | undefined) {
  const cfg = inboxConfig();
  if (!cfg) throw new Error("INBOX_DIR is not set (the inbox is off). Put INBOX_DIR=<folder> in .env.");
  if (sub === "scan") {
    const r = await scanInbox({ prisma, source: new LocalInbox(cfg.dir) }, { settleSec: cfg.settleSec });
    console.log(r.skipped ? "another scanner is running; skipped" : JSON.stringify({ ...r, warnings: undefined }));
    for (const w of r.warnings) console.log("warning: " + w);
    return;
  }
  if (sub !== "status") throw new Error("Usage: inbox scan | inbox status");

  const scan = await prisma.inboxScan.findUnique({ where: { source: "LOCAL" } });
  console.log(`inbox: ${cfg.dir}`);
  console.log(scan ? `last scan: ${scan.scannedAt.toISOString()} (${scan.durationMs} ms, ${scan.fileCount} files)` : "last scan: never (is the worker running? or run: inbox scan)");
  for (const w of (scan?.warnings as string[] | undefined) ?? []) console.log("warning: " + w);

  const batches = await prisma.importBatch.findMany({
    where: { source: "LOCAL_INBOX", status: { in: ["PENDING_ASSIGN", "ASSIGNED", "PROCESSING"] } },
    orderBy: { createdAt: "asc" },
    include: { project: { select: { name: true } }, inboxFiles: { select: { state: true } } },
  });
  console.table(
    batches.map((b) => {
      const by = (st: string) => b.inboxFiles.filter((f) => f.state === st).length;
      return { project: b.project?.name, folder: b.inboxFolder ?? "(loose files)", status: b.status, files: b.fileCount, SEEN: by("SEEN"), READY: by("READY"), RUNNING: by("RUNNING"), DONE: by("IMPORTED"), DUP: by("DUPLICATE"), FAILED: by("FAILED") };
    }),
  );
  // Copying that never finishes (size keeps changing) is left to a person: list anything stuck for over an hour.
  const stuck = await prisma.inboxFile.findMany({ where: { source: "LOCAL", state: "SEEN", lastChangedAt: { lt: new Date(Date.now() - 3600_000) } }, select: { relPath: true, lastChangedAt: true } });
  for (const f of stuck) console.log(`stuck since ${f.lastChangedAt.toISOString()}: ${f.relPath}`);
  const failed = await prisma.inboxFile.findMany({ where: { source: "LOCAL", state: "FAILED" }, orderBy: { lastChangedAt: "desc" }, take: 20, select: { relPath: true, error: true } });
  for (const f of failed) console.log(`failed: ${f.relPath}: ${f.error}`);
}

async function list(deploymentId: string) {
  const rows = await prisma.media.findMany({
    where: { deploymentId },
    orderBy: { takenAt: "asc" },
    select: { originalFilename: true, takenAt: true, cameraTimeRaw: true, timeStatus: true, timeNote: true },
  });
  console.table(
    rows.map((r) => ({
      file: r.originalFilename,
      raw: r.cameraTimeRaw.toISOString().slice(0, 19),
      takenAtUtc: r.takenAt.toISOString().slice(0, 19),
      status: r.timeStatus,
      note: r.timeNote ?? "",
    })),
  );
}

try {
  if (cmd === "seed-dev") await seedDev();
  else if (cmd === "import" && args[0] && args[1] && args[2]) await importDir(resolve(args[0]), args[1], args[2]);
  else if (cmd === "list" && args[0]) await list(args[0]);
  else if (cmd === "inbox") await inboxCommand(args[0]);
  else if (cmd === "create-user" && args[0]) await createUser(args[0], args[1]);
  else if (cmd === "set-password" && args[0]) await setPassword(args[0]);
  else if (cmd === "make-superuser" && args[0]) await setSuperuser(args[0], true);
  else if (cmd === "remove-superuser" && args[0]) await setSuperuser(args[0], false);
  else if (cmd === "add-member" && args[0] && args[1] && args[2]) await addMember(args[0], args[1], args[2]);
  else if (cmd === "jobs") {
    const s = await jobSummary(prisma);
    console.table(s.counts);
    if (s.failed.length) console.table(s.failed);
  } else if (cmd === "enqueue-missing") {
    console.log(`queued ${await enqueueMissingDerived(prisma, args[0])} job(s)`); // optional <deploymentId>
  } else if (cmd === "migrate-thumbnails") {
    // One-off: thumbnails written before they moved into the database (thumbs/xx/<id>.jpg) -> MediaThumbnail
    const r = await migrateThumbnailsToDb(prisma, storage);
    console.log(`moved ${r.moved} thumbnail(s) into the database; sizes filled in for ${r.sized}; ${r.missing} media have none in storage (run enqueue-missing for those)`);
  } else if (cmd === "upload-proxies") {
    // Send browser versions to R2 now (the worker also does this by itself): upload-proxies [--dry-run]
    if (args.includes("--dry-run")) {
      const r = await prisma.media.aggregate({ where: pendingProxies, _count: true, _sum: { proxySizeBytes: true } });
      console.log(`${r._count} browser version(s) not in R2 yet, ${(Number(r._sum.proxySizeBytes ?? 0) / 1024 / 1024).toFixed(1)} MB (--dry-run: nothing sent)`);
    } else {
      const store = r2FromEnv("WRITE");
      if (!store) throw new Error("R2 is not set up: put R2_ACCOUNT_ID, R2_BUCKET, R2_WRITE_ACCESS_KEY_ID and R2_WRITE_SECRET_ACCESS_KEY in .env");
      const r = await syncProxies({ prisma, storage, store });
      console.log(`uploaded ${r.uploaded}, failed ${r.failed.length}`);
      for (const f of r.failed) console.log(`failed: ${f.mediaId}: ${f.error}`);
      if (r.failed.length) process.exitCode = 1;
    }
  } else if (cmd === "upload-reports") {
    // Send every published report to R2 (those published before R2 was set up, or to repair the copy).
    const store = reportStoreFromEnv();
    if (!store) throw new Error("R2 is not set up for reports: put R2_ACCOUNT_ID and R2_REPORTS_* in .env");
    const reports = await prisma.report.findMany({ where: { publicToken: { not: null } } });
    for (const r of reports) {
      await putReport({ prisma, store }, { token: r.publicToken!, payload: r.publicPayload, mediaIds: r.publicMediaIds });
      await prisma.report.update({ where: { id: r.id }, data: { publicRemoteAt: new Date() } });
      console.log(`uploaded: ${r.title}`);
    }
    console.log(`${reports.length} published report(s) in R2`);
  } else if (cmd === "requeue-failed") {
    console.log(`requeued ${await requeueFailed(prisma)} failed job(s)`);
  } else if (cmd === "backup-videos") {
    // Copy the originals of flagged ("key video") events to a second folder: backup-videos [<dir>] [--dry-run]
    const dry = args.includes("--dry-run");
    const dir = args.find((a) => !a.startsWith("--")) ?? process.env.VIDEO_BACKUP_DIR;
    if (!dir) throw new Error("請指定備份資料夾：backup-videos <資料夾> [--dry-run]（或設定 VIDEO_BACKUP_DIR）");
    const r = await backupKeyVideos(prisma, storage, resolve(dir), { dryRun: dry });
    const mb = (r.bytes / 1024 / 1024).toFixed(1);
    console.log(dry ? `待備份 ${r.copied} 個檔案（${mb} MB），不會複製任何東西（--dry-run）` : `已複製 ${r.copied} 個檔案（${mb} MB）；先前已在備份資料夾 ${r.alreadyThere} 個`);
    if (r.missing.length) console.log(`找不到原始檔（無法備份）：${r.missing.join(", ")}`);
    for (const f of r.failed) console.log(`失敗：${f.filename}：${f.reason}`);
    if (r.failed.length || r.missing.length) process.exitCode = 1;
  } else if (cmd === "import-taxa") {
    // Species reference list: import-taxa [--fetch] [--groups Mammalia,Aves,Reptilia,Amphibia] [--file <snapshot.json>]
    //   default: load the snapshot kept in data/taxa (no network). --fetch asks TaiCOL and GBIF again and rewrites it.
    const flag = (name: string) => args[args.indexOf(name) + 1];
    const file = resolve(args.includes("--file") ? flag("--file")! : join(import.meta.dirname, "../../../data/taxa/taicol-vertebrates.json"));
    let snap: TaxaSnapshot;
    if (args.includes("--fetch")) {
      const groups = (args.includes("--groups") ? flag("--groups")! : CATALOG_GROUPS.join(",")).split(",");
      snap = await collectTaxa(groups, { log: (s) => console.log(s) });
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(snap), "utf8");
      console.log(`snapshot saved: ${file}`);
    } else {
      snap = JSON.parse(await readFile(file, "utf8")) as TaxaSnapshot;
    }
    const dry = args.includes("--dry-run");
    const r = await importSnapshot(prisma, snap, `TaiCOL ${snap.fetchedAt.slice(0, 10)}`, { dryRun: dry });
    if (dry) console.log("--dry-run: nothing was written to the database");
    else await logTaxaImport(prisma, null, "cli", `TaiCOL ${snap.fetchedAt.slice(0, 10)}`, r);
    if (r.gbifFailed) console.log(`GBIF did not answer for ${r.gbifFailed} entries: their earlier key is kept`);
    console.log(`${r.total} taxa: ${r.created} new, ${r.updated} updated, ${r.removed} removed (no longer listed), ${r.keptInUse} no longer listed but kept (a project uses them)`);
    console.log(`GBIF key: ${r.byOutcome.EXACT} exact, ${r.byOutcome.SYNONYM} via accepted name, ${r.byOutcome.REVIEW} to review, ${r.byOutcome.NONE} none`);
    const reviewFile = join(dirname(file), "review.csv");
    await writeFile(reviewFile, toCsv(["taicolId", "scientificName", "commonNameZh", "rank", "outcome", "gbifRank", "gbifMatchType"], r.review), "utf8");
    console.log(`no GBIF key for ${r.review.length} (listed in ${reviewFile})`);
    // Level / IUCN / name changes, to check against the official notice before (or after) the import.
    const changesFile = join(dirname(file), `changes-${snap.fetchedAt.slice(0, 10)}.csv`);
    await writeFile(changesFile, toCsv(["kind", "taicolId", "scientificName", "commonNameZh", "from", "to", "projectsUsing"], r.changes), "utf8");
    const count = (k: string) => r.changes.filter((c) => c.kind === k).length;
    console.log(`changes: ${count("LEVEL_CHANGED")} level, ${count("IUCN_CHANGED")} IUCN, ${count("NAME_CHANGED")} name, ${count("NEW_PROTECTED")} new protected, ${count("REMOVED")} removed, ${count("KEPT_IN_USE")} kept in use (listed in ${changesFile})`);
    for (const c of r.changes.filter((c) => c.kind === "LEVEL_CHANGED" || c.kind === "NEW_PROTECTED")) {
      console.log(`  ${c.commonNameZh ?? c.scientificName}: ${c.from ?? "-"} -> ${c.to ?? "-"}${c.projectsUsing ? `  (used by ${c.projectsUsing} project species)` : ""}`);
    }
  } else if (cmd === "reread-overlay-names") {
    console.log(`reread the camera name on ${await rereadOverlayNames(prisma)} files`);
  } else if (cmd === "recompute" && args[0]) {
    // Re-derive takenAt/status/events from raw times + corrections (e.g. after the rules changed).
    console.log(`recomputed ${await recomputeDeploymentTimes(prisma, args[0])} media`);
  } else {
    console.error(
      "Usage: seed-dev | create-user <email> [name] | set-password <email> | add-member <projectId> <email> <role>\n" +
        "       import <dir> <deploymentId> <userId> | list <deploymentId> | recompute <deploymentId>\n" +
        "       inbox scan | inbox status | reread-overlay-names\n" +
        "       jobs | enqueue-missing [deploymentId] | upload-proxies [--dry-run] | upload-reports | migrate-thumbnails | requeue-failed | backup-videos [dir] [--dry-run]\n" +
        "       import-taxa [--fetch] [--dry-run] [--groups Mammalia,Aves,Reptilia,Amphibia] [--file <snapshot.json>]",
    );
    process.exitCode = 2;
  }
} finally {
  await prisma.$disconnect();
}
