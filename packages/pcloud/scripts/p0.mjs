// P0: verify the pCloud features the app depends on, using a real sample video.
//   pnpm p0:pcloud auth   -> OAuth2 login, saves token to packages/pcloud/.pcloud-token.json
//   pnpm p0:pcloud auth-password -> no OAuth app: log in with email+password, saves an `auth` token
//   pnpm p0:pcloud run    -> upload / checksum / Range stream / thumb / move / diff / upload link
//   pnpm p0:pcloud clean  -> delete the /<root>/_p0 test folder
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { PCloud, exchangeCode, passwordLogin } from "../src/client.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const tokenFile = resolve(here, "../.pcloud-token.json");
const deviceFile = resolve(here, "../.pcloud-device.json");
const host = process.env.PCLOUD_API_HOST ?? "api.pcloud.com";
const root = process.env.PCLOUD_ROOT_FOLDER ?? "/CameraApp";
const redirect = "http://localhost:8765/callback";
const defaultSample = resolve(here, "../../../../tmp/bushnell-07090001.MOV");

const cmd = process.argv[2] ?? "run";

async function auth() {
  const { PCLOUD_CLIENT_ID: clientId, PCLOUD_CLIENT_SECRET: clientSecret } = process.env;
  if (!clientId || !clientSecret) throw new Error("Set PCLOUD_CLIENT_ID / PCLOUD_CLIENT_SECRET in .env");

  const authUrl =
    `https://my.pcloud.com/oauth2/authorize?client_id=${clientId}` +
    `&response_type=code&redirect_uri=${encodeURIComponent(redirect)}`;
  console.log("Open this URL in your browser and approve access:\n\n" + authUrl + "\n");

  const code = await new Promise((resolveCode, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, "http://localhost:8765");
      if (u.pathname !== "/callback") return res.writeHead(404).end();
      res.end("pCloud authorization received. You can close this tab.");
      server.close();
      const c = u.searchParams.get("code");
      c ? resolveCode(c) : reject(new Error("No code in callback"));
    });
    server.listen(8765);
  });

  const t = await exchangeCode({ clientId, clientSecret, code, host });
  await writeFile(tokenFile, JSON.stringify({ access_token: t.access_token, uid: t.uid, host }, null, 2));
  console.log(`Token saved to ${tokenFile} (uid ${t.uid}). Keep it private.`);
}

// Ask on the terminal; `hidden` suppresses echo so the password never appears on screen.
function ask(question, hidden = false) {
  return new Promise((resolveAnswer) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => {
        if (s.includes(question)) process.stdout.write(s);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolveAnswer(answer);
    });
  });
}

// A random id for this machine, created once and kept (pCloud's /login requires a `deviceid`).
async function deviceId() {
  const saved = JSON.parse(await readFile(deviceFile, "utf8").catch(() => "{}"));
  if (saved.deviceid) return saved.deviceid;
  const id = randomUUID();
  await writeFile(deviceFile, JSON.stringify({ deviceid: id }, null, 2));
  return id;
}

// Fallback for when docs.pcloud.com "My Apps" is unavailable: no OAuth app needed.
async function authPassword() {
  const username = process.env.PCLOUD_USERNAME || (await ask("pCloud email: "));
  const password = await ask("pCloud password (hidden): ", true);
  // PCLOUD_LOGIN_METHOD=userinfo forces the old behaviour (/userinfo for every call); default: /login, then /userinfo with the code.
  const method = process.env.PCLOUD_LOGIN_METHOD || undefined;
  const deviceid = await deviceId();
  const os = process.env.PCLOUD_OS || "4"; // undocumented; 4 is what a third-party client sends. Override with PCLOUD_OS.
  let r;
  try {
    r = await passwordLogin({ username, password, host, method, deviceid, os });
  } catch (e) {
    // 1022 "Please provide 'code'" (seen with /userinfo) and 2297 "Two factor authentication required" (seen with /login)
    if (e.result !== 1022 && e.result !== 2297) {
      if (!method) console.error("If pCloud rejects /login itself, retry with PCLOUD_LOGIN_METHOD=userinfo.");
      throw e;
    }
    console.log(`pCloud asks for a verification code (${e.result}). Verification type reported by pCloud: ${e.tfatype ?? "(none)"} (a third-party client labels 1 = SMS, 2 = authenticator app; not official).`);
    console.log(`Fields in pCloud's answer (names only): ${e.fields ?? "(unknown)"}.`);
    console.log("A code should arrive by SMS or as a notification on a device that is already logged in.");
    console.log("If nothing arrives within a minute, press Ctrl+C: do not spend a recovery code on a guess.");
    const code = (await ask("Two-factor code: ")).trim();
    // An empty code is silently left out of the request by passwordLogin, which would just reproduce 1022.
    if (!code) throw new Error("No code was entered (empty input). Run the command again and type the code before pressing Enter.");
    console.log(`Sending the login again with a code of ${code.length} characters.`);
    r = await passwordLogin({ username, password, code, host, method, deviceid, os });
  }
  const region = r.locationid === 1 ? "US" : r.locationid === 2 ? "EU" : `unknown(${r.locationid})`;
  await writeFile(
    tokenFile,
    JSON.stringify({ auth: r.auth, uid: r.userid, host, tokenParam: "auth" }, null, 2),
  );
  console.log(`Logged in as uid ${r.userid}, region ${region}. Token saved to ${tokenFile}. Password was not stored.`);
  if (r.locationid === 2) console.log("Account is EU: set PCLOUD_API_HOST=eapi.pcloud.com and run auth-password again.");
}

