// Browser versions in R2: the upload pass and the redirect. No network: the store is a fake.
// Needs Postgres + ctm_test.
import { LocalStorage, proxyKey } from "@ctm/core";
import { syncProxies } from "@ctm/services";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("browser versions in R2", () => {
  let root: string;
  let storage: LocalStorage;
  let world: Awaited<ReturnType<typeof makeWorld>>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-r2-api-"));
    storage = new LocalStorage(root);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    world = await makeWorld(prisma);
  });

  async function video(n: number) {
    const id = `00000000-0000-7000-8000-00000000000${n}`;
    const key = proxyKey(id);
    const src = join(root, "src.mp4");
    await writeFile(src, "12345");
    await storage.put(src, key);
    return prisma.media.create({
      data: {
        id,
        deploymentId: world.depA.id,
        type: "VIDEO",
        originalFilename: `v${n}.mov`,
        sha256: `r2-${n}`,
        sizeBytes: 10n,
        cameraTimeRaw: new Date("2026-07-01T00:00:00Z"),
        cameraTimeSource: "FILE_MTIME",
        takenAt: new Date("2026-07-01T00:00:00Z"),
        proxyPath: key,
        proxySizeBytes: 5n,
      },
    });
  }

  it("uploads what is pending, leaves a failed one for the next pass and does not resend", async () => {
    const a = await video(1);
    const b = await video(2);
    const sent: string[] = [];
    let broken = true;
    const store = {
      upload: async (_path: string, key: string) => {
        if (broken && key === a.proxyPath) throw new Error("boom");
        sent.push(key);
      },
    };
    const first = await syncProxies({ prisma, storage, store });
    expect(first).toEqual({ uploaded: 1, failed: [{ mediaId: a.id, error: "boom" }] });
    expect(sent).toEqual([b.proxyPath]);

    broken = false;
    expect((await syncProxies({ prisma, storage, store })).uploaded).toBe(1);
    expect((await syncProxies({ prisma, storage, store })).uploaded).toBe(0);
    expect(sent).toEqual([b.proxyPath, a.proxyPath]);
  });

  it("redirects to R2 only once uploaded, and only for someone allowed to watch", async () => {
    const m = await video(1);
    const app = await buildApp({ prisma, storage, proxyStore: { playUrl: (key) => `https://r2.example/${key}?signed` } });
    const cookie = await login(app, "viewer@example.com");
    const get = (c: string) => app.inject({ url: `/api/media/${m.id}/proxy`, headers: { cookie: c } });

    const local = await get(cookie);
    expect(local.statusCode).toBe(200);
    expect(local.body).toBe("12345");

    await prisma.media.update({ where: { id: m.id }, data: { proxyStoredAt: new Date() } });
    const res = await get(cookie);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`https://r2.example/${m.proxyPath}?signed`);

    expect((await get(await login(app, "outsider@example.com"))).statusCode).toBe(404);
    expect((await app.inject({ url: `/api/media/${m.id}/proxy` })).statusCode).toBe(401);
  });
});
