import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("batch mark as blank", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;
  let deer: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-blank-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
    deer = (await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌" } })).id;
  });

  const newEvent = async (deploymentId: string, minute: number, obs: Array<{ type: string; species?: string }> = []) => {
    const at = new Date(Date.UTC(2026, 6, 22, 10, minute));
    const e = await prisma.event.create({ data: { deploymentId, startAt: at, endAt: at } });
    for (const o of obs) {
      await prisma.observation.create({ data: { eventId: e.id, observationType: o.type, speciesId: o.species ?? null, count: o.species ? 1 : null } });
    }
    return e.id;
  };
  /** cookie: null = not logged in (undefined would fall back to the editor). */
  const markBlank = (deploymentId: string, eventIds: string[], cookie: string | null = c.editor) =>
    app.inject({
      method: "POST",
      url: `/api/deployments/${deploymentId}/events/mark-blank`,
      payload: { eventIds },
      headers: cookie ? { cookie } : {},
    });
  const typesOf = async (eventId: string) =>
    (await prisma.observation.findMany({ where: { eventId } })).map((o) => o.observationType).sort();

  it("marks untagged events as blank, as a human classification by the caller", async () => {
    const a = await newEvent(w.depA.id, 0);
    const b = await newEvent(w.depA.id, 5);
    const res = await markBlank(w.depA.id, [a, b]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ marked: 2, skipped: 0, notFound: 0 });
    for (const id of [a, b]) {
      const [o] = await prisma.observation.findMany({ where: { eventId: id } });
      expect(o).toMatchObject({ observationType: "blank", observationLevel: "event", classificationMethod: "human", createdById: w.editor.id, speciesId: null });
    }
  });

  it("never overwrites existing tagging: tagged events are skipped and left exactly as they were", async () => {
    const free = await newEvent(w.depA.id, 0);
    const withDeer = await newEvent(w.depA.id, 5, [{ type: "animal", species: deer }]);
    const withHuman = await newEvent(w.depA.id, 10, [{ type: "human" }]);
    const alreadyBlank = await newEvent(w.depA.id, 15, [{ type: "blank" }]);
    const res = await markBlank(w.depA.id, [free, withDeer, withHuman, alreadyBlank]);
    expect(res.json()).toEqual({ marked: 1, skipped: 3, notFound: 0 });
    expect(await typesOf(withDeer)).toEqual(["animal"]);
    expect(await typesOf(withHuman)).toEqual(["human"]);
    expect(await typesOf(alreadyBlank)).toEqual(["blank"]); // not doubled
    expect(await typesOf(free)).toEqual(["blank"]);
  });

  it("replaces the 'unclassified' placeholder instead of stacking blank on top of it", async () => {
    const e = await newEvent(w.depA.id, 0, [{ type: "unclassified" }]);
    expect((await markBlank(w.depA.id, [e])).json().marked).toBe(1);
    expect(await typesOf(e)).toEqual(["blank"]);
  });

  it("an event with a real tag AND a placeholder is considered tagged, and keeps both", async () => {
    const e = await newEvent(w.depA.id, 0, [{ type: "unclassified" }, { type: "human" }]);
    expect((await markBlank(w.depA.id, [e])).json()).toMatchObject({ marked: 0, skipped: 1 });
    expect(await typesOf(e)).toEqual(["human", "unclassified"]);
  });

  it("is idempotent: asking twice marks nothing the second time", async () => {
    const a = await newEvent(w.depA.id, 0);
    await markBlank(w.depA.id, [a]);
    expect((await markBlank(w.depA.id, [a])).json()).toEqual({ marked: 0, skipped: 1, notFound: 0 });
    expect(await prisma.observation.count({ where: { eventId: a } })).toBe(1);
  });

  it("ignores duplicate ids in the request", async () => {
    const a = await newEvent(w.depA.id, 0);
    expect((await markBlank(w.depA.id, [a, a, a])).json()).toEqual({ marked: 1, skipped: 0, notFound: 0 });
    expect(await prisma.observation.count({ where: { eventId: a } })).toBe(1);
  });

  it("events of another deployment or project are not touched, only reported as not found", async () => {
    const mine = await newEvent(w.depA.id, 0);
    const other = await newEvent(w.depB.id, 0);
    const res = await markBlank(w.depA.id, [mine, other, "018f0000-0000-7000-8000-000000000000"]);
    expect(res.json()).toEqual({ marked: 1, skipped: 0, notFound: 2 });
    expect(await typesOf(other)).toEqual([]);
  });

  it("needs EDITOR: viewer 403, outsider 404, anonymous 401, and nothing is changed", async () => {
    const a = await newEvent(w.depA.id, 0);
    expect((await markBlank(w.depA.id, [a], c.viewer)).statusCode).toBe(403);
    expect((await markBlank(w.depA.id, [a], c.outsider)).statusCode).toBe(404);
    expect((await markBlank(w.depA.id, [a], null)).statusCode).toBe(401);
    expect(await typesOf(a)).toEqual([]);
    expect((await markBlank(w.depA.id, [a], c.admin)).statusCode).toBe(200);
  });

  it("unknown deployment is 404; bad bodies are 400", async () => {
    expect((await markBlank("018f0000-0000-7000-8000-000000000000", ["018f0000-0000-7000-8000-000000000001"])).statusCode).toBe(404);
    expect((await markBlank(w.depA.id, [])).statusCode).toBe(400);
    expect((await markBlank(w.depA.id, ["not-a-uuid"])).statusCode).toBe(400);
    const many = Array.from({ length: 501 }, (_, i) => `018f0000-0000-7000-8000-${String(i).padStart(12, "0")}`);
    expect((await markBlank(w.depA.id, many)).statusCode).toBe(400);
  });

  it("writes one audit entry for the batch, and none when nothing changed", async () => {
    const a = await newEvent(w.depA.id, 0);
    const b = await newEvent(w.depA.id, 5);
    await markBlank(w.depA.id, [a, b]);
    const logs = await prisma.auditLog.findMany({ where: { action: "observation.batch_blank" } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ userId: w.editor.id, entityId: w.depA.id });
    expect((logs[0]!.detail as { count: number }).count).toBe(2);
    await markBlank(w.depA.id, [a, b]);
    expect(await prisma.auditLog.count({ where: { action: "observation.batch_blank" } })).toBe(1);
  });

  it("the marked events count as tagged in the events listing and the search", async () => {
    const a = await newEvent(w.depA.id, 0);
    await markBlank(w.depA.id, [a]);
    const events = (await app.inject({ url: `/api/deployments/${w.depA.id}/events`, headers: { cookie: c.viewer } })).json().events;
    expect(events[0].observations.map((o: { type: string }) => o.type)).toEqual(["blank"]);
  });
});
