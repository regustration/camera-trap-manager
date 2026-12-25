import { LocalStorage, type TaicolTaxon } from "@ctm/core";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { collectTaxa, importSnapshot } from "../src/services/taxa-import.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

const t = (id: string, name: string, common: string, over: Partial<TaicolTaxon> = {}): TaicolTaxon => ({
  taxon_id: id,
  rank: "Species",
  simple_name: name,
  common_name_c: common,
  is_in_taiwan: true,
  higher_taxa: [{ rank: "Class", simple_name: "Mammalia" }],
  ...over,
});
const BASE = [t("t1", "Muntiacus reevesi", "山羌"), t("t2", "Paguma larvata", "白鼻心")];

/** Stands in for TaiCOL and GBIF; `rows` is what TaiCOL lists (only asked for Mammalia species here). */
const api = (rows: TaicolTaxon[]) => async (url: string): Promise<unknown> => {
  const u = new URL(url);
  if (u.hostname !== "api.taicol.tw") return { matchType: "NONE" };
  const mine = u.searchParams.get("taxon_group") === "Mammalia" && u.searchParams.get("rank") === "Species" ? rows : [];
  return { info: { total: mine.length }, data: mine };
};

describe.skipIf(!up)("species list maintenance", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let root_: string; // cookie of a system administrator
  let online: (url: string) => Promise<unknown>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-taxa-admin-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    const world = await makeWorld(prisma);
    await prisma.user.update({ where: { id: world.admin.id }, data: { isSuperuser: true } });
    await importSnapshot(prisma, await collectTaxa(["Mammalia"], { fetchJson: api(BASE) }), "v1");
    await prisma.species.create({ data: { projectId: world.projectA.id, commonName: "山羌", taicolId: "t1" } });
    online = api([t("t1", "Muntiacus reevesi", "山羌", { protected: "III" }), BASE[1]!, t("t3", "Sus scrofa", "野豬")]);
    const bundled = join(root, "bundled.json");
    await writeFile(bundled, JSON.stringify(await collectTaxa(["Mammalia"], { fetchJson: api(BASE) })), "utf8");
    app = await buildApp(
      { prisma, storage: new LocalStorage(root), fetchJson: (u) => online(u), taxaFiles: { bundled, fetchedDir: join(root, "fetched") } },
    );
    root_ = await login(app, "admin@example.com");
  });

  const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, cookie = root_) =>
    app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
  const preview = async (source: "online" | "bundled" = "online") => {
    const started = await call("POST", "/api/admin/taxa/update", { source });
    expect(started.statusCode).toBe(202);
    return vi.waitFor(async () => {
      const u = (await call("GET", "/api/admin/taxa/update")).json().update;
      expect(u.status).not.toBe("running");
      return u;
    });
  };

  it("is for system administrators only", async () => {
    const editor = await login(app, "editor@example.com");
    expect((await call("GET", "/api/admin/taxa", undefined, "")).statusCode).toBe(401);
    expect((await call("GET", "/api/admin/taxa", undefined, editor)).statusCode).toBe(403);
    expect((await call("POST", "/api/admin/taxa/update", { source: "online" }, editor)).statusCode).toBe(403);
  });

  it("lists the whole catalog with the projects using each entry", async () => {
    const r = (await call("GET", "/api/admin/taxa")).json();
    expect(r.version).toBe("v1");
    expect(r.items.map((x: { commonNameZh: string; projects: string[] }) => [x.commonNameZh, x.projects])).toEqual([
      ["山羌", ["Project A"]],
      ["白鼻心", []],
    ]);
  });

  it("previews without writing, then applies what was previewed and records it", async () => {
    const u = await preview();
    expect(u.status).toBe("ready");
    expect(u.changes.map((c: { kind: string; taicolId: string }) => `${c.kind} ${c.taicolId}`).sort()).toEqual(["ADDED t3", "LEVEL_CHANGED t1"]);
    expect(await prisma.taxonCatalog.count()).toBe(2);
    expect(await readdir(join(root, "fetched"))).toHaveLength(1);

    expect((await call("POST", `/api/admin/taxa/update/${u.id}/apply`)).statusCode).toBe(200);
    expect(await prisma.taxonCatalog.count()).toBe(3);
    const after = (await call("GET", "/api/admin/taxa")).json();
    expect(after.history[0]).toMatchObject({ by: "admin", source: "online", changes: { ADDED: 1, LEVEL_CHANGED: 1 } });
    expect((await call("GET", "/api/admin/taxa/update")).json().update).toBeNull();
    expect((await call("POST", `/api/admin/taxa/update/${u.id}/apply`)).statusCode).toBe(409);
  });

  it("refuses a preview that is older than the list", async () => {
    const u = await preview("bundled");
    await prisma.taxonCatalog.update({ where: { taicolId: "t2" }, data: { importedAt: new Date(Date.now() + 1000) } });
    const r = await call("POST", `/api/admin/taxa/update/${u.id}/apply`);
    expect(r.statusCode).toBe(409);
    expect(r.json().message).toContain("重新預覽");
  });

  it("stops when the source is unreachable or returns too little, changing nothing", async () => {
    online = async () => {
      throw new Error("down");
    };
    expect(await preview()).toMatchObject({ status: "failed", error: expect.stringContaining("TaiCOL") });
    online = api([]);
    expect(await preview()).toMatchObject({ status: "failed", error: expect.stringContaining("不完整") });
    expect(await prisma.taxonCatalog.count()).toBe(2);
  });

  it("can throw a preview away", async () => {
    const u = await preview("bundled");
    await call("DELETE", `/api/admin/taxa/update/${u.id}`);
    expect((await call("GET", "/api/admin/taxa/update")).json().update).toBeNull();
  });
});
