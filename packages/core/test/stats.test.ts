import { describe, expect, it } from "vitest";
import { type StatsDeployment, type StatsEvent, UNSPECIFIED, computeStats, rai } from "../src/stats.ts";

const D = (iso: string) => new Date(iso);
const species = new Map([
  ["deer", { name: "山羌", scientificName: "Muntiacus reevesi" }],
  ["boar", { name: "野豬", scientificName: null }],
]);

const dep = (over: Partial<StatsDeployment> = {}): StatsDeployment => ({
  id: "d1",
  cameraName: "cam-1",
  locationName: "A 樣區",
  latitude: 24.1,
  longitude: 121.2,
  timezone: "Asia/Taipei",
  start: D("2026-07-01T00:00:00Z"),
  end: D("2026-07-11T00:00:00Z"), // 10 camera-days
  firstMedia: null,
  lastMedia: null,
  files: 0,
  ...over,
});

/** An event that lasts one minute. */
const ev = (at: string, obs: StatsEvent["observations"], deploymentId = "d1"): StatsEvent => ({
  deploymentId,
  startAt: D(at),
  endAt: new Date(D(at).getTime() + 60_000),
  observations: obs,
});
const animal = (speciesId: string | null, count: number | null = 1) => ({ type: "animal", speciesId, count });
const NOW = D("2026-12-01T00:00:00Z");

describe("independent detections", () => {
  const events = [
    ev("2026-07-02T10:00:00Z", [animal("deer")]),
    ev("2026-07-02T10:10:00Z", [animal("deer")]), // 9 min after the previous one ended: same visit
    ev("2026-07-02T10:50:00Z", [animal("deer")]), // 39 min later: a new visit
  ];

  it("merges events closer than the gap and counts each run once", () => {
    const s = computeStats({ deployments: [dep()], events, species, now: NOW });
    expect(s.species[0]).toMatchObject({ name: "山羌", events: 3, detections: 2 });
    expect(s.summary.detections).toBe(2);
  });

  it("the gap is adjustable", () => {
    expect(computeStats({ deployments: [dep()], events, species, independenceMin: 60, now: NOW }).summary.detections).toBe(1);
    expect(computeStats({ deployments: [dep()], events, species, independenceMin: 5, now: NOW }).summary.detections).toBe(3);
  });

  it("measures from the END of the previous event, so one long visit is one detection", () => {
    const long: StatsEvent = { ...ev("2026-07-02T10:00:00Z", [animal("deer")]), endAt: D("2026-07-02T11:00:00Z") };
    const next = ev("2026-07-02T11:20:00Z", [animal("deer")]); // 80 min after the start, only 20 after the end
    expect(computeStats({ deployments: [dep()], events: [long, next], species, now: NOW }).summary.detections).toBe(1);
  });

  it("species and deployments are independent of each other", () => {
    const mixed = [
      ev("2026-07-02T10:00:00Z", [animal("deer")]),
      ev("2026-07-02T10:05:00Z", [animal("boar")]), // different species at the same minute-ish
      ev("2026-07-02T10:06:00Z", [animal("deer")], "d2"), // same species, other camera
    ];
    const s = computeStats({ deployments: [dep(), dep({ id: "d2", cameraName: "cam-2" })], events: mixed, species, now: NOW });
    expect(s.summary.detections).toBe(3);
  });

  it("an event listing the same species twice counts once, with individuals added up", () => {
    const s = computeStats({
      deployments: [dep()],
      events: [ev("2026-07-02T10:00:00Z", [animal("deer", 2), animal("deer", 1)])],
      species,
      now: NOW,
    });
    expect(s.species[0]).toMatchObject({ events: 1, detections: 1, individuals: 3 });
  });

  it("an unrecorded count counts as one individual", () => {
    const s = computeStats({ deployments: [dep()], events: [ev("2026-07-02T10:00:00Z", [animal("deer", null)])], species, now: NOW });
    expect(s.species[0]!.individuals).toBe(1);
  });
});

