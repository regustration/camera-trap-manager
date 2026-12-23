import { describe, expect, it } from "vitest";
import type { OverviewProject, OverviewStation } from "@/api";
import { alertsOf, byUrgency, dueText, fmtDay, sortProjects } from "@/lib/project/overview";

const station = (state: OverviewStation["state"], nextRetrievalOn: string | null = null): OverviewStation => ({
  id: state + nextRetrievalOn,
  cameraName: "cam",
  locationName: null,
  lastRetrievedOn: null,
  nextRetrievalOn,
  today: "2026-12-23",
  state,
});
const project = (name: string, untaggedEventCount: number, stations: OverviewStation[]) =>
  ({ name, untaggedEventCount, stations, leadDays: 7 }) as OverviewProject;

describe("overview cards", () => {
  it("words the collection date from the deployment's own today", () => {
    expect(dueText(station("overdue", "2026-12-20"))).toBe("逾期 3 天");
    expect(dueText(station("today", "2026-12-23"))).toBe("今天回收");
    expect(dueText(station("upcoming", "2026-12-30"))).toBe("剩 7 天");
    expect(dueText(station("unscheduled"))).toBe("未排程");
    expect(dueText(station("stopped", "2026-12-20"))).toBe("已停止");
    expect(fmtDay("2026-12-03", "2026-12-23")).toBe("12/03");
    expect(fmtDay("2027-01-23", "2026-12-23")).toBe("2027/01/23");
    expect(fmtDay(null, "2026-12-23")).toBe("—");
  });

  it("warns for overdue and due-within-a-week deployments, never for stopped ones", () => {
    const a = alertsOf(project("a", 0, [station("overdue"), station("today"), station("upcoming"), station("stopped")]));
    expect(a).toMatchObject({ level: "danger", overdue: 1, soon: 2 });
    expect(a.text).toBe("1 處逾期未回收・2 處 7 天內到期");
    expect(alertsOf(project("b", 0, [station("later"), station("stopped")]))).toMatchObject({ level: "none", text: "" });
  });

  it("puts the most urgent deployments and projects first", () => {
    const list = [station("later", "2027-02-01"), station("unscheduled"), station("later", "2027-01-01"), station("overdue")];
    expect(byUrgency(list).map((s) => s.state + (s.nextRetrievalOn ?? ""))).toEqual([
      "overdue",
      "later2027-01-01",
      "later2027-02-01",
      "unscheduled",
    ]);
    const sorted = sortProjects([
      project("quiet", 0, []),
      project("busy", 9, []),
      project("soon", 0, [station("upcoming")]),
      project("late", 0, [station("overdue")]),
    ]);
    expect(sorted.map((p) => p.name)).toEqual(["late", "soon", "busy", "quiet"]);
  });
});