async function client() {
  const saved = JSON.parse(await readFile(tokenFile, "utf8").catch(() => "{}"));
  const token = process.env.PCLOUD_ACCESS_TOKEN || saved.access_token || saved.auth;
  if (!token) throw new Error("No token. Run `pnpm p0:pcloud auth` (or `auth-password`) first.");
  const tokenParam = process.env.PCLOUD_ACCESS_TOKEN || saved.access_token ? "access_token" : "auth";
  return new PCloud({ host: saved.host ?? host, token, tokenParam });
}

const results = [];
async function step(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}${detail ? "  -> " + detail : ""}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}  -> ${e.message}`);
  }
}

async function sha256(path) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest("hex");
}

async function run() {
  const sample = process.argv[3] ? resolve(process.argv[3]) : defaultSample;
  const pc = await client();
  const ctx = {};

  await step("userinfo (region / quota)", async () => {
    const u = await pc.userinfo();
    ctx.uid = u.userid;
    const usedGB = (u.usedquota / 1e9).toFixed(1);
    const totalGB = (u.quota / 1e9).toFixed(0);
    return `locationid=${u.locationid} (1=US,2=EU) used ${usedGB}/${totalGB} GB, premium=${u.premium}`;
  });

  await step("create folders inbox/originals/thumbs", async () => {
    ctx.inbox = (await pc.ensureFolder(`${root}/inbox`)).folderid;
    ctx.test = (await pc.ensureFolder(`${root}/_p0`)).folderid;
    ctx.originalsBucket = (await pc.ensureFolder(`${root}/originals/${"00"}`)).folderid;
    await pc.ensureFolder(`${root}/thumbs`);
    return `inbox folderid=${ctx.inbox}`;
  });

  await step("upload sample video (streamed)", async () => {
    const t0 = Date.now();
    const meta = await pc.upload(sample, ctx.test, basename(sample));
    ctx.fileId = meta.fileid;
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    return `fileid=${meta.fileid} ${(meta.size / 1e6).toFixed(1)} MB in ${sec}s`;
  });

  await step("checksum matches local sha256", async () => {
    const r = await pc.checksum(ctx.fileId);
    const local = await sha256(sample);
    if (!r.sha256) throw new Error(`no sha256 in response (keys: ${Object.keys(r).join(",")})`);
    if (r.sha256 !== local) throw new Error(`mismatch remote=${r.sha256} local=${local}`);
    return "sha256 equal";
  });

  await step("getfilelink + HTTP Range (seekable streaming)", async () => {
    const { url } = await pc.fileLink(ctx.fileId);
    const res = await fetch(url, { headers: { Range: "bytes=1000-1999" } });
    const len = (await res.arrayBuffer()).byteLength;
    if (res.status !== 206 || len !== 1000) throw new Error(`status=${res.status} bytes=${len}`);
    return `206 ${res.headers.get("content-range")}, content-type=${res.headers.get("content-type")}`;
  });

  await step("getthumblink for video", async () => {
    const url = await pc.thumbLink(ctx.fileId, "640x360");
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const file = resolve(here, "../.p0-thumb.jpg");
    await writeFile(file, buf);
    return `${buf.length} bytes, saved ${file} (open it to confirm it is a real frame)`;
  });

  await step("move to originals/00/<uuid>.mov (rename, no re-upload)", async () => {
    const id = randomUUID();
    const to = `${root}/originals/00/${id}.mov`;
    const r = await pc.moveFile(ctx.fileId, to);
    if (String(r.metadata.fileid) !== String(ctx.fileId)) throw new Error("fileid changed after move");
    ctx.movedId = ctx.fileId;
    return `fileid unchanged -> ${to}`;
  });

  await step("diff (change feed for inbox detection)", async () => {
    const first = await pc.diff(0, 1);
    return `diffid=${first.diffid} (store it, poll with diff(diffid))`;
  });

  await step("createuploadlink on inbox (no-account uploads)", async () => {
    const r = await pc.createUploadLink(ctx.inbox, "p0 test");
    ctx.linkId = r.uploadlinkid;
    return `uploadlinkid=${r.uploadlinkid} link=${r.link}`;
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed.`);
  console.log("Test file left at originals/00/. Run `clean` to remove _p0 and the test video.");
  if (failed.length) process.exitCode = 1;
}

async function clean() {
  const pc = await client();
  const listing = await pc.listFolder(`${root}/originals/00`);
  for (const f of listing.metadata.contents ?? []) {
    if (!f.isfolder && f.name.endsWith(".mov")) await pc.deleteFile(f.fileid);
  }
  const test = await pc.ensureFolder(`${root}/_p0`);
  await pc.deleteFolderRecursive(test.folderid);
  console.log("Cleaned test folder and test videos under originals/00.");
}

const commands = { auth, "auth-password": authPassword, run, clean };
if (!commands[cmd]) {
  console.error(`Unknown command "${cmd}". Use: auth | auth-password | run | clean`);
  process.exit(2);
}
await commands[cmd]();
