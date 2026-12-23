import { describe, expect, it } from "vitest";
import { buildPath, parsePath, type RouteState } from "@/lib/routes";

const base: RouteState = { page: "overview", projectId: "", deploymentId: "", batchId: null, eventId: null, filter: null };

describe("routes", () => {
  it("builds the address of each kind of page", () => {
    expect(buildPath(base)).toBe("/");
    expect(buildPath({ ...base, page: "stats", projectId: "p1", deploymentId: "d1" })).toBe("/p/p1/stats");
    expect(buildPath({ ...base, page: "files", projectId: "p1", deploymentId: "d1" })).toBe("/p/p1/d/d1/files");
    // a deployment page without a deployment falls back to the project
    expect(buildPath({ ...base, page: "events", projectId: "p1" })).toBe("/p/p1/events");
    // no project: home
    expect(buildPath({ ...base, page: "dashboard" })).toBe("/");
  });

  it("keeps batch, event and filter in the query", () => {
    const s = { ...base, projectId: "p1", deploymentId: "d1" };
    expect(buildPath({ ...s, page: "events", batchId: "b1", eventId: "e1" })).toBe("/p/p1/d/d1/events?batch=b1&event=e1");
    expect(buildPath({ ...s, page: "events", batchId: "" })).toBe("/p/p1/d/d1/events?batch=all");
    expect(buildPath({ ...s, page: "files", filter: "SUSPECT" })).toBe("/p/p1/d/d1/files?filter=SUSPECT");
    expect(buildPath({ ...s, page: "files", filter: "ALL" })).toBe("/p/p1/d/d1/files");
    // an event only belongs to the events page
    expect(buildPath({ ...s, page: "files", eventId: "e1" })).toBe("/p/p1/d/d1/files");
  });

  it("reads an address back into the same state", () => {
    const s: RouteState = { page: "events", projectId: "p 1", deploymentId: "d1", batchId: "", eventId: "e1", filter: null };
    expect(parsePath(buildPath(s))).toEqual(s);
    const f: RouteState = { page: "files", projectId: "p1", deploymentId: "d1", batchId: "b1", eventId: null, filter: "CORRECTED" };
    expect(parsePath(buildPath(f))).toEqual(f);
    expect(parsePath("/p/p1/search")).toMatchObject({ page: "search", projectId: "p1", deploymentId: "" });
    expect(buildPath({ page: "search", projectId: "p1", deploymentId: "", batchId: null, eventId: null, filter: null })).toBe("/p/p1/media");
    expect(parsePath("/p/p1/media")).toMatchObject({ page: "search", projectId: "p1", deploymentId: "" });
    expect(parsePath("/p/p1")).toMatchObject({ page: "dashboard", projectId: "p1" });
  });

  it("sends an unknown address to the home page", () => {
    expect(parsePath("/nope")).toMatchObject({ page: "overview", projectId: "" });
    // the old settings pages are dialogs now
    expect(parsePath("/settings")).toMatchObject({ page: "overview" });
    expect(parsePath("/p/p1/species")).toMatchObject({ page: "overview", projectId: "" });
    expect(parsePath("/p/p1/d/d1/bogus")).toMatchObject({ page: "overview", projectId: "", deploymentId: "" });
  });
});
