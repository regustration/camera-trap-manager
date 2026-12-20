// Builds the report viewer and copies it into the pCloud Public Folder (pCloud Drive: writing the files uploads them).
//
//   REPORT_PUBLIC_DIR  where the viewer goes, e.g. P:\Public Folder\report          (required)
//   REPORT_API_BASE    the public API the page reads from, e.g. https://reports.example.com   (required)
//   REPORT_VIEWER_URL  the page's public address, only used to print the link
//
// Only files whose content changed are written. The folder is public and can be listed by anyone with its link, so this
// writes nothing but the viewer's own files (index.html, viewer.js, viewer.css, config.json).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, "..");
const dest = process.env.REPORT_PUBLIC_DIR?.trim();
const api = process.env.REPORT_API_BASE?.trim().replace(/\/+$/, "");
if (!dest || !api) {
  console.error("Set REPORT_PUBLIC_DIR and REPORT_API_BASE (see the header of this file).");
  process.exit(2);
}
if (!/^https?:\/\//.test(api)) {
  console.error(`REPORT_API_BASE must start with http:// or https:// (got "${api}").`);
  process.exit(2);
}
if (process.env.REPORT_VIEWER_URL && /^https:/.test(process.env.REPORT_VIEWER_URL) && /^http:/.test(api) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(api)) {
  console.error("The page is on https, so REPORT_API_BASE cannot be a plain http address (browsers block it).");
  process.exit(2);
}

const build = spawnSync("pnpm", ["exec", "vite", "build"], { cwd: app, stdio: "inherit", shell: process.platform === "win32" });
if (build.status !== 0) process.exit(build.status ?? 1);

const dist = join(app, "dist");
await writeFile(join(dist, "config.json"), JSON.stringify({ apiBase: api }, null, 2) + "\n");
const FILES = ["index.html", "viewer.js", "viewer.css", "config.json"];
const hash = async (p) => createHash("sha256").update(await readFile(p)).digest("hex");

await mkdir(dest, { recursive: true });
const changed = [];
for (const f of FILES) {
  const from = join(dist, f);
  const to = join(dest, f);
  if (existsSync(to) && (await hash(from)) === (await hash(to))) continue;
  await copyFile(from, to);
  changed.push(f);
}
console.log(changed.length ? `Updated in ${dest}: ${changed.join(", ")}` : `Already up to date in ${dest}.`);
if (changed.length) console.log("pCloud needs about half a minute before the public address serves the new files.");
if (process.env.REPORT_VIEWER_URL) console.log(`Address: ${process.env.REPORT_VIEWER_URL}#<report token>`);
