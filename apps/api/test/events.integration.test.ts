// Species tags must survive event regrouping (time corrections, new imports).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { rebuildEvents } from "../src/services/events.ts";
import { connect, makeWorld, plainMedia, truncateAll } from "./helpers.ts";

const { prisma, up } = await connect();

describe.skipIf(!up)("rebuildEvents keeps observations", () => {
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let speciesId: string;
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    speciesId = (await prisma.species.create({ data: { projectId: w.projectA.id, commonName: "山羌" } })).id;
  });

  const at = (iso: string) => ({ takenAt: new Date(`2026-07-22T${iso}Z`), durationSec: 20 });
  const addMedia = (iso: string) =>
    prisma.media.create({ data: { ...plainMedia(w.depA.id), ...at(iso) } });
  const tag = (eventId: string | null, count = 1) =>
    prisma.observation.create({ data: { eventId, speciesId, observationType: "animal", count } });
  const eventOf = async (mediaId: string) => (await prisma.media.findUniqueOrThrow({ where: { id: mediaId } })).eventId;

  it("unchanged grouping: same event ids, observations untouched", async () => {
    const a = await addMedia("02:00:00");
    const b = await addMedia("02:00:30");
    const c = await addMedia("03:00:00");
    await rebuildEvents(prisma, w.depA.id);
    const e1 = (await eventOf(a.id))!;
    const e2 = (await eventOf(c.id))!;
    expect(await eventOf(b.id)).toBe(e1);
    expect(e1).not.toBe(e2);
    await tag(e1, 2);

    const r = await rebuildEvents(prisma, w.depA.id);
    expect(r).toEqual({ events: 2, observationsMoved: 0 });
    expect(await eventOf(a.id)).toBe(e1);
    expect(await eventOf(c.id)).toBe(e2);
    expect(await prisma.observation.count({ where: { eventId: e1 } })).toBe(1);
  });

  it("merge: two tagged events become one and no tag is lost", async () => {
    const a = await addMedia("02:00:00");
    const c = await addMedia("02:01:30"); // 70 s after a ends: separate event
    await rebuildEvents(prisma, w.depA.id);
    const ea = (await eventOf(a.id))!;
    const ec = (await eventOf(c.id))!;
    expect(ea).not.toBe(ec);
    await tag(ea, 1);
    await tag(ec, 3);

    await addMedia("02:00:50"); // bridges the gap
    const r = await rebuildEvents(prisma, w.depA.id);
    expect(r.events).toBe(1);
    expect(r.observationsMoved).toBe(1);
    const merged = (await eventOf(a.id))!;
    expect(await eventOf(c.id)).toBe(merged);
    const obs = await prisma.observation.findMany({ where: { eventId: merged }, orderBy: { count: "asc" } });
    expect(obs.map((o) => o.count)).toEqual([1, 3]);
    expect(await prisma.observation.count()).toBe(2);
  });

  it("split: the larger part keeps the tag, the smaller part starts untagged", async () => {
    const a = await addMedia("02:00:00");
    const b = await addMedia("02:00:25");
    const c = await addMedia("02:00:50");
    await rebuildEvents(prisma, w.depA.id);
    const e = (await eventOf(a.id))!;
    await tag(e);

    await prisma.media.update({ where: { id: c.id }, data: at("05:00:00") }); // e.g. a time correction
    const r = await rebuildEvents(prisma, w.depA.id);
    expect(r.events).toBe(2);
    expect(await eventOf(a.id)).toBe(e);
    expect(await eventOf(b.id)).toBe(e);
    const other = (await eventOf(c.id))!;
    expect(other).not.toBe(e);
    expect(await prisma.observation.count({ where: { eventId: e } })).toBe(1);
    expect(await prisma.observation.count({ where: { eventId: other } })).toBe(0);
  });

  it("an event whose media were all removed disappears with its observations", async () => {
    const a = await addMedia("02:00:00");
    await addMedia("04:00:00");
    await rebuildEvents(prisma, w.depA.id);
    await tag((await eventOf(a.id))!);

    await prisma.media.update({ where: { id: a.id }, data: { deletedAt: new Date() } });
    const r = await rebuildEvents(prisma, w.depA.id);
    expect(r.events).toBe(1);
    expect(await prisma.observation.count()).toBe(0);
  });

  it("a species in use cannot be deleted at the database level", async () => {
    const a = await addMedia("02:00:00");
    await rebuildEvents(prisma, w.depA.id);
    await tag((await eventOf(a.id))!);
    await expect(prisma.species.delete({ where: { id: speciesId } })).rejects.toThrow();
  });
});
