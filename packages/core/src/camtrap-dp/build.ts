// Build a Camtrap DP 1.0 package (datapackage.json + deployments/media/observations CSV) from plain data.
// Pure function: the API loads rows from the database, zips the returned files and validates them.
import { toCsv } from "../csv.ts";
import { formatIsoWithOffset } from "../time.ts";
import { type Issue, type TableName, loadTableSchema } from "./table-schema.ts";
import { validateCamtrapDp } from "./validate.ts";

export const CAMTRAP_DP_VERSION = "1.0";
const RAW = `https://raw.githubusercontent.com/tdwg/camtrap-dp/${CAMTRAP_DP_VERSION}`;
export const PROFILE_URL = `${RAW}/camtrap-dp-profile.json`;

export interface CtDeployment {
  id: string;
  /** Human label for messages (camera name). */
  label: string;
  timezone: string;
  locationName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  coordinateUncertainty?: number | null;
  start?: Date | null;
  end?: Date | null;
  cameraId?: string | null;
  cameraModel?: string | null;
  cameraHeight?: number | null;
  cameraTilt?: number | null;
  detectionDistance?: number | null;
  baitUse?: boolean | null;
  habitat?: string | null;
  comments?: string | null;
  /** True when any clock was wrong/corrected in this deployment. */
  timestampIssues: boolean;
}

export interface CtMedia {
  id: string;
  deploymentId: string;
  takenAt: Date;
  /** Where the file lives (relative path, no leading "/" or ".."). */
  filePath: string;
  fileName: string;
  mediaType: string;
  comments?: string | null;
}

export interface CtEvent {
  id: string;
  deploymentId: string;
  start: Date;
  end: Date;
}

export type ObservationType = "animal" | "human" | "vehicle" | "blank" | "unknown" | "unclassified";

/** What the species list knows about a taxon, for the package's "taxonomic" section. */
export interface CtTaxon {
  /** A resolvable identifier: the GBIF species page, else the TaiCOL page. */
  taxonId?: string | null;
  idSource?: "gbif" | "taicol" | null;
  rank?: "species" | "subspecies" | null;
  className?: string | null;
  orderName?: string | null;
  familyName?: string | null;
  /** Chinese name (ISO 639-3 "zho"). */
  vernacularZh?: string | null;
}

export interface CtObservation {
  id: string;
  eventId: string;
  type: ObservationType;
  scientificName?: string | null;
  taxon?: CtTaxon | null;
  /** Shown in messages when scientificName is missing. */
  speciesLabel?: string | null;
  count?: number | null;
  lifeStage?: "adult" | "subadult" | "juvenile" | null;
  sex?: "female" | "male" | null;
  behavior?: string | null;
  classifiedBy?: string | null;
  classifiedAt?: Date | null;
  comments?: string | null;
}

export interface CtMeta {
  title: string;
  description?: string | null;
  contributors: Array<{ title: string; role?: string; email?: string; organization?: string }>;
  samplingDesign: string;
  captureMethod?: Array<"activityDetection" | "timeLapse">;
  individualAnimals?: boolean;
  /** Optional; omitted from the package when empty (the user decides licensing). */
  licenses?: Array<{ scope: "data" | "media"; name?: string; path?: string; title?: string }>;
  keywords?: string[];
  created?: Date;
}

export interface CtInput {
  meta: CtMeta;
  deployments: CtDeployment[];
  media: CtMedia[];
  events: CtEvent[];
  observations: CtObservation[];
  /** Export events that have no observation as "unclassified" so every media is accounted for. */
  includeUnclassified?: boolean;
}

