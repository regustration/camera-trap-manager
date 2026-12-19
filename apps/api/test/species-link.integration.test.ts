import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { HttpError } from "../src/services/taxa-import.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

/** What GBIF would answer; anything else is "not found". */
const GBIF_USAGE: Record<string, object> = {
  "6163899": { key: 6163899, scientificName: "Melogale moschata subaurantiaca", rank: "SUBSPECIES", status: "ACCEPTED" },
  "10986840": { key: 10986840, scientificName: "Urva urva", rank: "SPECIES", status: "SYNONYM", acceptedKey: 2433999 },
};
let gbifDown = false;
const calls: string[] = [];
const fakeFetch = async (url: string): Promise<unknown> => {
  calls.push(url);
  if (gbifDown) throw new Error("network down");
  const u = new URL(url);
  if (u.pathname.endsWith("/species/suggest")) {
    return [
      { key: 6163899, nubKey: 6163899, scientificName: "Melogale moschata subaurantiaca (Swinhoe, 1862)", rank: "SUBSPECIES", status: "ACCEPTED", family: "Mustelidae", kingdom: "Animalia" },
      { key: 1, scientificName: "Not an animal", rank: "SPECIES", status: "ACCEPTED", kingdom: "Plantae" },
    ];
  }
  const m = /\/species\/(\d+)$/.exec(u.pathname);
  if (m && GBIF_USAGE[m[1]!]) return GBIF_USAGE[m[1]!];
  throw new HttpError(404, url);
};

