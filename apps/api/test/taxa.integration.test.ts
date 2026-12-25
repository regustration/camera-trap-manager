import { type TaicolTaxon } from "@ctm/core";
import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { collectTaxa, importSnapshot } from "../src/services/taxa-import.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

const t = (over: Partial<TaicolTaxon>): TaicolTaxon => ({
  taxon_id: "t1",
  taxon_status: "accepted",
  rank: "Species",
  simple_name: "Muntiacus reevesi",
  common_name_c: "山羌",
  alternative_name_c: null,
  is_in_taiwan: true,
  is_fossil: false,
  is_marine: false,
  higher_taxa: [{ rank: "Class", simple_name: "Mammalia" }],
  ...over,
});

const TAICOL: TaicolTaxon[] = [
  t({}),
  t({ taxon_id: "t2", rank: "Subspecies", simple_name: "Prionailurus bengalensis euptilurus", common_name_c: "石虎", alternative_name_c: "山貓,豹貓" }),
  t({ taxon_id: "t3", simple_name: "Erosa erosa", common_name_c: "達摩毒鮋", alternative_name_c: "石虎", higher_taxa: [] }),
  t({ taxon_id: "t4", simple_name: "Melogale subaurantiaca", common_name_c: "鼬貛" }),
  t({ taxon_id: "t5", simple_name: "Elephas fossilis", is_fossil: true }), // dropped: fossil
  t({ taxon_id: "t6", simple_name: "Pavo miejue", iucn: "EX" }), // dropped: extinct
  t({ taxon_id: "t7", simple_name: "Chelonia mydas", common_name_c: "綠蠵龜", is_marine: true, higher_taxa: [{ rank: "Class", simple_name: "Reptilia" }] }), // kept: marine, but it nests on beaches
  t({ taxon_id: "t8", simple_name: "Kogia breviceps", common_name_c: "小抹香鯨", is_marine: true }), // dropped: a whale
];

// What GBIF would answer for each name (anything else: no match).
const GBIF: Record<string, object> = {
  "Muntiacus reevesi": { usageKey: 2440946, matchType: "EXACT", status: "ACCEPTED", rank: "SPECIES", canonicalName: "Muntiacus reevesi" },
  "Prionailurus bengalensis euptilurus": { usageKey: 6164519, matchType: "EXACT", status: "ACCEPTED", rank: "SUBSPECIES", canonicalName: "Prionailurus bengalensis euptilurus" },
  "Melogale subaurantiaca": { usageKey: 2433, matchType: "HIGHERRANK", status: "ACCEPTED", rank: "GENUS", canonicalName: "Melogale" },
  "Erosa erosa": { usageKey: 50, acceptedUsageKey: 51, matchType: "EXACT", status: "SYNONYM", rank: "SPECIES", canonicalName: "Erosa erosa" },
};

/** Stands in for the two public APIs. */
const fakeFetch = async (url: string): Promise<unknown> => {
  const u = new URL(url);
  if (u.hostname === "api.taicol.tw") {
    const rank = u.searchParams.get("rank");
    const rows = TAICOL.filter((x) => x.rank === rank);
    return { info: { total: rows.length }, data: rows };
  }
  if (u.hostname === "api.gbif.org") return GBIF[u.searchParams.get("name")!] ?? { matchType: "NONE" };
  throw new Error(`unexpected request: ${url}`);
};