describe("effort and RAI", () => {
  const one = [ev("2026-07-02T10:00:00Z", [animal("deer")])];

  it("camera-days from the deployment's start and end; RAI per 100 camera-days", () => {
    const s = computeStats({ deployments: [dep()], events: one, species, now: NOW });
    expect(s.summary.cameraDays).toBe(10);
    expect(s.summary.rai).toBe(10); // 1 detection / 10 days x 100
    expect(s.species[0]!.rai).toBe(10);
    expect(s.deployments[0]).toMatchObject({ cameraDays: 10, detections: 1, rai: 10 });
  });

  it("effort never runs past 'now' for a deployment that is still going", () => {
    const s = computeStats({ deployments: [dep()], events: one, species, now: D("2026-07-06T00:00:00Z") });
    expect(s.summary.cameraDays).toBe(5);
  });

  it("falls back to the first and last file when start or end is not set", () => {
    const d = dep({ start: null, end: null, firstMedia: D("2026-07-02T00:00:00Z"), lastMedia: D("2026-07-04T00:00:00Z") });
    expect(computeStats({ deployments: [d], events: one, species, now: NOW }).summary.cameraDays).toBe(2);
  });

  it("no effort at all gives a null RAI rather than a division by zero", () => {
    const d = dep({ start: null, end: null });
    const s = computeStats({ deployments: [d], events: one, species, now: NOW });
    expect(s.summary.cameraDays).toBe(0);
    expect(s.summary.rai).toBeNull();
    expect(s.species[0]!.rai).toBeNull();
    expect(rai(5, 0)).toBeNull();
  });

  it("sums effort over deployments, and the RAI divides by the total", () => {
    const s = computeStats({
      deployments: [dep(), dep({ id: "d2", cameraName: "cam-2" })],
      events: [...one, ev("2026-07-03T10:00:00Z", [animal("deer")], "d2")],
      species,
      now: NOW,
    });
    expect(s.summary.cameraDays).toBe(20);
    expect(s.summary.rai).toBe(10); // 2 / 20 x 100
  });
});

describe("date range, in each deployment's own timezone", () => {
  // 2026-07-22 15:30Z is 23:30 on the 22nd in Taipei and 11:30 on the 22nd in New York.
  const late = ev("2026-07-22T15:30:00Z", [animal("deer")]);

  it("keeps the event on its local day", () => {
    const base = { deployments: [dep({ end: D("2026-08-01T00:00:00Z") })], events: [late], species, now: NOW };
    expect(computeStats({ ...base, from: "2026-07-22", to: "2026-07-22" }).summary.events).toBe(1);
    expect(computeStats({ ...base, from: "2026-07-23", to: "2026-07-23" }).summary.events).toBe(0);
    expect(computeStats({ ...base, to: "2026-07-21" }).summary.events).toBe(0);
  });

  it("clips effort to the period: 3 to 5 July is 3 camera-days", () => {
    const s = computeStats({ deployments: [dep()], events: [], species, from: "2026-07-03", to: "2026-07-05", now: NOW });
    expect(s.summary.cameraDays).toBe(3);
  });

  it("a period that does not overlap the deployment has no effort", () => {
    const s = computeStats({ deployments: [dep()], events: [], species, from: "2026-09-01", to: "2026-09-30", now: NOW });
    expect(s.summary.cameraDays).toBe(0);
  });
});

describe("time of day and months", () => {
  it("bins by local hour: 15:30Z is hour 23 in Taipei, 11 in New York", () => {
    const events = [ev("2026-07-22T15:30:00Z", [animal("deer")]), ev("2026-07-22T15:30:00Z", [animal("deer")], "ny")];
    const ny = dep({ id: "ny", cameraName: "cam-ny", timezone: "America/New_York" });
    const s = computeStats({ deployments: [dep(), ny], events, species, now: NOW });
    expect(s.hourly[23]).toBe(1);
    expect(s.hourly[11]).toBe(1);
    expect(s.hourly.reduce((a, b) => a + b, 0)).toBe(2);
    expect(s.species[0]!.hourly[23]).toBe(1);
    expect(s.hourly).toHaveLength(24);
  });

  it("monthly counts include the empty months in between", () => {
    const d = dep({ end: D("2026-12-01T00:00:00Z") });
    const s = computeStats({
      deployments: [d],
      events: [ev("2026-07-10T01:00:00Z", [animal("deer")]), ev("2026-09-10T01:00:00Z", [animal("deer")]), ev("2026-09-20T01:00:00Z", [animal("deer")])],
      species,
      now: NOW,
    });
    expect(s.monthly).toEqual([
      { month: "2026-07", detections: 1 },
      { month: "2026-08", detections: 0 },
      { month: "2026-09", detections: 2 },
    ]);
  });

  it("a month boundary is decided in local time: 31 July 16:30Z is already 1 August in Taipei", () => {
    const s = computeStats({ deployments: [dep({ end: D("2026-12-01T00:00:00Z") })], events: [ev("2026-07-31T16:30:00Z", [animal("deer")])], species, now: NOW });
    expect(s.monthly).toEqual([{ month: "2026-08", detections: 1 }]);
  });

  it("year rollover", () => {
    const d = dep({ end: new Date("2027-06-01T00:00:00Z") });
    const s = computeStats({ deployments: [d], events: [ev("2026-12-10T01:00:00Z", [animal("deer")]), ev("2027-02-10T01:00:00Z", [animal("deer")])], species, now: D("2027-06-01T00:00:00Z") });
    expect(s.monthly.map((m) => m.month)).toEqual(["2026-12", "2027-01", "2027-02"]);
  });
});

