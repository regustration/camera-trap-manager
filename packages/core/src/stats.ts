// Project statistics, computed from plain data (no database) so the rules are testable.
//
// Terms (standard in camera-trap work):
//   camera-days          trapping effort: how long each camera was out, summed over deployments
//   independent detection  records of one species at one deployment are merged while they follow each other
//                        within `independenceMin` minutes (default 30); each merged run counts once
//   RAI                  relative abundance index = independent detections per 100 camera-days
// The 60-second "events" of this app are NOT independent detections: a deer standing in front of the camera for
// ten minutes makes many events. Counting events as abundance would overstate every species that lingers.
import type { ProtectedLevel, SpeciesGroup, SpeciesMarked } from "./species-marks.ts";
import { wallFromInstant, wallToUtc } from "./time.ts";

export interface StatsDeployment {
  id: string;
  cameraName: string;
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  start: Date | null;
  end: Date | null;
  /** The stretches each card was out; given only when a start day was recorded, so breaks are not counted. */
  periods?: Array<{ from: Date; to: Date }>;
  /** Fallbacks for effort when the deployment has no start / end set. */
  firstMedia: Date | null;
  lastMedia: Date | null;
  /** Files in the period (already filtered by the caller). */
  files: number;
}

export interface StatsEvent {
  deploymentId: string;
  startAt: Date;
  endAt: Date;
  observations: Array<{ type: string; speciesId: string | null; count: number | null }>;
}

export interface StatsInput {
  deployments: readonly StatsDeployment[];
  events: readonly StatsEvent[];
  species: ReadonlyMap<string, { name: string; scientificName: string | null } & SpeciesMarked>;
  /** Calendar days in each deployment's own timezone, inclusive. */
  from?: string;
  to?: string;
  independenceMin?: number;
  /** Effort never counts time after "now" (a deployment whose planned end is still ahead). */
  now?: Date;
}

export interface SpeciesStat {
  /** null = animal records with no species chosen yet. */
  speciesId: string | null;
  name: string;
  scientificName: string | null;
  /** Alien (non-native) species. Missing in snapshots saved before the mark existed: read it as `=== true`. */
  alien?: boolean;
  /** Class and conservation level from the reference list. Missing in older snapshots. */
  group?: SpeciesGroup;
  protectedLevel?: ProtectedLevel | null;
  /** 60-second events that contain this species. */
  events: number;
  /** Independent detections. */
  detections: number;
  /** Sum of recorded counts (an unrecorded count is taken as 1: a lower bound). */
  individuals: number;
  /** Deployments where it was detected. */
  deployments: number;
  firstSeen: Date;
  lastSeen: Date;
  rai: number | null;
  /** Independent detections by local hour of day (24 bins). */
  hourly: number[];
}

export interface DeploymentStat {
  id: string;
  cameraName: string;
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  cameraDays: number;
  files: number;
  events: number;
  detections: number;
  speciesCount: number;
  rai: number | null;
  top: Array<{ name: string; detections: number }>;
  /** The period this camera counts as working (after clipping to the period and to now); null = no effort. */
  effortFrom: Date | null;
  effortTo: Date | null;
  /** The working stretches between effortFrom and effortTo. Absent in older reports: one unbroken stretch. */
  effortPeriods?: Array<{ from: Date; to: Date }>;
}

/** Species found as samples (deployments) are added: mean and range over random orderings. */
export interface AccumulationPoint {
  samples: number;
  mean: number;
  min: number;
  max: number;
}

/** Per-month series for the trend chart; every array is aligned with `months`. */
export interface TrendStats {
  months: string[];
  cameraDays: number[];
  species: Array<{ speciesId: string | null; name: string; detections: number[] }>;
}

/**
 * Independent detections broken down far enough to redraw a chart for chosen species and sites. Indexes point into
 * ProjectStats.species and .deployments, so it holds no ids, names or coordinates.
 */
export interface StatsCube {
  months: string[];
  /** Camera-days per deployment and month. */
  effort: number[][];
  /** [species, deployment, month, local hour, detections] */
  rows: Array<[number, number, number, number, number]>;
}

