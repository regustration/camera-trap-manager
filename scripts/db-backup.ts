// Database backup, verification and restore. Node built-ins only (Node 24 runs .ts directly).
//
//   node scripts/db-backup.ts backup  [--dir <folder>] [--keep <n>]
//   node scripts/db-backup.ts verify  [<file>]            restore into a scratch database, compare row counts, drop it
//   node scripts/db-backup.ts restore <file> --into <db> [--replace]
//   node scripts/db-backup.ts list
//
// Only the database is backed up (tags, time corrections, deployments, users...). Videos are NOT: see docs/backup.md.
// pg_dump/pg_restore/psql run inside the compose `db` container, so the client version always matches the server.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
try {
  process.loadEnvFile(join(root, ".env"));
} catch {
  /* no .env: defaults below */
}

const dbUrl = new URL(process.env.DATABASE_URL ?? "postgresql://ctm:ctm@localhost:5432/ctm");
const DB_USER = decodeURIComponent(dbUrl.username);
const DB_NAME = dbUrl.pathname.slice(1);
const NAME_RE = /^ctm-\d{8}-\d{6}\.dump$/;

function parseArgs(argv: string[]) {
  const flags: Record<string, string | true> = {};
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) rest.push(a);
    else if (a === "--replace") flags.replace = true;
    else if (a === "--with-thumbnails") flags["with-thumbnails"] = true;
    else flags[a.slice(2)] = argv[++i] ?? "";
  }
  return { flags, rest };
}

/** Run a command in the db container. `input` is piped to stdin; `out` receives stdout when given. */
function inDb(args: string[], opts: { input?: NodeJS.ReadableStream; out?: NodeJS.WritableStream } = {}): Promise<string> {
  return new Promise((ok, fail) => {
    const p = spawn("docker", ["compose", "exec", "-T", "db", ...args], { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    if (opts.out) p.stdout.pipe(opts.out);
    else p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    if (opts.input) opts.input.pipe(p.stdin);
    else p.stdin.end();
    p.on("error", (e) => fail(new Error(`cannot run docker: ${e.message}`)));
    p.on("close", (code) => (code === 0 ? ok(stdout) : fail(new Error(`${args[0]} exited ${code}: ${stderr.trim()}`))));
  });
}
const psql = (db: string, sql: string) => inDb(["psql", "-U", DB_USER, "-d", db, "-At", "-v", "ON_ERROR_STOP=1", "-c", sql]).then((s) => s.trim());
const quoteIdent = (s: string) => `"${s.replaceAll('"', '""')}"`;

const stamp = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
const backupDir = (flags: Record<string, string | true>) => resolve(typeof flags.dir === "string" && flags.dir ? flags.dir : (process.env.BACKUP_DIR ?? join(root, "backups")));
const sizeOf = (f: string) => `${(statSync(f).size / 1024).toFixed(1)} KB`;

function sha256(file: string): Promise<string> {
  return new Promise((ok, fail) => {
    const h = createHash("sha256");
    createReadStream(file).on("data", (d) => h.update(d)).on("error", fail).on("end", () => ok(h.digest("hex")));
  });
}
const listBackups = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => NAME_RE.test(f)).sort() : []);

/** Row count of every table in the public schema, so a restore can be compared with its source. */
async function tableCounts(db: string): Promise<Map<string, number>> {
  const tables = (await psql(db, "select tablename from pg_tables where schemaname='public' order by 1")).split("\n").filter(Boolean);
  const out = new Map<string, number>();
  for (const t of tables) out.set(t, Number(await psql(db, `select count(*) from public.${quoteIdent(t)}`)));
  return out;
}

async function restoreInto(file: string, db: string, replace: boolean) {
  const exists = (await psql("postgres", `select 1 from pg_database where datname='${db.replaceAll("'", "''")}'`)) === "1";
  if (exists && !replace) throw new Error(`database "${db}" already exists; pass --replace to drop and recreate it`);
  if (exists) await psql("postgres", `drop database ${quoteIdent(db)} with (force)`);
  await psql("postgres", `create database ${quoteIdent(db)}`);
  // --no-owner/--no-acl: the dump restores under whoever runs it
  await inDb(["pg_restore", "-U", DB_USER, "-d", db, "--no-owner", "--no-acl", "--exit-on-error"], { input: createReadStream(file) });
}