describe("event classification and species table", () => {
  it("counts tagged, untagged, people, vehicles and empty shots", () => {
    const s = computeStats({
      deployments: [dep()],
      events: [
        ev("2026-07-02T01:00:00Z", [animal("deer")]),
        ev("2026-07-02T02:00:00Z", [{ type: "human", speciesId: null, count: 1 }]),
        ev("2026-07-02T03:00:00Z", [{ type: "vehicle", speciesId: null, count: null }]),
        ev("2026-07-02T04:00:00Z", [{ type: "blank", speciesId: null, count: null }]),
        ev("2026-07-02T05:00:00Z", [{ type: "unclassified", speciesId: null, count: null }]),
        ev("2026-07-02T06:00:00Z", []),
      ],
      species,
      now: NOW,
    });
    expect(s.summary).toMatchObject({ events: 6, taggedEvents: 4, untaggedEvents: 2, humanEvents: 1, vehicleEvents: 1, blankEvents: 1, detections: 1 });
  });

  it("people, vehicles and empty shots are not species", () => {
    const s = computeStats({ deployments: [dep()], events: [ev("2026-07-02T02:00:00Z", [{ type: "human", speciesId: null, count: 1 }])], species, now: NOW });
    expect(s.species).toEqual([]);
    expect(s.summary.speciesCount).toBe(0);
  });

  it("animals without a species get their own row, but do not count towards the species total", () => {
    const s = computeStats({ deployments: [dep()], events: [ev("2026-07-02T02:00:00Z", [animal(null)]), ev("2026-07-03T02:00:00Z", [animal("deer")])], species, now: NOW });
    expect(s.species.map((x) => x.name).sort()).toEqual(["山羌", "（未指定物種）"].sort());
    expect(s.species.find((x) => x.speciesId === null)).toBeDefined();
    expect(s.summary.speciesCount).toBe(1);
    expect(UNSPECIFIED).toBe("__unspecified__");
  });

  it("sorts species by detections, with first/last seen and the number of deployments", () => {
    const d2 = dep({ id: "d2", cameraName: "cam-2", locationName: null });
    const s = computeStats({
      deployments: [dep(), d2],
      events: [
        ev("2026-07-02T01:00:00Z", [animal("boar")]),
        ev("2026-07-03T01:00:00Z", [animal("deer")]),
        ev("2026-07-05T01:00:00Z", [animal("deer")], "d2"),
        ev("2026-07-08T01:00:00Z", [animal("deer")]),
      ],
      species,
      now: NOW,
    });
    expect(s.species.map((x) => [x.name, x.detections])).toEqual([["山羌", 3], ["野豬", 1]]);
    const deer = s.species[0]!;
    expect(deer.deployments).toBe(2);
    expect(deer.firstSeen.toISOString()).toBe("2026-07-03T01:00:00.000Z");
    expect(deer.lastSeen.toISOString()).toBe("2026-07-08T01:00:00.000Z");
    expect(deer.scientificName).toBe("Muntiacus reevesi");
  });

  it("per deployment: richness, detections and the top three species", () => {
    const sp = new Map([...species, ["a", { name: "A", scientificName: null }], ["b", { name: "B", scientificName: null }]]);
    // distinct counts: ties would fall back to locale-dependent name order, which is not what is under test
    const s = computeStats({
      deployments: [dep(), dep({ id: "empty", cameraName: "cam-e" })],
      events: [
        ev("2026-07-02T01:00:00Z", [animal("deer")]),
        ev("2026-07-03T01:00:00Z", [animal("deer")]),
        ev("2026-07-04T01:00:00Z", [animal("deer")]),
        ev("2026-07-05T01:00:00Z", [animal("a")]),
        ev("2026-07-06T01:00:00Z", [animal("a")]),
        ev("2026-07-07T01:00:00Z", [animal("boar")]),
        ev("2026-07-08T01:00:00Z", [animal("b")]),
      ],
      species: sp,
      now: NOW,
    });
    const d = s.deployments.find((x) => x.id === "d1")!;
    expect(d).toMatchObject({ speciesCount: 4, detections: 7, events: 7 });
    expect(d.top).toHaveLength(3); // only the top three
    expect(d.top.slice(0, 2)).toEqual([{ name: "山羌", detections: 3 }, { name: "A", detections: 2 }]);
    expect(d.top[2]!.detections).toBe(1);
    expect(s.deployments.find((x) => x.id === "empty")).toMatchObject({ detections: 0, speciesCount: 0, top: [], rai: 0 });
  });

  it("a species that was deleted still shows up, labelled as such", () => {
    const s = computeStats({ deployments: [dep()], events: [ev("2026-07-02T01:00:00Z", [animal("gone")])], species, now: NOW });
    expect(s.species[0]!.name).toBe("（已刪除的物種）");
  });

  it("ignores events of deployments that are not part of the request", () => {
    const s = computeStats({ deployments: [dep()], events: [ev("2026-07-02T01:00:00Z", [animal("deer")], "elsewhere")], species, now: NOW });
    expect(s.summary.events).toBe(0);
  });

  it("is happy with nothing at all", () => {
    const s = computeStats({ deployments: [], events: [], species, now: NOW });
    expect(s.summary).toMatchObject({ deployments: 0, cameraDays: 0, events: 0, detections: 0, rai: null });
    expect(s.monthly).toEqual([]);
    expect(s.hourly).toEqual(new Array(24).fill(0));
  });
});

