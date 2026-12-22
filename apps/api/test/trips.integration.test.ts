import { LocalStorage } from "@ctm/core";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

// A tiny but valid PNG (signature only needs to match; the server checks the magic number, not the image).
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

describe.skipIf(!up)("field trips, schedule and inspections", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;
  /** A01–A04 of the plan: project A has depA already; add three more, all Asia/Taipei, 2-month cycle, due 5/1. */
  let ids: string[];

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-trips-"));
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
    const extra = [];
    for (const name of ["cam-a2", "cam-a3", "cam-a4"]) {
      const camera = await prisma.camera.create({ data: { projectId: w.projectA.id, name, brand: "BROWNING" } });
      extra.push((await prisma.deployment.create({ data: { projectId: w.projectA.id, cameraId: camera.id, timezone: "Asia/Taipei" } })).id);
    }
    ids = [w.depA.id, ...extra];
    await prisma.deployment.updateMany({
      where: { id: { in: ids } },
      data: { retrievalMonths: 2, nextRetrievalOn: new Date("2026-05-01T00:00:00Z") },
    });
  });

  const call = (cookie: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url, headers: { cookie, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });

  const trip = async (plannedOn = "2026-05-10", deploymentIds = ids) => {
    const res = await call(c.admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn, deploymentIds });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; visits: { id: string; deploymentId: string; version: number }[] };
  };
  const body = (over: object = {}) => ({
    version: 0,
    actualOn: "2026-05-10",
    result: "COLLECTED",
    sdSwapped: true,
    batterySwapped: false,
    issues: [],
    ...over,
  });
  const nextOf = async (id: string) => (await prisma.deployment.findUniqueOrThrow({ where: { id } })).nextRetrievalOn?.toISOString().slice(0, 10) ?? null;

  it("plays the A01–A04 outing: collected, collected, no data, not reached", async () => {
    const t = await trip();
    const visitOf = (dep: string) => t.visits.find((v) => v.deploymentId === dep)!;
    const [a01, a02, a03, a04] = ids as [string, string, string, string];
    expect((await call(c.admin, "PUT", `/api/visits/${visitOf(a01).id}`, body())).statusCode).toBe(200);
    expect((await call(c.admin, "PUT", `/api/visits/${visitOf(a02).id}`, body({ sdSwapped: true }))).statusCode).toBe(200);
    expect((await call(c.admin, "PUT", `/api/visits/${visitOf(a03).id}`, body({ result: "NO_DATA", batterySwapped: true }))).statusCode).toBe(200);
    const nr = await call(c.admin, "PUT", `/api/visits/${visitOf(a04).id}`, body({ result: "NOT_REACHED", notes: "道路中斷" }));
    expect(nr.statusCode).toBe(200);
    expect(await nextOf(a01)).toBe("2026-07-10");
    expect(await nextOf(a02)).toBe("2026-07-10");
    expect(await nextOf(a03)).toBe("2026-07-10");
    expect(await nextOf(a04)).toBe("2026-05-01"); // stays overdue until someone reschedules it
    const sched = (await call(c.viewer, "GET", `/api/projects/${w.projectA.id}/schedule`)).json();
    expect(sched.items.find((i: { id: string }) => i.id === a04).state).toBe("overdue");
    // A03 has a record but no batch was invented for it
    expect(await prisma.importBatch.count()).toBe(0);
    // reload gives the same answer
    const again = (await call(c.viewer, "GET", `/api/trips/${t.id}`)).json();
    expect(again.visits.map((v: { result: string }) => v.result).sort()).toEqual(["COLLECTED", "COLLECTED", "NOT_REACHED", "NO_DATA"]);
  });

  it("reschedules one station alone and keeps the history", async () => {
    const dep = ids[3]!;
    const r = await call(c.admin, "PATCH", `/api/deployments/${dep}/schedule`, { nextRetrievalOn: "2026-05-20", note: "路修好了" });
    expect(r.statusCode).toBe(200);
    expect(await nextOf(dep)).toBe("2026-05-20");
    expect(await nextOf(ids[0]!)).toBe("2026-05-01");
    const hist = (await call(c.viewer, "GET", `/api/deployments/${dep}/schedule-history`)).json();
    expect(hist[0]).toMatchObject({ from: "2026-05-01", to: "2026-05-20", reason: "RESCHEDULE", note: "路修好了" });
    expect((await call(c.admin, "PATCH", `/api/deployments/${dep}/schedule`, { nextRetrievalOn: "2026-02-31" })).statusCode).toBe(400);
  });

  it("applies month-end and leap-year rules, and an explicit override", async () => {
    const t = await trip("2026-01-31", [ids[0]!, ids[1]!, ids[2]!]);
    const v = (i: number) => t.visits.find((x) => x.deploymentId === ids[i])!;
    await prisma.deployment.update({ where: { id: ids[0]! }, data: { retrievalMonths: 1 } });
    await call(c.admin, "PUT", `/api/visits/${v(0).id}`, body({ actualOn: "2026-01-31" }));
    expect(await nextOf(ids[0]!)).toBe("2026-02-28");
    await call(c.admin, "PUT", `/api/visits/${v(1).id}`, body({ actualOn: "2026-12-31" }));
    expect(await nextOf(ids[1]!)).toBe("2027-02-28");
    await call(c.admin, "PUT", `/api/visits/${v(2).id}`, body({ actualOn: "2027-12-31", nextRetrievalOn: "2028-03-15" }));
    expect(await nextOf(ids[2]!)).toBe("2028-03-15");
    await prisma.deployment.update({ where: { id: ids[0]! }, data: { retrievalMonths: 1 } });
    const leap = await trip("2028-01-31", [ids[0]!]);
    await call(c.admin, "PUT", `/api/visits/${leap.visits[0]!.id}`, body({ actualOn: "2028-01-31" }));
    expect(await nextOf(ids[0]!)).toBe("2028-02-29");
  });

  it("keeps the cycle chosen on the form when the visit sets the schedule", async () => {
    await prisma.deployment.update({ where: { id: ids[0]! }, data: { retrievalMonths: null } });
    const t = await trip("2026-05-10", [ids[0]!]);
    const res = await call(c.admin, "PUT", `/api/visits/${t.visits[0]!.id}`, body({ retrievalMonths: 1 }));
    expect(res.statusCode).toBe(200);
    expect(await nextOf(ids[0]!)).toBe("2026-06-10");
    expect((await prisma.deployment.findUniqueOrThrow({ where: { id: ids[0]! } })).retrievalMonths).toBe(1);
  });

  it("refuses a next day that is not after the visit, and a missing next day without a cycle", async () => {
    const t = await trip("2026-05-10", [ids[0]!]);
    const v = t.visits[0]!;
    expect((await call(c.admin, "PUT", `/api/visits/${v.id}`, body({ nextRetrievalOn: "2026-05-10" }))).statusCode).toBe(400);
    await prisma.deployment.update({ where: { id: ids[0]! }, data: { retrievalMonths: null } });
    expect((await call(c.admin, "PUT", `/api/visits/${v.id}`, body())).statusCode).toBe(400);
    expect(await nextOf(ids[0]!)).toBe("2026-05-01"); // nothing was written
    expect((await prisma.fieldVisit.findUniqueOrThrow({ where: { id: v.id } })).status).toBe("PENDING");
  });

  it("rejects a repeated or stale save without writing twice", async () => {
    const t = await trip("2026-05-10", [ids[0]!]);
    const v = t.visits[0]!;
    const first = await call(c.admin, "PUT", `/api/visits/${v.id}`, body());
    expect(first.statusCode).toBe(200);
    expect(first.json().version).toBe(1);
    const second = await call(c.admin, "PUT", `/api/visits/${v.id}`, body({ nextRetrievalOn: "2026-09-09" })); // same stale version
    expect(second.statusCode).toBe(409);
    expect(second.json().visit.version).toBe(1);
    expect(await nextOf(ids[0]!)).toBe("2026-07-10");
    expect(await prisma.scheduleChange.count({ where: { deploymentId: ids[0]! } })).toBe(1);
    const third = await call(c.admin, "PUT", `/api/visits/${v.id}`, body({ version: 1, nextRetrievalOn: "2026-09-09" })); // an intended edit
    expect(third.statusCode).toBe(200);
    expect(await nextOf(ids[0]!)).toBe("2026-09-09");
  });

  it("does not let an older record overwrite a newer schedule", async () => {
    const newer = await trip("2026-07-10", [ids[0]!]);
    await call(c.admin, "PUT", `/api/visits/${newer.visits[0]!.id}`, body({ actualOn: "2026-07-10" }));
    expect(await nextOf(ids[0]!)).toBe("2026-09-10");
    const older = await trip("2026-05-10", [ids[0]!]); // a late entry for May
    const res = await call(c.admin, "PUT", `/api/visits/${older.visits[0]!.id}`, body({ actualOn: "2026-05-10" }));
    expect(res.statusCode).toBe(200);
    expect(res.json().scheduleApplied).toBe(false);
    expect(await nextOf(ids[0]!)).toBe("2026-09-10");
  });

  it("stops reminders when paused or ended and starts blank when used again", async () => {
    const dep = ids[0]!;
    await call(c.admin, "PATCH", `/api/deployments/${dep}/schedule`, { scheduleStatus: "PAUSED" });
    expect(await nextOf(dep)).toBeNull();
    let sched = (await call(c.viewer, "GET", `/api/projects/${w.projectA.id}/schedule`)).json();
    expect(sched.items.find((i: { id: string }) => i.id === dep).state).toBe("stopped");
    const blocked = await call(c.admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-05-10", deploymentIds: [dep] });
    expect(blocked.statusCode).toBe(400);
    await call(c.admin, "PATCH", `/api/deployments/${dep}/schedule`, { scheduleStatus: "ACTIVE" });
    sched = (await call(c.viewer, "GET", `/api/projects/${w.projectA.id}/schedule`)).json();
    expect(sched.items.find((i: { id: string }) => i.id === dep).state).toBe("unscheduled");
    // ending via an inspection
    const t = await trip("2026-05-10", [dep]);
    await call(c.admin, "PUT", `/api/visits/${t.visits[0]!.id}`, body({ scheduleAfter: "ENDED" }));
    expect(await nextOf(dep)).toBeNull();
    expect((await prisma.deployment.findUniqueOrThrow({ where: { id: dep } })).scheduleStatus).toBe("ENDED");
  });

  it("buckets reminders on each deployment's own calendar day", async () => {
    const now = new Date();
    const dayIn = (tz: string, plus: number) => {
      const d = new Date(now.getTime() + plus * 86_400_000);
      return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    };
    const set = (id: string, next: string | null) => prisma.deployment.update({ where: { id }, data: { nextRetrievalOn: next ? new Date(`${next}T00:00:00Z`) : null } });
    await set(ids[0]!, dayIn("Asia/Taipei", -1)); // overdue
    await set(ids[1]!, dayIn("Asia/Taipei", 0)); // today
    await set(ids[2]!, dayIn("Asia/Taipei", 7)); // upcoming (default 7)
    await set(ids[3]!, null); // active but unscheduled
    let s = (await call(c.viewer, "GET", `/api/projects/${w.projectA.id}/schedule`)).json();
    expect(s.counts).toMatchObject({ overdue: 1, today: 1, upcoming: 1, unscheduled: 1 });
    await set(ids[2]!, dayIn("Asia/Taipei", 8));
    s = (await call(c.viewer, "GET", `/api/projects/${w.projectA.id}/schedule`)).json();
    expect(s.counts.upcoming).toBe(0);
    expect((await call(c.admin, "PATCH", `/api/projects/${w.projectA.id}/reminders`, { leadDays: 14 })).statusCode).toBe(200);
    s = (await call(c.viewer, "GET", `/api/projects/${w.projectA.id}/schedule`)).json();
    expect(s.leadDays).toBe(14);
    expect(s.counts.upcoming).toBe(1);
  });

  it("limits who can read and who can change, and never crosses projects", async () => {
    const t = await trip("2026-05-10", [ids[0]!]);
    const v = t.visits[0]!;
    // read: viewers yes, outsiders get 404
    expect((await call(c.viewer, "GET", `/api/trips/${t.id}`)).statusCode).toBe(200);
    expect((await call(c.outsider, "GET", `/api/trips/${t.id}`)).statusCode).toBe(404);
    expect((await call(c.outsider, "GET", `/api/projects/${w.projectA.id}/schedule`)).statusCode).toBe(404);
    // write: editors and viewers are refused, outsiders see nothing
    for (const who of ["editor", "viewer"] as const) {
      expect((await call(c[who], "PUT", `/api/visits/${v.id}`, body())).statusCode).toBe(403);
      expect((await call(c[who], "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-05-10", deploymentIds: [ids[0]!] })).statusCode).toBe(403);
      expect((await call(c[who], "PATCH", `/api/deployments/${ids[0]}/schedule`, { nextRetrievalOn: "2026-06-01" })).statusCode).toBe(403);
    }
    expect((await call(c.outsider, "PUT", `/api/visits/${v.id}`, body())).statusCode).toBe(404);
    expect((await call(c.outsider, "PATCH", `/api/deployments/${ids[0]}/schedule`, { nextRetrievalOn: "2026-06-01" })).statusCode).toBe(404);
    // a deployment of another project cannot be put on this project's trip
    const cross = await call(c.admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-05-10", deploymentIds: [w.depB.id] });
    expect(cross.statusCode).toBe(400);
    expect(await prisma.fieldTrip.count()).toBe(1);
    expect(await nextOf(ids[0]!)).toBe("2026-05-01");
    expect((await call("", "GET", `/api/trips/${t.id}`)).statusCode).toBe(401);
  });

  it("adds and removes stations from a trip, once each", async () => {
    const t = await trip("2026-05-10", [ids[0]!]);
    const add = await call(c.admin, "POST", `/api/trips/${t.id}/visits`, { deploymentIds: [ids[1]!, ids[1]!, ids[0]!] });
    expect(add.statusCode).toBe(200);
    expect(add.json().visits).toHaveLength(2);
    const again = await call(c.admin, "POST", `/api/trips/${t.id}/visits`, { deploymentIds: [ids[1]!] });
    expect(again.json().visits).toHaveLength(2);
    const added = add.json().visits.find((x: { deploymentId: string }) => x.deploymentId === ids[1])!;
    expect((await call(c.admin, "DELETE", `/api/visits/${added.id}`)).statusCode).toBe(204);
    const recorded = t.visits[0]!;
    await call(c.admin, "PUT", `/api/visits/${recorded.id}`, body());
    expect((await call(c.admin, "DELETE", `/api/visits/${recorded.id}`)).statusCode).toBe(409);
  });

  it("keeps one failed station from touching the others", async () => {
    const t = await trip();
    const bad = await call(c.admin, "PUT", `/api/visits/${t.visits[0]!.id}`, body({ actualOn: "2026-02-30" }));
    expect(bad.statusCode).toBe(400);
    const ok = await call(c.admin, "PUT", `/api/visits/${t.visits[1]!.id}`, body());
    expect(ok.statusCode).toBe(200);
    const states = (await prisma.fieldVisit.findMany({ where: { tripId: t.id } })).map((v) => v.status).sort();
    expect(states).toEqual(["DONE", "PENDING", "PENDING", "PENDING"]);
  });

  describe("field photos", () => {
    const upload = (cookie: string, visitId: string, data: Buffer, type = "image/png", name = "gate.png") =>
      app.inject({ method: "POST", url: `/api/visits/${visitId}/photos?name=${encodeURIComponent(name)}`, headers: { cookie, "content-type": type }, payload: data });

    it("stores a photo apart from camera media, serves it to members and removes it", async () => {
      const t = await trip("2026-05-10", [ids[0]!]);
      const vid = t.visits[0]!.id;
      const res = await upload(c.admin, vid, PNG);
      expect(res.statusCode).toBe(201);
      const photo = res.json();
      expect(photo.filename).toBe("gate.png");
      expect(await prisma.media.count()).toBe(0);
      const got = await call(c.viewer, "GET", `/api/visit-photos/${photo.id}`);
      expect(got.statusCode).toBe(200);
      expect(got.headers["content-type"]).toBe("image/png");
      expect(got.rawPayload.equals(PNG)).toBe(true);
      expect((await call(c.outsider, "GET", `/api/visit-photos/${photo.id}`)).statusCode).toBe(404);
      expect((await call(c.viewer, "DELETE", `/api/visit-photos/${photo.id}`)).statusCode).toBe(403);
      expect((await call(c.admin, "DELETE", `/api/visit-photos/${photo.id}`)).statusCode).toBe(204);
      expect(await prisma.visitPhoto.count()).toBe(0);
      expect(await readdir(join(root, "visit-photos", vid))).toEqual([]);
    });

    it("refuses other file types, fake images, too many files and non-admins", async () => {
      const t = await trip("2026-05-10", [ids[0]!]);
      const vid = t.visits[0]!.id;
      expect((await upload(c.admin, vid, PNG, "application/pdf")).statusCode).toBe(415);
      expect((await upload(c.admin, vid, Buffer.from("<script>alert(1)</script>"), "image/png")).statusCode).toBe(415);
      expect((await upload(c.editor, vid, PNG)).statusCode).toBe(403);
      expect((await upload(c.outsider, vid, PNG)).statusCode).toBe(404);
      for (let i = 0; i < 10; i++) expect((await upload(c.admin, vid, PNG)).statusCode).toBe(201);
      expect((await upload(c.admin, vid, PNG)).statusCode).toBe(409);
      expect(await prisma.visitPhoto.count()).toBe(10);
    });

    it("refuses an oversize photo", async () => {
      const t = await trip("2026-05-10", [ids[0]!]);
      const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]);
      const res = await upload(c.admin, t.visits[0]!.id, big);
      expect(res.statusCode).toBe(413);
      expect(await prisma.visitPhoto.count()).toBe(0);
    });
  });
});
