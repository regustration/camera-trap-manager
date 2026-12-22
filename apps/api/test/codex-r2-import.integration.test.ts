// R1 (review 01 and 02): a card leaves the to-do list only when every picked file is accounted for, and a retry of the
// same card is a different act from the next card. Each case builds its own A01–A04 outing.
import { LocalStorage } from "@ctm/core";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const samples = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../tmp");
const FILE_A = join(samples, "bushnell-07090001.MOV");
const FILE_B = join(samples, "bushnell-07220012.MOV");
const { prisma, up } = await connect();
const run = up && existsSync(FILE_A) && existsSync(FILE_B);

describe.skipIf(!run)("card completeness and retry versus next card", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let cookie: Record<"admin" | "editor" | "viewer" | "outsider", string>;
  let ids: string[];
  let visits: Record<string, string>;
  const bytes: Record<string, Buffer> = {};
  const lm = { a: 1_700_000_000_000, b: 1_700_000_000_001 };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-card-"));
    bytes.a = await readFile(FILE_A);
    bytes.b = await readFile(FILE_B);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie: who }, ...(payload === undefined ? {} : { payload: payload as object }) });

  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(root, { recursive: true, force: true });
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    cookie = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
    const extra: string[] = [];
    for (const name of ["cam-a2", "cam-a3", "cam-a4"]) {
      const camera = await prisma.camera.create({ data: { projectId: w.projectA.id, name, brand: "BROWNING" } });
      extra.push((await prisma.deployment.create({ data: { projectId: w.projectA.id, cameraId: camera.id, timezone: "Asia/Taipei" } })).id);
    }
    ids = [w.depA.id, ...extra];
    await prisma.deployment.updateMany({ where: { id: { in: ids } }, data: { retrievalMonths: 2, nextRetrievalOn: new Date("2026-05-01T00:00:00Z") } });
    const trip = (await call(cookie.admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-05-10", deploymentIds: ids })).json() as {
      visits: { id: string; deploymentId: string }[];
    };
    visits = Object.fromEntries(trip.visits.map((v) => [v.deploymentId, v.id]));
    for (const [i, dep] of ids.entries()) {
      const result = i === 2 ? "NO_DATA" : i === 3 ? "NOT_REACHED" : "COLLECTED";
      await call(cookie.admin, "PUT", `/api/visits/${visits[dep]}`, { version: 0, actualOn: "2026-05-10", result, sdSwapped: true, batterySwapped: false, issues: [], scheduleAfter: "ACTIVE" });
    }
  });

  const recovery = async () =>
    (await call(cookie.viewer, "GET", `/api/projects/${w.projectA.id}/recovery`)).json() as {
      pending: { deploymentId: string; importState: string; importBatch: { id: string; missing: number; expected: number | null } | null }[];
      counts: Record<string, number>;
      imported: number;
    };
  const stateOf = async (dep: string) => (await recovery()).pending.find((p) => p.deploymentId === dep)?.importState ?? "imported";
  const start = (dep: string, body: object, who = cookie.admin) => call(who, "POST", `/api/deployments/${dep}/import-batches`, body);
  const send = (batchId: string, name: string, which: "a" | "b" | "text", who = cookie.admin) => {
    const body = which === "text" ? Buffer.from("not a video") : bytes[which]!;
    const stamp = which === "text" ? 1_700_000_000_009 : lm[which];
    return app.inject({
      method: "PUT",
      url: `/api/import-batches/${batchId}/files?name=${encodeURIComponent(name)}&size=${body.length}&lastModified=${stamp}`,
      headers: { cookie: who, "content-type": "application/octet-stream" },
      payload: body,
    });
  };
  const listed = (name: string, which: "a" | "b" | "text") => ({
    name,
    size: which === "text" ? 11 : bytes[which]!.length,
    lastModified: which === "text" ? 1_700_000_000_009 : lm[which],
  });
  const finish = (batchId: string) => call(cookie.admin, "POST", `/api/import-batches/${batchId}/finish`);

  it("an explicit retry with a different card must not mix it into the old batch", async () => {
    const d=ids[0]!, visitId=visits[d]!;
    const files=[listed("A.MOV","a"),listed("B.MOV","b")];
    const id=(await start(d,{visitId,files})).json().batchId;
    expect((await send(id,"A.MOV","a")).json().status).toBe("imported");
    expect((await finish(id)).json().missing).toBe(1);
    const retry=await start(d,{visitId,retryBatchId:id,files:[listed("OTHER.MOV","b")]});
    expect(retry.statusCode).toBe(409);
    expect((await start(d,{visitId,retryBatchId:id,files:[listed("B.MOV","b")]})).statusCode).toBe(200);
    expect((await send(id,"OTHER.MOV","b")).statusCode).toBe(409);
    expect((await finish(id)).json()).toMatchObject({expected:2,missing:1});
  });
  it("a retry must allow matching the replacement of a previously failed file",async()=>{
    const d=ids[0]!, visitId=visits[d]!;
    const files=[listed("A.MOV","a"),listed("B.MOV","text")];
    const id=(await start(d,{visitId,files})).json().batchId;
    expect((await send(id,"A.MOV","a")).json().status).toBe("imported");
    await send(id,"B.MOV","text");
    const before=(await finish(id)).json();
    expect(before.missing).toBe(1);
    const missing = (await call(cookie.admin,"GET",`/api/import-batches/${id}/missing-files`)).json();
    expect(missing).toHaveLength(1);
    expect((await start(d,{visitId,retryBatchId:id,files:[listed("B.MOV","b")]})).statusCode).toBe(409);
    expect((await start(d,{visitId,retryBatchId:id,files:[{...listed("B.MOV","b"), replacesItemId:missing[0].id}]})).statusCode).toBe(200);
    expect((await send(id,"B.MOV","b")).json().status).toBe("imported");
    const after=(await finish(id)).json();
    expect(after.expected).toBe(2);
    expect(after.missing).toBe(0);
  });
  it("an unlinked card retries its own manifest, without creating a second batch", async () => {
    const d = ids[0]!;
    const id = (await start(d, { files: [listed("A.MOV", "a"), listed("B.MOV", "b")] })).json().batchId;
    expect((await send(id, "A.MOV", "a")).json().status).toBe("imported");
    expect((await finish(id)).json().missing).toBe(1);
    expect((await start(d, { retryBatchId: id, files: [listed("B.MOV", "b")] })).json()).toMatchObject({ batchId: id, resumed: true });
    expect((await send(id, "B.MOV", "b")).json().status).toBe("imported");
    expect((await finish(id)).json()).toMatchObject({ expected: 2, missing: 0 });
    expect(await prisma.importBatch.count()).toBe(1);
  });
});