describe("accumulation, OI and effort", () => {
  it("accumulationCurve is deterministic, monotone and ends at the species total", async () => {
    const { accumulationCurve } = await import("../src/stats.ts");
    const sets = [["a", "b"], ["b"], ["c"], []];
    const c1 = accumulationCurve(sets);
    expect(c1).toEqual(accumulationCurve(sets));
    expect(c1).toHaveLength(4);
    expect(c1[3]).toMatchObject({ samples: 4, mean: 3, min: 3, max: 3 });
    for (let i = 1; i < c1.length; i++) expect(c1[i]!.mean).toBeGreaterThanOrEqual(c1[i - 1]!.mean);
    expect(c1[0]!.max).toBeLessThanOrEqual(2);
    expect(accumulationCurve([])).toEqual([]);
  });

  it("OI is detections per 1000 camera-hours; abundance() picks the metric", async () => {
    const { oi, abundance } = await import("../src/stats.ts");
    expect(oi(24, 10)).toBe(100); // 24 / 240 h * 1000
    expect(oi(5, 0)).toBeNull();
    expect(abundance("RAI", 5, 10)).toBe(50);
    expect(abundance("OI", 24, 10)).toBe(100);
  });
});

describe("effort window and monthly trend", () => {
  it("leaves the breaks between cards out", () => {
    const periods = [
      { from: D("2026-07-01T00:00:00Z"), to: D("2026-07-03T00:00:00Z") },
      { from: D("2026-07-06T00:00:00Z"), to: D("2026-07-09T00:00:00Z") },
    ];
    const s = computeStats({ deployments: [dep({ periods })], events: [], species, now: NOW });
    expect(s.summary.cameraDays).toBe(5);
    expect(s.deployments[0]!.effortPeriods).toEqual(periods);
    expect(s.trend!.cameraDays).toEqual([5]);
  });

  it("reports each deployment's working window, clipped to the period", () => {
    const s = computeStats({ deployments: [dep()], events: [], species, from: "2026-07-05", now: NOW });
    expect(s.deployments[0]!.effortFrom!.toISOString()).toBe("2026-07-04T16:00:00.000Z"); // 07-05 00:00 in Taipei
    expect(s.deployments[0]!.effortTo!.toISOString()).toBe("2026-07-11T00:00:00.000Z");
    expect(computeStats({ deployments: [dep({ start: null, end: null })], events: [], species, now: NOW }).deployments[0]!.effortFrom).toBeNull();
  });

  it("splits camera-days over the months and lines species up with them", () => {
    const d = dep({ start: D("2026-06-28T16:00:00Z"), end: D("2026-07-04T16:00:00Z") }); // 06-29 .. 07-05 Taipei: 2 days June, 4 days July
    const events = [ev("2026-07-02T02:00:00Z", [animal("deer")]), ev("2026-06-30T02:00:00Z", [animal("deer")]), ev("2026-07-03T02:00:00Z", [animal("boar")])];
    const t = computeStats({ deployments: [d], events, species, now: NOW }).trend!;
    expect(t.months).toEqual(["2026-06", "2026-07"]);
    expect(t.cameraDays).toEqual([2, 4]);
    expect(t.species.find((x) => x.name === "山羌")!.detections).toEqual([1, 1]);
    expect(t.species.find((x) => x.name === "野豬")!.detections).toEqual([0, 1]);
  });

  it("accumulation counts named species per deployment", () => {
    const s = computeStats({
      deployments: [dep(), dep({ id: "d2" })],
      events: [ev("2026-07-02T10:00:00Z", [animal("deer")]), ev("2026-07-02T10:00:00Z", [animal("boar")], "d2")],
      species,
      now: NOW,
    });
    expect(s.accumulation).toEqual([
      { samples: 1, mean: 1, min: 1, max: 1 },
      { samples: 2, mean: 2, min: 2, max: 2 },
    ]);
  });
});