export interface ProjectStats {
  independenceMin: number;
  summary: {
    deployments: number;
    cameraDays: number;
    files: number;
    events: number;
    taggedEvents: number;
    untaggedEvents: number;
    humanEvents: number;
    vehicleEvents: number;
    blankEvents: number;
    speciesCount: number;
    detections: number;
    rai: number | null;
  };
  species: SpeciesStat[];
  deployments: DeploymentStat[];
  /** All species together, independent detections by local hour. */
  hourly: number[];
  /** Independent detections per local month ("2026-07"), months with none in between are included. */
  monthly: Array<{ month: string; detections: number }>;
  /** Species accumulation over deployments (named species only). Absent in reports made before it existed. */
  accumulation?: AccumulationPoint[];
  /** Top species per month with the effort of that month. Absent in older reports. */
  trend?: TrendStats;
  /** Absent in older reports: the reader then cannot choose a site or a month breakdown. */
  cube?: StatsCube;
}

const DAY_MS = 86_400_000;
export const UNSPECIFIED = "__unspecified__";
export const DEFAULT_INDEPENDENCE_MIN = 30;

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
const dayStart = (d: string, tz: string) => wallToUtc(new Date(`${d}T00:00:00Z`), tz);
const round1 = (n: number) => Math.round(n * 10) / 10;
const monthKey = (wall: Date) => wall.toISOString().slice(0, 7);

/** "2026-07" -> "2026-08". */
function nextMonth(m: string): string {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
}

/** Detections per 100 camera-days; null when there was no effort to divide by. */
export const rai = (detections: number, cameraDays: number): number | null =>
  cameraDays > 0 ? round1((detections / cameraDays) * 100) : null;

/** Independent detections per 1000 camera-hours: the "出現指數" (OI) of Taiwanese camera-trap reports. */
export const oi = (detections: number, cameraDays: number): number | null =>
  cameraDays > 0 ? round1((detections / (cameraDays * 24)) * 1000) : null;

export type AbundanceMetric = "RAI" | "OI";
/** The chosen abundance index of `detections` over `cameraDays`. */
export const abundance = (metric: AbundanceMetric, detections: number, cameraDays: number): number | null =>
  metric === "OI" ? oi(detections, cameraDays) : rai(detections, cameraDays);
export const METRIC_LABEL: Record<AbundanceMetric, { short: string; unit: string }> = {
  RAI: { short: "RAI", unit: "次/100台日" },
  OI: { short: "OI", unit: "次/1000小時" },
};

/** Small seeded generator: the same input always gives the same curve (a report must not change between views). */
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sample-based accumulation: `sets[i]` = species found at sample i. Mean and range over 100 random orderings. */
export function accumulationCurve(sets: ReadonlyArray<readonly string[]>, permutations = 100): AccumulationPoint[] {
  const n = sets.length;
  if (n === 0) return [];
  const rand = mulberry32(n * 7919 + sets.reduce((s, x) => s + x.length, 0));
  const sum = new Array<number>(n).fill(0);
  const lo = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
  const hi = new Array<number>(n).fill(0);
  const order = sets.map((_, i) => i);
  for (let p = 0; p < permutations; p++) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    const seen = new Set<string>();
    order.forEach((idx, k) => {
      for (const sp of sets[idx]!) seen.add(sp);
      sum[k]! += seen.size;
      lo[k] = Math.min(lo[k]!, seen.size);
      hi[k] = Math.max(hi[k]!, seen.size);
    });
  }
  return sum.map((v, k) => ({ samples: k + 1, mean: round1(v / permutations), min: lo[k]!, max: hi[k]! }));
}