describe.skipIf(!up)("linking species to the reference list and GBIF", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"editor" | "viewer" | "outsider", string>;
  let hand: string; // a species added by hand
  let other: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-link-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    gbifDown = false;
    calls.length = 0;
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root), fetchJson: fakeFetch });
    c = { editor: await login(app, "editor@example.com"), viewer: await login(app, "viewer@example.com"), outsider: await login(app, "outsider@example.com") };

    const entry = (taicolId: string, scientificName: string, commonNameZh: string, gbifKey: number | null) =>
      prisma.taxonCatalog.create({ data: { taicolId, rank: "Species", scientificName, commonNameZh, aliases: [], gbifKey, searchKey: `${commonNameZh}|${scientificName.toLowerCase()}` } });
    await entry("t1", "Muntiacus reevesi", "山羌", 2440946);
    await entry("t2", "Sus scrofa", "野豬", 7705930);
    await entry("t3", "Melogale subaurantiaca", "鼬貛", null);
    hand = (await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "羌仔", scientificName: "muntiacus  reevesi " } })).id;
    other = (await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "豬", scientificName: "Sus scrofa" } })).id;
  });

  const call = (method: "POST" | "PUT" | "DELETE", url: string, cookie: string | undefined, payload?: object) =>
    app.inject({ method, url, payload, headers: { ...(cookie ? { cookie } : {}), ...(payload ? { "content-type": "application/json" } : {}) } });

  it("the species list carries the protection level of the linked list entry, and nothing for the rest", async () => {
    await prisma.taxonCatalog.update({ where: { taicolId: "t1" }, data: { protectedLevel: "II" } });
    await call("POST", `/api/species/${hand}/link-catalog`, c.editor, { taicolId: "t1" });
    const r = await app.inject({ method: "GET", url: `/api/projects/${w.projectA.id}/species`, headers: { cookie: c.viewer } });
    const rows = r.json() as { id: string; protectedLevel: string | null }[];
    expect(rows.find((x) => x.id === hand)?.protectedLevel).toBe("II");
    expect(rows.find((x) => x.id === other)?.protectedLevel).toBeNull();
  });

  describe("link one species", () => {
    it("copies the key and takes the list's scientific name, and says so", async () => {
      await prisma.species.update({ where: { id: hand }, data: { scientificName: "Muntiacus muntjak" } });
      const r = await call("POST", `/api/species/${hand}/link-catalog`, c.editor, { taicolId: "t1" });
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({ commonName: "羌仔", scientificName: "Muntiacus reevesi", taicolId: "t1", gbifKey: 2440946, scientificNameChanged: true });
    });
    it("two species cannot point to the same list entry", async () => {
      await call("POST", `/api/species/${hand}/link-catalog`, c.editor, { taicolId: "t1" });
      const r = await call("POST", `/api/species/${other}/link-catalog`, c.editor, { taicolId: "t1" });
      expect(r.statusCode).toBe(409);
      expect(r.json().message).toContain("羌仔");
    });
    it("unlinking clears the ids but keeps the names", async () => {
      await call("POST", `/api/species/${hand}/link-catalog`, c.editor, { taicolId: "t1" });
      const r = await call("DELETE", `/api/species/${hand}/link-catalog`, c.editor);
      expect(r.json()).toMatchObject({ commonName: "羌仔", scientificName: "Muntiacus reevesi", taicolId: null, gbifKey: null });
    });
    it("needs an editor of that project; unknown entries are 404", async () => {
      expect((await call("POST", `/api/species/${hand}/link-catalog`, c.viewer, { taicolId: "t1" })).statusCode).toBe(403);
      expect((await call("POST", `/api/species/${hand}/link-catalog`, c.outsider, { taicolId: "t1" })).statusCode).toBe(404);
      expect((await call("POST", `/api/species/${hand}/link-catalog`, undefined, { taicolId: "t1" })).statusCode).toBe(401);
      expect((await call("POST", `/api/species/${hand}/link-catalog`, c.editor, { taicolId: "nope" })).statusCode).toBe(404);
    });
    it("is written to the audit log", async () => {
      await call("POST", `/api/species/${hand}/link-catalog`, c.editor, { taicolId: "t1" });
      expect(await prisma.auditLog.count({ where: { action: "species.link", entityId: hand } })).toBe(1);
    });
  });

  describe("link by exact scientific name", () => {
    it("links the ones that match one entry exactly (ignoring case and spacing) and leaves the rest", async () => {
      await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "不明", scientificName: "Unknown species" } });
      await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "沒學名" } });
      const r = (await call("POST", `/api/projects/${w.projectA.id}/species/link-exact`, c.editor)).json();
      expect(r.linked.map((x: { commonName: string }) => x.commonName).sort()).toEqual(["豬"]); // "羌仔" has a double space: not an exact match
      expect(r.skipped).toBe(2 + 0); // 羌仔 (spacing) and 不明; the species without a scientific name is not considered
      expect((await prisma.species.findUniqueOrThrow({ where: { id: other } }))).toMatchObject({ taicolId: "t2", gbifKey: 7705930 });
    });
    it("does not link a second species to an entry already taken", async () => {
      await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "野豬二", scientificName: "Sus scrofa" } });
      const r = (await call("POST", `/api/projects/${w.projectA.id}/species/link-exact`, c.editor)).json();
      expect(r.linked).toHaveLength(1);
      expect(r.skipped).toBeGreaterThanOrEqual(1);
    });
    it("needs an editor", async () => {
      expect((await call("POST", `/api/projects/${w.projectA.id}/species/link-exact`, c.viewer)).statusCode).toBe(403);
    });
  });

  describe("GBIF key by hand", () => {
    const put = (id: string, gbifKey: unknown, cookie = c.editor) => call("PUT", `/api/species/${id}/gbif-key`, cookie, { gbifKey });

    it("saves a key GBIF knows, from a number or a pasted link", async () => {
      expect((await put(hand, 6163899)).json()).toMatchObject({ gbifKey: 6163899, checked: { name: "Melogale moschata subaurantiaca", followedSynonym: false } });
      expect((await put(hand, "https://www.gbif.org/species/6163899")).json().gbifKey).toBe(6163899);
      expect((await prisma.species.findUniqueOrThrow({ where: { id: hand } })).gbifKey).toBe(6163899);
    });
    it("follows a synonym to the accepted name", async () => {
      expect((await put(hand, "10986840")).json()).toMatchObject({ gbifKey: 2433999, checked: { followedSynonym: true } });
    });
    it("refuses a key GBIF does not have, and text that is not a key", async () => {
      expect((await put(hand, 99999999)).statusCode).toBe(400);
      expect((await put(hand, "hello")).statusCode).toBe(400);
      expect((await prisma.species.findUniqueOrThrow({ where: { id: hand } })).gbifKey).toBeNull();
    });
    it("says so when GBIF cannot be reached, and saves nothing", async () => {
      gbifDown = true;
      expect((await put(hand, 6163899)).statusCode).toBe(502);
      expect((await prisma.species.findUniqueOrThrow({ where: { id: hand } })).gbifKey).toBeNull();
    });
    it("null clears the key without asking GBIF", async () => {
      await prisma.species.update({ where: { id: hand }, data: { gbifKey: 5 } });
      calls.length = 0;
      expect((await put(hand, null)).json().gbifKey).toBeNull();
      expect(calls).toEqual([]);
    });
    it("needs an editor", async () => {
      expect((await put(hand, 6163899, c.viewer)).statusCode).toBe(403);
    });
  });

  describe("GBIF candidates", () => {
    it("lists animals only, with rank and status, for a person to pick", async () => {
      const r = await app.inject({ url: "/api/gbif/candidates?name=Melogale", headers: { cookie: c.viewer } });
      expect(r.json().items).toEqual([{ key: 6163899, scientificName: "Melogale moschata subaurantiaca (Swinhoe, 1862)", rank: "SUBSPECIES", status: "ACCEPTED", family: "Mustelidae" }]);
    });
    it("needs login and a name; reports an unreachable GBIF", async () => {
      expect((await app.inject({ url: "/api/gbif/candidates?name=Melogale" })).statusCode).toBe(401);
      expect((await app.inject({ url: "/api/gbif/candidates?name=a", headers: { cookie: c.viewer } })).statusCode).toBe(400);
      gbifDown = true;
      expect((await app.inject({ url: "/api/gbif/candidates?name=Melogale", headers: { cookie: c.viewer } })).statusCode).toBe(502);
    });
  });
});