async function backup(flags: Record<string, string | true>) {
  const dir = backupDir(flags);
  const keep = Number(flags.keep ?? process.env.BACKUP_KEEP ?? 14);
  if (!Number.isInteger(keep) || keep < 1) throw new Error("--keep must be a whole number >= 1");
  mkdirSync(dir, { recursive: true });
  const name = `ctm-${stamp()}.dump`;
  const final = join(dir, name);
  const tmp = `${final}.partial`;
  try {
    // custom format: compressed, and pg_restore can pick tables out of it
    // Thumbnails are rebuildable from the originals (`pnpm cli enqueue-missing`), so by default the table is dumped
    // without its rows: otherwise the backup grows by ~0.5 GB a year. --with-thumbnails keeps them.
    const skip = flags["with-thumbnails"] ? [] : ['--exclude-table-data=public."MediaThumbnail"'];
    await inDb(["pg_dump", "-U", DB_USER, "-d", DB_NAME, "-Fc", ...skip], { out: createWriteStream(tmp) });
    // a dump pg_restore cannot read is not a backup: check before it replaces anything
    await inDb(["pg_restore", "--list"], { input: createReadStream(tmp) });
    renameSync(tmp, final);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  writeFileSync(`${final}.sha256`, `${await sha256(final)}  ${name}\n`);
  console.log(`備份完成：${final}（${sizeOf(final)}）`);
  // retention: only files this script names are ever touched, and never the one just written
  const old = listBackups(dir).slice(0, -keep);
  for (const f of old) {
    rmSync(join(dir, f), { force: true });
    rmSync(join(dir, `${f}.sha256`), { force: true });
  }
  if (old.length) console.log(`已刪除 ${old.length} 份較舊的備份（保留最新 ${keep} 份）`);
}

async function verify(file: string | undefined, flags: Record<string, string | true>) {
  const dir = backupDir(flags);
  const name = file ? file : listBackups(dir).at(-1);
  if (!name) throw new Error(`找不到備份檔（${dir}）`);
  const path = existsSync(name) ? resolve(name) : join(dir, name);
  if (!existsSync(path)) throw new Error(`找不到備份檔：${path}`);
  const sum = `${path}.sha256`;
  if (existsSync(sum)) {
    const want = readFileSync(sum, "utf8").split(/\s+/)[0];
    if ((await sha256(path)) !== want) throw new Error("檔案內容與當初記錄的 sha256 不符：備份可能已損毀");
    console.log("sha256 相符");
  }
  const scratch = `ctm_verify_${Date.now()}`;
  try {
    await restoreInto(path, scratch, false);
    const [src, got] = [await tableCounts(DB_NAME), await tableCounts(scratch)];
    let drift = 0;
    for (const [t, n] of src) {
      const m = got.get(t);
      // the live DB may have moved on since the backup: report, but only a MISSING table is a failure
      if (m === undefined) throw new Error(`還原後缺少資料表 ${t}`);
      if (m !== n) drift++;
      console.log(`  ${t.padEnd(24)} 備份 ${String(m).padStart(6)}  現行 ${String(n).padStart(6)}${m === n ? "" : "  (不同)"}`);
    }
    console.log(drift ? `還原成功。${drift} 張表與現行資料庫筆數不同（備份之後有新增或刪除屬正常）。` : "還原成功，所有資料表筆數與現行資料庫一致。");
  } finally {
    await psql("postgres", `drop database if exists ${quoteIdent(scratch)} with (force)`).catch(() => {});
  }
}

const { flags, rest } = parseArgs(process.argv.slice(2));
const cmd = rest[0];
try {
  if (cmd === "backup") await backup(flags);
  else if (cmd === "verify") await verify(rest[1], flags);
  else if (cmd === "restore") {
    const file = rest[1];
    const into = typeof flags.into === "string" ? flags.into : "";
    if (!file || !into) throw new Error("用法：restore <備份檔> --into <資料庫名> [--replace]");
    if (into === DB_NAME && !flags.replace) throw new Error(`"${into}" 是現行資料庫；要覆蓋請明確加上 --replace`);
    await restoreInto(resolve(file), into, flags.replace === true);
    console.log(`已還原到資料庫 "${into}"。`);
  } else if (cmd === "list") {
    const dir = backupDir(flags);
    const files = listBackups(dir);
    console.log(files.length ? files.map((f) => `${f}  ${sizeOf(join(dir, f))}`).join("\n") : `（${dir} 沒有備份）`);
  } else {
    console.log("用法：node scripts/db-backup.ts <backup|verify|restore|list> …（說明見檔案開頭）");
    process.exitCode = cmd ? 1 : 0;
  }
} catch (e) {
  console.error(`失敗：${(e as Error).message}`);
  process.exitCode = 1;
}