export interface CtResult {
  files: Record<string, string>;
  issues: Issue[];
  counts: { deployments: number; media: number; observations: number; events: number };
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "camera-trap-dataset";

const fieldNames = (t: TableName) => loadTableSchema(t).fields.map((f) => f.name);
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

export function buildCamtrapDp(input: CtInput): CtResult {
  const issues: Issue[] = [];
  const warn = (where: string, message: string) => issues.push({ level: "warning", where, message });
  const error = (where: string, message: string) => issues.push({ level: "error", where, message });
  const byId = new Map(input.deployments.map((d) => [d.id, d]));

  // ---- deployments
  const range = new Map<string, { min: number; max: number }>();
  for (const m of input.media) {
    const r = range.get(m.deploymentId) ?? { min: Infinity, max: -Infinity };
    range.set(m.deploymentId, { min: Math.min(r.min, m.takenAt.getTime()), max: Math.max(r.max, m.takenAt.getTime()) });
  }
  const startOf = new Map<string, Date>();
  const endOf = new Map<string, Date>();

  const deploymentRows = input.deployments.map((d) => {
    const w = `布設「${d.label}」`;
    if (d.latitude == null || d.longitude == null) error("deployments.csv", `${w} 缺少座標（Camtrap DP 必填 latitude / longitude）`);
    let start = d.start ?? null;
    let end = d.end ?? null;
    const r = range.get(d.id);
    if (!start || !end) {
      if (r) {
        start ??= new Date(r.min);
        end ??= new Date(r.max);
        warn("deployments.csv", `${w} 沒有設定起訖時間，已用檔案的最早/最晚時間推算`);
      } else error("deployments.csv", `${w} 沒有起訖時間，也沒有任何檔案可推算`);
    }
    if (start) startOf.set(d.id, start);
    if (end) endOf.set(d.id, end);
    const tz = d.timezone;
    return {
      deploymentID: d.id,
      locationName: d.locationName,
      latitude: d.latitude,
      longitude: d.longitude,
      coordinateUncertainty: d.coordinateUncertainty,
      deploymentStart: start ? formatIsoWithOffset(start, tz) : "",
      deploymentEnd: end ? formatIsoWithOffset(end, tz) : "",
      cameraID: d.cameraId,
      cameraModel: d.cameraModel,
      cameraHeight: d.cameraHeight,
      cameraTilt: d.cameraTilt,
      detectionDistance: d.detectionDistance,
      timestampIssues: d.timestampIssues,
      baitUse: d.baitUse,
      habitat: d.habitat,
      deploymentComments: d.comments,
    };
  });

  // ---- media
  const mediaRows = input.media.map((m) => {
    const tz = byId.get(m.deploymentId)?.timezone ?? "UTC";
    return {
      mediaID: m.id,
      deploymentID: m.deploymentId,
      captureMethod: "activityDetection",
      timestamp: formatIsoWithOffset(m.takenAt, tz),
      filePath: m.filePath,
      filePublic: false, // private storage: the files are not publicly reachable
      fileName: m.fileName,
      fileMediatype: m.mediaType,
      mediaComments: m.comments,
    };
  });

  // ---- observations (event level)
  const eventById = new Map(input.events.map((e) => [e.id, e]));
  const obs: CtObservation[] = [...input.observations];
  if (input.includeUnclassified ?? true) {
    const tagged = new Set(obs.map((o) => o.eventId));
    for (const e of input.events) {
      if (!tagged.has(e.id)) obs.push({ id: `unclassified-${e.id}`, eventId: e.id, type: "unclassified" });
    }
  }
  const missingScientific = new Set<string>();
  const observationRows = obs.flatMap((o) => {
    const e = eventById.get(o.eventId);
    const d = e && byId.get(e.deploymentId);
    if (!e || !d) {
      warn("observations.csv", `觀察紀錄 ${o.id} 找不到所屬事件，已略過`);
      return [];
    }
    if (o.type === "animal" && !o.scientificName) missingScientific.add(o.speciesLabel ?? "（未命名）");
    return [
      {
        observationID: o.id,
        deploymentID: e.deploymentId,
        mediaID: "",
        eventID: e.id,
        eventStart: formatIsoWithOffset(e.start, d.timezone),
        eventEnd: formatIsoWithOffset(e.end, d.timezone),
        observationLevel: "event",
        observationType: o.type,
        scientificName: o.scientificName,
        count: o.type === "animal" ? (o.count ?? 1) : o.count,
        lifeStage: o.lifeStage,
        sex: o.sex,
        behavior: o.behavior,
        classificationMethod: "human",
        classifiedBy: o.classifiedBy,
        classificationTimestamp: o.classifiedAt ? formatIsoWithOffset(o.classifiedAt, d.timezone) : "",
        observationComments: o.comments,
      },
    ];
  });
  for (const s of missingScientific) warn("observations.csv", `物種「${s}」沒有學名，匯出的 scientificName 會是空白`);

  const files: Record<string, string> = {
    "deployments.csv": toCsv(fieldNames("deployments"), deploymentRows),
    "media.csv": toCsv(fieldNames("media"), mediaRows),
    "observations.csv": toCsv(fieldNames("observations"), observationRows),
  };

  // ---- datapackage.json
  if (input.meta.contributors.length === 0) error("datapackage.json", "至少需要一位貢獻者（Camtrap DP 必填 contributors）");
  const coords = input.deployments.filter((d) => d.latitude != null && d.longitude != null);
  let spatial: unknown;
  if (coords.length) {
    const lats = coords.map((d) => d.latitude!);
    const lons = coords.map((d) => d.longitude!);
    const [w, e, s, n] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
    spatial =
      w === e || s === n
        ? { type: "Point", coordinates: [w, s] }
        : { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
  } else error("datapackage.json", "沒有任何布設有座標，無法產生 spatial");

  const starts = [...startOf.values()].map((d) => d.getTime());
  const ends = [...endOf.values()].map((d) => d.getTime());
  const temporal = starts.length && ends.length ? { start: dateOnly(new Date(Math.min(...starts))), end: dateOnly(new Date(Math.max(...ends))) } : undefined;
  if (!temporal) error("datapackage.json", "無法決定資料涵蓋的日期範圍（temporal）");

  // one entry per scientific name; the first record that mentions it supplies the details
  const taxa = new Map<string, { taxon: CtTaxon | null; label: string }>();
  for (const o of obs) {
    if (o.type !== "animal" || !o.scientificName) continue;
    const have = taxa.get(o.scientificName);
    if (!have || (!have.taxon?.taxonId && o.taxon?.taxonId)) taxa.set(o.scientificName, { taxon: o.taxon ?? null, label: o.speciesLabel ?? o.scientificName });
  }
  const names = [...taxa.keys()].sort();
  for (const n of names) {
    const { taxon, label } = taxa.get(n)!;
    if (!taxon?.taxonId) warn("datapackage.json", `物種「${label}」沒有對應名錄或 GBIF 識別碼，taxonomic 只有學名（可到物種清單對應名錄）`);
    else if (taxon.idSource === "taicol") warn("datapackage.json", `物種「${label}」沒有 GBIF 識別碼，taxonID 改用 TaiCOL 連結`);
  }
  const VERTEBRATE = new Set(["Mammalia", "Aves", "Reptilia", "Amphibia"]);
  const taxonomic = names.map((scientificName) => {
    const t = taxa.get(scientificName)!.taxon;
    const known = !!(t?.rank || t?.className);
    return {
      scientificName,
      ...(t?.taxonId ? { taxonID: t.taxonId } : {}),
      ...(t?.rank ? { taxonRank: t.rank } : {}),
      ...(known ? { kingdom: "Animalia" } : {}),
      ...(t?.className && VERTEBRATE.has(t.className) ? { phylum: "Chordata" } : {}),
      ...(t?.className ? { class: t.className } : {}),
      ...(t?.orderName ? { order: t.orderName } : {}),
      ...(t?.familyName ? { family: t.familyName } : {}),
      ...(t?.rank ? { genus: scientificName.split(" ")[0] } : {}),
      ...(t?.vernacularZh ? { vernacularNames: { zho: t.vernacularZh } } : {}),
    };
  });
  const table = (t: TableName) => ({
    name: t,
    path: `${t}.csv`,
    profile: "tabular-data-resource",
    format: "csv",
    mediatype: "text/csv",
    encoding: "utf-8",
    schema: `${RAW}/${t}-table-schema.json`,
  });

  const pkg: Record<string, unknown> = {
    resources: (["deployments", "media", "observations"] as const).map(table),
    profile: PROFILE_URL,
    name: slug(input.meta.title),
    created: (input.meta.created ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z"),
    title: input.meta.title,
    contributors: input.meta.contributors,
    ...(input.meta.description ? { description: input.meta.description } : {}),
    ...(input.meta.keywords?.length ? { keywords: input.meta.keywords } : {}),
    ...(input.meta.licenses?.length ? { licenses: input.meta.licenses } : {}),
    project: {
      title: input.meta.title,
      ...(input.meta.description ? { description: input.meta.description } : {}),
      samplingDesign: input.meta.samplingDesign,
      captureMethod: input.meta.captureMethod ?? ["activityDetection"],
      individualAnimals: input.meta.individualAnimals ?? false,
      observationLevel: ["event"],
    },
    spatial,
    temporal,
    taxonomic,
  };
  files["datapackage.json"] = `${JSON.stringify(pkg, null, 2)}\n`;

  // Official schema check. Missing coordinates are already reported in plain words above.
  const alreadyExplained = new Set(['"spatial" is required', '"temporal" is required']);
  const official = validateCamtrapDp(files).filter(
    (i) =>
      !(i.where === "deployments.csv" && (i.field === "latitude" || i.field === "longitude")) &&
      !(i.where === "datapackage.json" && alreadyExplained.has(i.message)),
  );
  // Dates derived from the deployments above are already warned about; avoid repeating the same row error.
  const seen = new Set(issues.map((i) => `${i.where}|${i.message}`));
  for (const i of official) if (!seen.has(`${i.where}|${i.message}`)) issues.push(i);

  return {
    files,
    issues,
    counts: {
      deployments: deploymentRows.length,
      media: mediaRows.length,
      observations: observationRows.length,
      events: input.events.length,
    },
  };
}
