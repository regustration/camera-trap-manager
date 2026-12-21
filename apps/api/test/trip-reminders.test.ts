import { describe, expect, it } from "vitest";
import { tripReminders, type TripForReminder } from "../src/trip-reminders.ts";

const trip = (id: string, day: string, visits: Array<[string, string, string?]>): TripForReminder => ({
  id,
  plannedOn: new Date(`${day}T00:00:00Z`),
  visits: visits.map(([status, camera, timezone]) => ({ status, deployment: { timezone: timezone ?? "Asia/Taipei", camera: { name: camera } } })),
});
const states = (now: string, trips: TripForReminder[], lead = 7) => tripReminders(trips, lead, new Date(now)).map((r) => `${r.id}:${r.state}`);

describe("trip reminders (fixed clock)", () => {
  // 2026-05-09 16:30 UTC is 00:30 on 5/10 in Taipei
  const NOW = "2026-05-09T16:30:00Z";

  it("counts the day in the station's own zone: 00:30 in Taipei is already the 10th", () => {
    expect(states(NOW, [trip("t10", "2026-05-10", [["PENDING", "A01"]])])).toEqual(["t10:today"]); // not "upcoming" as a UTC cut would say
    expect(states(NOW, [trip("t10", "2026-05-10", [["PENDING", "A01", "America/Los_Angeles"]])])).toEqual(["t10:upcoming"]); // still the 9th there
  });

  it("tomorrow's outing for a station that had no schedule is listed", () => {
    expect(states(NOW, [trip("tmr", "2026-05-11", [["PENDING", "A03"]])])).toEqual(["tmr:upcoming"]);
  });

  it("overdue, today, 7 days ahead, 8 days ahead, and a different reminder lead", () => {
    const set = [
      trip("past", "2026-05-09", [["PENDING", "A01"]]),
      trip("now", "2026-05-10", [["PENDING", "A01"]]),
      trip("d7", "2026-05-17", [["PENDING", "A01"]]),
      trip("d8", "2026-05-18", [["PENDING", "A01"]]),
    ];
    expect(states(NOW, set)).toEqual(["past:overdue", "now:today", "d7:upcoming", "d8:later"]);
    expect(states(NOW, set, 2)).toEqual(["past:overdue", "now:today", "d7:later", "d8:later"]);
  });

  it("a finished outing has no reminder, and one with a station left shows only what is left", () => {
    const done = trip("done", "2026-05-10", [["DONE", "A01"], ["DONE", "A02"]]);
    const part = trip("part", "2026-05-10", [["DONE", "A01"], ["PENDING", "A02"], ["PENDING", "A03"]]);
    expect(tripReminders([done], 7, new Date(NOW))).toEqual([]);
    expect(tripReminders([part], 7, new Date(NOW))[0]).toMatchObject({ pending: 2, total: 3, stations: ["A02", "A03"] });
  });

  it("says when an outing mixes zones, and which zone the day was counted in", () => {
    const [r] = tripReminders([trip("m", "2026-05-10", [["PENDING", "A01", "Asia/Taipei"], ["PENDING", "B01", "America/Los_Angeles"]])], 7, new Date(NOW));
    expect(r).toMatchObject({ mixedZones: true, timezone: "Asia/Taipei", today: "2026-05-10" });
  });

  it("is ordered by day, then id", () => {
    const r = tripReminders([trip("b", "2026-05-12", [["PENDING", "A"]]), trip("a2", "2026-05-11", [["PENDING", "A"]]), trip("a1", "2026-05-11", [["PENDING", "A"]])], 7, new Date(NOW));
    expect(r.map((x) => x.id)).toEqual(["a1", "a2", "b"]);
  });
});
