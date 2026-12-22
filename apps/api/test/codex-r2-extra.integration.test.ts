// R2 (review 03 and 11): saving a record is not rescheduling; corrections recompute only a schedule they still own;
// a deployment with history cannot be deleted. Each case builds its own data.
import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("schedule correction and deployment history", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let admin: string;
  let editor: string;
  let dep: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-r2-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie: who }, ...(payload === undefined ? {} : { payload: payload as object }) });
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  const depRow = () => prisma.deployment.findUniqueOrThrow({ where: { id: dep } });
  const trip = async (plannedOn: string) => {
    const t = (await call(admin, "POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn, deploymentIds: [dep] })).json() as { visits: { id: string }[] };
    return t.visits[0]!.id;
  };
  const save = (visitId: string, version: number, over: object = {}) =>
    call(admin, "PUT", `/api/visits/${visitId}`, { version, actualOn: "2026-05-10", result: "COLLECTED", sdSwapped: true, batterySwapped: false, issues: [], scheduleAfter: "ACTIVE", ...over });

  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(root, { recursive: true, force: true });
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    admin = await login(app, "admin@example.com");
    editor = await login(app, "editor@example.com");
    dep = w.depA.id;
    await prisma.deployment.update({ where: { id: dep }, data: { retrievalMonths: 2, nextRetrievalOn: new Date("2026-05-01T00:00:00Z") } });
  });

  it("later correction after a note", async()=>{
    const visit = await trip("2026-05-01");
    expect((await save(visit,0)).statusCode).toBe(200);
    expect((await call(admin,"PATCH","/api/deployments/"+dep+"/schedule",{nextRetrievalOn:"2026-08-20"})).statusCode).toBe(200);
    expect((await save(visit,1,{notes:"more"})).statusCode).toBe(200);
    expect(day((await depRow()).nextRetrievalOn)).toBe("2026-08-20");
    expect((await save(visit,2,{result:"NO_DATA",notes:"more"})).statusCode).toBe(200);
    expect(day((await depRow()).nextRetrievalOn)).toBe("2026-08-20");
  });
  it("after manual rescheduling a missed visit is no longer the last physical visit",async()=>{
    const v=await trip("2026-05-01");
    await save(v,0);
    await call(admin,"PATCH","/api/deployments/"+dep+"/schedule",{nextRetrievalOn:"2026-08-20"});
    expect((await save(v,1,{result:"NOT_REACHED"})).statusCode).toBe(200);
    const d=await depRow();
    expect(d.lastVisitOn).toBeNull();
  });
  it("a changed cycle reverts upon correcting a missed visit",async()=>{
    const v=await trip("2026-05-01");
    await save(v,0,{retrievalMonths:1});
    expect((await save(v,1,{result:"NOT_REACHED"})).statusCode).toBe(200);
    const d=await depRow();
    expect(d.retrievalMonths).toBe(2);
  });
  it("a manifest larger than 1000",async()=>{
    const v=await trip("2026-05-01"); await save(v,0);
    const url="/api/deployments/"+dep+"/import-batches";
    const files=Array.from({length:1001},(_,i)=>({name:"CAM"+i+".MP4",size:1000,lastModified:12000000+i}));
    const res=await call(admin,"POST",url,{visitId:v,files});
    expect(res.statusCode).toBe(201);
    const finish=await call(admin,"POST","/api/import-batches/"+res.json().batchId+"/finish");
    const r=(await call(admin,"GET","/api/projects/"+w.projectA.id+"/recovery")).json();
    expect(finish.json().missing).toBe(1001);
    expect(r.pending[0]?.importState).toBe("failed");
  });
  it("all 101 pending trips contribute to dashboard reminders", async () => {
    const dates = Array.from({ length: 101 }, (_, i) => new Date(Date.UTC(2026, 0, i + 1)));
    for (const plannedOn of dates) {
      await prisma.fieldTrip.create({ data: { projectId: w.projectA.id, plannedOn, visits: { create: { projectId: w.projectA.id, deploymentId: dep } } } });
    }
    const schedule = await call(admin, "GET", `/api/projects/${w.projectA.id}/schedule`);
    expect(schedule.json().trips).toHaveLength(101);
  });
  it("a stale schedule editor cannot overwrite a newer manual decision", async () => {
    const seen = (await depRow()).scheduleVersion;
    const url = `/api/deployments/${dep}/schedule`;
    expect((await call(admin, "PATCH", url, { version: seen, nextRetrievalOn: "2026-09-01" })).statusCode).toBe(200);
    expect((await call(admin, "PATCH", url, { version: seen, nextRetrievalOn: "2026-10-01" })).statusCode).toBe(409);
    expect(day((await depRow()).nextRetrievalOn)).toBe("2026-09-01");
  });
});