describe.skipIf(!up)("species reference list", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let cookie: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-taxa-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    cookie = await login(app, "viewer@example.com");
  });

  describe("import", () => {
    it("keeps living species and subspecies (fossils and extinct ones dropped), with a GBIF key where it is safe", async () => {
      const snap = await collectTaxa(["Mammalia"], { fetchJson: fakeFetch });
      expect(snap.taxa.map((x) => x.entry.taicolId).sort()).toEqual(["t1", "t2", "t3", "t4", "t7"]);

      const r = await importSnapshot(prisma, snap, "TaiCOL test");
      expect(r).toMatchObject({ total: 5, created: 5, updated: 0, byOutcome: { EXACT: 2, SYNONYM: 1, REVIEW: 0, NONE: 2 } });
      expect(r.review.map((x) => x.scientificName).sort()).toEqual(["Chelonia mydas", "Melogale subaurantiaca"]); // no same-name match

      const rows = Object.fromEntries((await prisma.taxonCatalog.findMany()).map((x) => [x.taicolId, x]));
      expect(rows.t1).toMatchObject({ gbifKey: 2440946, gbifMatch: "EXACT", className: "Mammalia", sourceVersion: "TaiCOL test" });
      expect(rows.t2).toMatchObject({ rank: "Subspecies", gbifKey: 6164519, aliases: ["山貓", "豹貓"] });
      expect(rows.t3).toMatchObject({ gbifKey: 51, gbifMatch: "SYNONYM" }); // the accepted name's key
      expect(rows.t4).toMatchObject({ gbifKey: null, gbifMatch: "NONE" });
    });

    it("can run again: updates in place; drops entries no longer listed unless a project uses them", async () => {
      const snap = await collectTaxa(["Mammalia"], { fetchJson: fakeFetch });
      await importSnapshot(prisma, snap, "v1");
      const project = await prisma.project.findFirstOrThrow();
      await prisma.species.create({ data: { projectId: project.id, commonName: "鼬貛", scientificName: "Melogale subaurantiaca", taicolId: "t4" } });

      const again = await importSnapshot(prisma, { ...snap, taxa: snap.taxa.filter((x) => !["t3", "t4"].includes(x.entry.taicolId)) }, "v2");
      expect(again).toMatchObject({ total: 3, created: 0, updated: 3, removed: 1, keptInUse: 1 }); // t3 removed, t4 kept for its species
      expect((await prisma.taxonCatalog.findMany({ select: { taicolId: true }, orderBy: { taicolId: "asc" } })).map((r) => r.taicolId)).toEqual(["t1", "t2", "t4", "t7"]);
      expect((await prisma.taxonCatalog.findUniqueOrThrow({ where: { taicolId: "t1" } })).sourceVersion).toBe("v2");
    });

    it("reports level changes (and writes nothing on a dry run)", async () => {
      const snap = await collectTaxa(["Mammalia"], { fetchJson: fakeFetch });
      const withLevel = (id: string, level: string | null) => ({ ...snap, taxa: snap.taxa.map((x) => (x.entry.taicolId === id ? { ...x, entry: { ...x.entry, protectedLevel: level } } : x)) });
      const first = await importSnapshot(prisma, withLevel("t1", "III"), "v1");
      expect(first.changes.filter((c) => c.kind !== "ADDED")).toEqual([expect.objectContaining({ kind: "NEW_PROTECTED", taicolId: "t1", from: null, to: "III" })]);
      expect(first.changes).toHaveLength(5);

      const project = await prisma.project.findFirstOrThrow();
      await prisma.species.create({ data: { projectId: project.id, commonName: "山羌", taicolId: "t1" } });

      const dry = await importSnapshot(prisma, withLevel("t1", "II"), "v2", { dryRun: true });
      expect(dry.changes).toEqual([expect.objectContaining({ kind: "LEVEL_CHANGED", taicolId: "t1", from: "III", to: "II", projectsUsing: 1 })]);
      expect((await prisma.taxonCatalog.findUniqueOrThrow({ where: { taicolId: "t1" } })).protectedLevel).toBe("III"); // untouched

      await importSnapshot(prisma, withLevel("t1", "II"), "v2");
      expect((await prisma.taxonCatalog.findUniqueOrThrow({ where: { taicolId: "t1" } })).protectedLevel).toBe("II");
    });

    it("a failed GBIF request leaves the entry without a key instead of stopping the import", async () => {
      const flaky = async (url: string) => {
        if (url.includes("api.gbif.org")) throw new Error("network down");
        return fakeFetch(url);
      };
      const snap = await collectTaxa(["Mammalia"], { fetchJson: flaky });
      const r = await importSnapshot(prisma, snap, "x");
      expect(r.byOutcome.NONE).toBe(5);
    });

    it("keeps the earlier GBIF key when GBIF does not answer on a later import", async () => {
      await importSnapshot(prisma, await collectTaxa(["Mammalia"], { fetchJson: fakeFetch }), "v1");
      const flaky = async (url: string) => {
        if (url.includes("api.gbif.org")) throw new Error("network down");
        return fakeFetch(url);
      };
      const r = await importSnapshot(prisma, await collectTaxa(["Mammalia"], { fetchJson: flaky }), "v2");
      expect(r.gbifFailed).toBe(5);
      expect(r.changes).toEqual([]);
      expect((await prisma.taxonCatalog.findUniqueOrThrow({ where: { taicolId: "t1" } })).gbifKey).toBe(2440946);
    });
  });

  describe("search API", () => {
    beforeEach(async () => {
      await importSnapshot(prisma, await collectTaxa(["Mammalia"], { fetchJson: fakeFetch }), "TaiCOL test");
    });
    const search = (q: string, ck: string | undefined = cookie, extra = "") =>
      app.inject({ url: `/api/taxa/search?q=${encodeURIComponent(q)}${extra}`, headers: ck ? { cookie: ck } : {} });

    it("needs login", async () => {
      expect((await search("山羌", "")).statusCode).toBe(401);
      expect((await app.inject({ url: "/api/taxa/info" })).statusCode).toBe(401);
    });

    it("finds by Chinese name, scientific name and alias, best match first", async () => {
      const deer = (await search("山羌")).json().items;
      expect(deer[0]).toMatchObject({ commonNameZh: "山羌", scientificName: "Muntiacus reevesi", gbifKey: 2440946, matchedOn: "common" });
      expect((await search("reevesi")).json().items[0].commonNameZh).toBe("山羌");

      // "石虎" is the subspecies' own name and also a fish's alias: the cat comes first
      const cat = (await search("石虎")).json().items;
      expect(cat.map((x: { commonNameZh: string }) => x.commonNameZh)).toEqual(["石虎", "達摩毒鮋"]);
      expect(cat[0]).toMatchObject({ rank: "Subspecies", gbifKey: 6164519 });
      expect(cat[1].matchedOn).toBe("alias");
    });

    it("ignores 台 / 臺 and case, and respects the limit", async () => {
      expect((await search("PRIONAILURUS")).json().items).toHaveLength(1);
      expect((await search("鼬")).json().items[0].commonNameZh).toBe("鼬貛");
      expect((await search("a", cookie, "&limit=2")).json().items.length).toBeLessThanOrEqual(2);
    });

    it("rejects an empty query, and answers an unknown name with an empty list", async () => {
      expect((await search("  ")).statusCode).toBe(400);
      expect((await search("zzzz")).json().items).toEqual([]);
    });

    it("tells how many species the list holds", async () => {
      const info = (await app.inject({ url: "/api/taxa/info", headers: { cookie } })).json();
      expect(info).toMatchObject({ count: 5, sourceVersion: "TaiCOL test" });
    });
  });

  describe("add to a project from the list", () => {
    let projectId: string;
    let editor: string;
    beforeEach(async () => {
      await importSnapshot(prisma, await collectTaxa(["Mammalia"], { fetchJson: fakeFetch }), "TaiCOL test");
      projectId = (await prisma.project.findFirstOrThrow({ where: { name: "Project A" } })).id;
      editor = await login(app, "editor@example.com");
    });
    const add = (taicolId: string, ck = editor, body: object = {}) =>
      app.inject({ method: "POST", url: `/api/projects/${projectId}/species/from-catalog`, headers: { cookie: ck, "content-type": "application/json" }, payload: { taicolId, ...body } });

    it("copies the names and the GBIF key, and shows them in the project list", async () => {
      const r = await add("t2", editor, { rare: true });
      expect(r.statusCode).toBe(201);
      expect(r.json()).toMatchObject({ commonName: "石虎", scientificName: "Prionailurus bengalensis euptilurus", rare: true, taicolId: "t2", gbifKey: 6164519, usageCount: 0 });
      const list = (await app.inject({ url: `/api/projects/${projectId}/species`, headers: { cookie } })).json();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ taicolId: "t2", gbifKey: 6164519 });
    });

    it("asking twice returns the same species instead of a duplicate", async () => {
      const first = (await add("t1")).json();
      const again = await add("t1");
      expect(again.statusCode).toBe(200);
      expect(again.json().id).toBe(first.id);
      expect(await prisma.species.count({ where: { projectId } })).toBe(1);
    });

    it("a species added by hand under the same Chinese name does not block the list entry", async () => {
      await prisma.species.create({ data: { projectId, commonName: "山羌" } });
      const r = await add("t1");
      expect(r.statusCode).toBe(201);
      expect(r.json().commonName).toBe("山羌（Muntiacus reevesi）");
    });

    it("only editors may add, and only to their own project; unknown entries are 404", async () => {
      expect((await add("t1", cookie)).statusCode).toBe(403); // viewer
      expect((await add("t1", await login(app, "outsider@example.com"))).statusCode).toBe(404);
      expect((await add("nope")).statusCode).toBe(404);
      expect((await add("")).statusCode).toBe(400);
    });

    it("keeps the copy when the list is imported again with different names", async () => {
      await add("t1");
      await prisma.taxonCatalog.update({ where: { taicolId: "t1" }, data: { commonNameZh: "別的名字", gbifKey: 1 } });
      const sp = await prisma.species.findFirstOrThrow({ where: { projectId } });
      expect(sp).toMatchObject({ commonName: "山羌", gbifKey: 2440946 });
    });
  });
});