export function computeStats(input: StatsInput): ProjectStats {
  const gapMs = Math.max(1, input.independenceMin ?? DEFAULT_INDEPENDENCE_MIN) * 60_000;
  const now = input.now ?? new Date();
  const byDep = new Map(input.deployments.map((d) => [d.id, d]));

  const inRange = (e: StatsEvent): boolean => {
    const d = byDep.get(e.deploymentId);
    if (!d) return false;
    if (input.from && e.startAt < dayStart(input.from, d.timezone)) return false;
    if (input.to && e.startAt >= dayStart(nextDay(input.to), d.timezone)) return false;
    return true;
  };
  const events = input.events.filter(inRange);

  // --- effort
  const clip = (d: StatsDeployment, from: Date, to: Date): { from: Date; to: Date } | null => {
    if (to > now) to = now;
    if (input.from) {
      const s = dayStart(input.from, d.timezone);
      if (s > from) from = s;
    }
    if (input.to) {
      const e = dayStart(nextDay(input.to), d.timezone);
      if (e < to) to = e;
    }
    return to > from ? { from, to } : null;
  };
  /** The stretches a camera worked, in order and not overlapping. */
  const effortOf = (d: StatsDeployment): Array<{ from: Date; to: Date }> => {
    const from = d.start ?? d.firstMedia;
    const to = d.end ?? d.lastMedia;
    let raw: Array<{ from: Date; to: Date }> = from && to ? [{ from, to }] : [];
    if (d.periods?.length) {
      // the deployment's own start / end still bound what its cards say
      raw = d.periods.map((p) => ({ from: d.start && d.start > p.from ? d.start : p.from, to: d.end && d.end < p.to ? d.end : p.to }));
    }
    const merged: Array<{ from: Date; to: Date }> = [];
    for (const p of raw.sort((a, b) => a.from.getTime() - b.from.getTime())) {
      const c = clip(d, p.from, p.to);
      if (!c) continue;
      const last = merged[merged.length - 1];
      if (last && c.from <= last.to) {
        if (c.to > last.to) last.to = c.to;
      } else merged.push({ ...c });
    }
    return merged;
  };
  const efforts = new Map(input.deployments.map((d) => [d.id, effortOf(d)]));
  const days = new Map(input.deployments.map((d) => [d.id, efforts.get(d.id)!.reduce((a, p) => a + (p.to.getTime() - p.from.getTime()) / DAY_MS, 0)] as const));
  const totalDays = [...days.values()].reduce((a, b) => a + b, 0);

  // --- event classification
  let tagged = 0;
  let human = 0;
  let vehicle = 0;
  let blank = 0;
  for (const e of events) {
    const types = new Set(e.observations.map((o) => o.type));
    if ([...types].some((t) => t !== "unclassified")) tagged++;
    if (types.has("human")) human++;
    if (types.has("vehicle")) vehicle++;
    if (types.has("blank")) blank++;
  }

  // --- per (species, deployment): the events that contain it, in time order
  interface Rec {
    startAt: Date;
    endAt: Date;
    individuals: number;
  }
  const recs = new Map<string, { depId: string; speciesId: string; list: Rec[] }>();
  for (const e of events) {
    const perSpecies = new Map<string, number>();
    for (const o of e.observations) {
      if (o.type !== "animal") continue;
      const sid = o.speciesId ?? UNSPECIFIED;
      perSpecies.set(sid, (perSpecies.get(sid) ?? 0) + (o.count && o.count > 0 ? o.count : 1));
    }
    for (const [sid, individuals] of perSpecies) {
      const key = `${e.deploymentId}\u0000${sid}`;
      const bucket = recs.get(key) ?? { depId: e.deploymentId, speciesId: sid, list: [] };
      bucket.list.push({ startAt: e.startAt, endAt: e.endAt, individuals });
      recs.set(key, bucket);
    }
  }

  interface Det {
    depId: string;
    speciesId: string;
    at: Date;
  }
  const detections: Det[] = [];
  const speciesAcc = new Map<string, { events: number; individuals: number; first: Date; last: Date; deps: Set<string> }>();
  for (const { depId, speciesId, list } of recs.values()) {
    list.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    let prevEnd = Number.NEGATIVE_INFINITY;
    for (const r of list) {
      if (r.startAt.getTime() - prevEnd > gapMs) detections.push({ depId, speciesId, at: r.startAt });
      prevEnd = Math.max(prevEnd, r.endAt.getTime());
    }
    const acc = speciesAcc.get(speciesId) ?? { events: 0, individuals: 0, first: list[0]!.startAt, last: list[0]!.startAt, deps: new Set() };
    acc.events += list.length;
    acc.individuals += list.reduce((s, r) => s + r.individuals, 0);
    acc.deps.add(depId);
    if (list[0]!.startAt < acc.first) acc.first = list[0]!.startAt;
    const lastStart = list[list.length - 1]!.startAt;
    if (lastStart > acc.last) acc.last = lastStart;
    speciesAcc.set(speciesId, acc);
  }

  const hourly = new Array<number>(24).fill(0);
  const speciesHourly = new Map<string, number[]>();
  const monthCounts = new Map<string, number>();
  const detPerSpecies = new Map<string, number>();
  const detPerDep = new Map<string, number>();
  const speciesPerDep = new Map<string, Map<string, number>>();
  for (const d of detections) {
    const tz = byDep.get(d.depId)!.timezone;
    const wall = wallFromInstant(d.at, tz);
    const h = wall.getUTCHours();
    hourly[h]!++;
    (speciesHourly.get(d.speciesId) ?? speciesHourly.set(d.speciesId, new Array<number>(24).fill(0)).get(d.speciesId)!)[h]!++;
    monthCounts.set(monthKey(wall), (monthCounts.get(monthKey(wall)) ?? 0) + 1);
    detPerSpecies.set(d.speciesId, (detPerSpecies.get(d.speciesId) ?? 0) + 1);
    detPerDep.set(d.depId, (detPerDep.get(d.depId) ?? 0) + 1);
    const m = speciesPerDep.get(d.depId) ?? new Map<string, number>();
    m.set(d.speciesId, (m.get(d.speciesId) ?? 0) + 1);
    speciesPerDep.set(d.depId, m);
  }

  const nameOf = (sid: string) =>
    sid === UNSPECIFIED
      ? { name: "（未指定物種）", scientificName: null, alien: false }
      : (input.species.get(sid) ?? { name: "（已刪除的物種）", scientificName: null, alien: false });

  const species: SpeciesStat[] = [...speciesAcc.entries()]
    .map(([sid, a]) => {
      const n = detPerSpecies.get(sid) ?? 0;
      return {
        speciesId: sid === UNSPECIFIED ? null : sid,
        ...nameOf(sid),
        events: a.events,
        detections: n,
        individuals: a.individuals,
        deployments: a.deps.size,
        firstSeen: a.first,
        lastSeen: a.last,
        rai: rai(n, totalDays),
        hourly: speciesHourly.get(sid) ?? new Array<number>(24).fill(0),
      };
    })
    .sort((a, b) => b.detections - a.detections || a.name.localeCompare(b.name));

  const eventsPerDep = new Map<string, number>();
  for (const e of events) eventsPerDep.set(e.deploymentId, (eventsPerDep.get(e.deploymentId) ?? 0) + 1);

  const deployments: DeploymentStat[] = input.deployments.map((d) => {
    const sp = speciesPerDep.get(d.id) ?? new Map<string, number>();
    const n = detPerDep.get(d.id) ?? 0;
    return {
      id: d.id,
      cameraName: d.cameraName,
      locationName: d.locationName,
      latitude: d.latitude,
      longitude: d.longitude,
      timezone: d.timezone,
      cameraDays: round1(days.get(d.id) ?? 0),
      files: d.files,
      events: eventsPerDep.get(d.id) ?? 0,
      detections: n,
      speciesCount: sp.size,
      rai: rai(n, days.get(d.id) ?? 0),
      effortFrom: efforts.get(d.id)?.[0]?.from ?? null,
      effortTo: efforts.get(d.id)?.at(-1)?.to ?? null,
      effortPeriods: efforts.get(d.id) ?? [],
      top: [...sp.entries()]
        .map(([sid, detections]) => ({ name: nameOf(sid).name, detections }))
        .sort((a, b) => b.detections - a.detections || a.name.localeCompare(b.name))
        .slice(0, 3),
    };
  });

  // Months with nothing in them still appear, so the chart's x axis is honest about gaps.
  const months = [...monthCounts.keys()].sort();
  const monthly: ProjectStats["monthly"] = [];
  if (months.length) {
    for (let m = months[0]!; m <= months[months.length - 1]!; m = nextMonth(m)) {
      monthly.push({ month: m, detections: monthCounts.get(m) ?? 0 });
    }
  }

  const accumulation = accumulationCurve(input.deployments.map((d) => [...(speciesPerDep.get(d.id)?.keys() ?? [])].filter((s) => s !== UNSPECIFIED)));

  // Trend: effort of each month (wall-clock days of every deployment's working period) next to the top species.
  const effortMonths = new Map<string, number>();
  const effortByDep = new Map<string, Map<string, number>>();
  for (const d of input.deployments) {
    for (const e of efforts.get(d.id)!) {
    const a = wallFromInstant(e.from, d.timezone).getTime();
    const b = wallFromInstant(e.to, d.timezone).getTime();
    for (let m = monthKey(new Date(a)); ; m = nextMonth(m)) {
      const ms = Date.parse(`${m}-01T00:00:00Z`);
      const me = Date.parse(`${nextMonth(m)}-01T00:00:00Z`);
      if (ms >= b) break;
      const overlap = Math.min(b, me) - Math.max(a, ms);
      if (overlap > 0) {
        effortMonths.set(m, (effortMonths.get(m) ?? 0) + overlap / DAY_MS);
        const own = effortByDep.get(d.id) ?? effortByDep.set(d.id, new Map()).get(d.id)!;
        own.set(m, (own.get(m) ?? 0) + overlap / DAY_MS);
      }
    }
    }
  }
  const trendKeys = [...new Set([...monthCounts.keys(), ...effortMonths.keys()])].sort();
  const trendMonths: string[] = [];
  if (trendKeys.length) for (let m = trendKeys[0]!; m <= trendKeys[trendKeys.length - 1]!; m = nextMonth(m)) trendMonths.push(m);
  const topSpecies = species.filter((s) => s.speciesId !== null).slice(0, 5);
  const speciesMonth = new Map<string, Map<string, number>>();
  for (const d of detections) {
    if (d.speciesId === UNSPECIFIED) continue;
    const mk = monthKey(wallFromInstant(d.at, byDep.get(d.depId)!.timezone));
    const m = speciesMonth.get(d.speciesId) ?? new Map<string, number>();
    m.set(mk, (m.get(mk) ?? 0) + 1);
    speciesMonth.set(d.speciesId, m);
  }
  const trend: TrendStats = {
    months: trendMonths,
    cameraDays: trendMonths.map((m) => round1(effortMonths.get(m) ?? 0)),
    species: topSpecies.map((s) => ({ speciesId: s.speciesId, name: s.name, detections: trendMonths.map((m) => speciesMonth.get(s.speciesId!)?.get(m) ?? 0) })),
  };

  const speciesIndex = new Map(species.map((s, i) => [s.speciesId ?? UNSPECIFIED, i]));
  const depIndex = new Map(input.deployments.map((d, i) => [d.id, i]));
  const monthIndex = new Map(trendMonths.map((m, i) => [m, i]));
  const cells = new Map<string, [number, number, number, number, number]>();
  for (const d of detections) {
    const wall = wallFromInstant(d.at, byDep.get(d.depId)!.timezone);
    const at = [speciesIndex.get(d.speciesId)!, depIndex.get(d.depId)!, monthIndex.get(monthKey(wall))!, wall.getUTCHours()] as const;
    const cell = cells.get(at.join()) ?? cells.set(at.join(), [...at, 0]).get(at.join())!;
    cell[4]++;
  }
  const cube: StatsCube = {
    months: trendMonths,
    effort: input.deployments.map((d) => trendMonths.map((m) => Math.round((effortByDep.get(d.id)?.get(m) ?? 0) * 1000) / 1000)),
    rows: [...cells.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]),
  };

  return {
    independenceMin: gapMs / 60_000,
    summary: {
      deployments: input.deployments.length,
      cameraDays: round1(totalDays),
      files: input.deployments.reduce((s, d) => s + d.files, 0),
      events: events.length,
      taggedEvents: tagged,
      untaggedEvents: events.length - tagged,
      humanEvents: human,
      vehicleEvents: vehicle,
      blankEvents: blank,
      speciesCount: species.filter((s) => s.speciesId !== null).length,
      detections: detections.length,
      rai: rai(detections.length, totalDays),
    },
    species,
    deployments,
    hourly,
    monthly,
    accumulation,
    trend,
    cube,
  };
}
