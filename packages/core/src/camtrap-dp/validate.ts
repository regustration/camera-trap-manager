import { parseCsv } from "../csv.ts";
import { type Issue, type TableName, loadOfficialJson, loadTableSchema, validateTable } from "./table-schema.ts";

const SAMPLING = ["simpleRandom", "systematicRandom", "clusteredRandom", "experimental", "targeted", "opportunistic"];
const ROLES = ["contact", "principalInvestigator", "rightsHolder", "publisher", "contributor"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TABLES: TableName[] = ["deployments", "media", "observations"];

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** The parts of the Camtrap DP profile that matter for an export (required keys, enums, licenses). */
export function validateDatapackage(pkg: unknown): Issue[] {
  const where = "datapackage.json";
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ level: "error", where, message });
  if (!isObj(pkg)) return [{ level: "error", where, message: "must be a JSON object" }];

  const profile = loadOfficialJson<{ allOf: Array<{ required?: string[] }> }>("camtrap-dp-profile.json");
  const required = profile.allOf.find((a) => a.required)?.required ?? [];
  for (const k of required) if (pkg[k] === undefined || pkg[k] === null) err(`"${k}" is required`);

  if (typeof pkg.profile === "string" && !/^https?:\/\//.test(pkg.profile)) err('"profile" must be a URL');
  if (typeof pkg.created === "string" && Number.isNaN(Date.parse(pkg.created))) err('"created" must be an ISO 8601 datetime');

  const resources = Array.isArray(pkg.resources) ? (pkg.resources as Json[]) : [];
  if (resources.length < 3) err('"resources" needs deployments, media and observations');
  for (const t of TABLES) {
    const r = resources.find((x) => x.name === t);
    if (!r) err(`resource "${t}" is missing`);
    else {
      if (r.path !== `${t}.csv`) err(`resource "${t}" must have path "${t}.csv"`);
      if (r.profile !== "tabular-data-resource") err(`resource "${t}" must have profile "tabular-data-resource"`);
      if (typeof r.schema !== "string") err(`resource "${t}" needs a schema URL`);
    }
  }

  if (Array.isArray(pkg.contributors)) {
    if (pkg.contributors.length === 0) err('"contributors" needs at least one contributor');
    (pkg.contributors as Json[]).forEach((c, i) => {
      if (typeof c.title !== "string" || !c.title.trim()) err(`contributors[${i}] needs a title (name)`);
      if (c.role !== undefined && !ROLES.includes(String(c.role))) err(`contributors[${i}].role must be one of ${ROLES.join(", ")}`);
    });
  }

  if (isObj(pkg.project)) {
    const p = pkg.project;
    for (const k of ["title", "samplingDesign", "captureMethod", "individualAnimals", "observationLevel"]) {
      if (p[k] === undefined) err(`project.${k} is required`);
    }
    if (p.samplingDesign !== undefined && !SAMPLING.includes(String(p.samplingDesign))) err(`project.samplingDesign must be one of ${SAMPLING.join(", ")}`);
    if (Array.isArray(p.captureMethod)) {
      if (p.captureMethod.length < 1) err("project.captureMethod needs at least one value");
      if (p.captureMethod.some((c) => c !== "activityDetection" && c !== "timeLapse")) err("project.captureMethod values must be activityDetection or timeLapse");
    }
    if (typeof p.individualAnimals !== "boolean") err("project.individualAnimals must be true or false");
    if (Array.isArray(p.observationLevel) && p.observationLevel.some((o) => o !== "media" && o !== "event")) err("project.observationLevel values must be media or event");
  }

  if (isObj(pkg.temporal)) {
    for (const k of ["start", "end"]) {
      if (typeof pkg.temporal[k] !== "string" || !DATE_RE.test(pkg.temporal[k] as string)) err(`temporal.${k} must be a date (YYYY-MM-DD)`);
    }
  }
  if (pkg.spatial !== undefined && (!isObj(pkg.spatial) || typeof pkg.spatial.type !== "string")) err("spatial must be a GeoJSON object");
  if (Array.isArray(pkg.taxonomic)) {
    (pkg.taxonomic as Json[]).forEach((t, i) => {
      if (typeof t.scientificName !== "string" || !t.scientificName) err(`taxonomic[${i}] needs a scientificName`);
    });
  }

  if (pkg.licenses !== undefined) {
    const lic = Array.isArray(pkg.licenses) ? (pkg.licenses as Json[]) : [];
    const scopes = new Set(lic.map((l) => l.scope));
    if (lic.length < 2 || !scopes.has("data") || !scopes.has("media")) err('"licenses" must give one license for scope "data" and one for scope "media"');
  }
  return issues;
}

/** Validate a whole export: datapackage.json plus the three tables against the official schemas. */
export function validateCamtrapDp(files: Record<string, string>): Issue[] {
  const issues: Issue[] = [];
  let pkg: unknown;
  try {
    pkg = JSON.parse(files["datapackage.json"] ?? "");
  } catch {
    return [{ level: "error", where: "datapackage.json", message: "missing or not valid JSON" }];
  }
  issues.push(...validateDatapackage(pkg));

  const parsed: Partial<Record<TableName, ReturnType<typeof parseCsv>>> = {};
  for (const t of TABLES) {
    const text = files[`${t}.csv`];
    if (text === undefined) {
      issues.push({ level: "error", where: `${t}.csv`, message: "file is missing" });
      continue;
    }
    try {
      parsed[t] = parseCsv(text);
    } catch (e) {
      issues.push({ level: "error", where: `${t}.csv`, message: (e as Error).message });
    }
  }
  const rowsOf = Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, v.rows])) as Partial<Record<TableName, Array<Record<string, string>>>>;
  for (const t of TABLES) {
    const p = parsed[t];
    if (p) issues.push(...validateTable(t, p.columns, p.rows, loadTableSchema(t), rowsOf));
  }

  // Rules the table schema cannot express.
  (parsed.observations?.rows ?? []).forEach((r, i) => {
    if (r.eventStart && r.eventEnd && Date.parse(r.eventStart) > Date.parse(r.eventEnd)) {
      issues.push({ level: "error", where: "observations.csv", row: i + 2, field: "eventEnd", message: "eventEnd is before eventStart" });
    }
    if (r.observationType === "animal" && !r.count) {
      issues.push({ level: "warning", where: "observations.csv", row: i + 2, field: "count", message: "animal observation without count" });
    }
    if (r.observationType === "animal" && !r.scientificName) {
      issues.push({ level: "warning", where: "observations.csv", row: i + 2, field: "scientificName", message: "animal observation without scientificName" });
    }
  });
  return issues;
}
