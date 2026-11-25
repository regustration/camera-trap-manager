// A small Table Schema validator, enough for the official Camtrap DP 1.0 table schemas
// (required / unique / type / enum / pattern / min / max, primary and foreign keys).
import { readFileSync } from "node:fs";

export interface Issue {
  level: "error" | "warning";
  /** File or area, e.g. "observations.csv" or "datapackage.json". */
  where: string;
  message: string;
  row?: number;
  field?: string;
}

interface Field {
  name: string;
  type: string;
  format?: string;
  constraints?: {
    required?: boolean;
    unique?: boolean;
    enum?: string[];
    pattern?: string;
    minimum?: number;
    maximum?: number;
    minLength?: number;
  };
}

export interface TableSchema {
  fields: Field[];
  primaryKey?: string;
  foreignKeys?: Array<{ fields: string; reference: { resource: string; fields: string } }>;
}

export type TableName = "deployments" | "media" | "observations";

const cache = new Map<string, unknown>();
export function loadOfficialJson<T>(file: string): T {
  if (!cache.has(file)) {
    cache.set(file, JSON.parse(readFileSync(new URL(`./schemas/${file}`, import.meta.url), "utf8")));
  }
  return cache.get(file) as T;
}

export const loadTableSchema = (name: TableName) => loadOfficialJson<TableSchema>(`${name}-table-schema.json`);

export const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

export function isValidDatetime(v: string): boolean {
  const m = DATETIME_RE.exec(v);
  if (!m) return false;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || s > 59) return false;
  const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d >= 1 && d <= dim;
}

function checkType(f: Field, v: string): string | null {
  switch (f.type) {
    case "integer":
      return /^-?\d+$/.test(v) ? null : "must be an integer";
    case "number":
      return /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(v) ? null : "must be a number";
    case "boolean":
      return v === "true" || v === "false" ? null : 'must be "true" or "false"';
    case "datetime":
      return isValidDatetime(v) ? null : "must be an ISO 8601 datetime with UTC offset (YYYY-MM-DDThh:mm:ss+hh:mm)";
    default:
      return null; // string, any
  }
}

const MAX_ISSUES_PER_FILE = 40;

export function validateTable(
  name: TableName,
  columns: readonly string[],
  rows: ReadonlyArray<Record<string, string>>,
  schema: TableSchema,
  tables: Partial<Record<TableName, ReadonlyArray<Record<string, string>>>> = {},
): Issue[] {
  const where = `${name}.csv`;
  const issues: Issue[] = [];
  const add = (i: Omit<Issue, "where" | "level">) => {
    if (issues.length < MAX_ISSUES_PER_FILE) issues.push({ level: "error", where, ...i });
  };

  const expected = schema.fields.map((f) => f.name);
  if (columns.join("|") !== expected.join("|")) {
    add({ message: `columns must be exactly: ${expected.join(", ")}` });
    return issues;
  }

  const seen = new Map<string, Map<string, number>>();
  const uniqueFields = new Set(schema.fields.filter((f) => f.constraints?.unique).map((f) => f.name));
  if (schema.primaryKey) uniqueFields.add(schema.primaryKey);

  rows.forEach((row, idx) => {
    const n = idx + 2; // 1-based, header is row 1
    for (const f of schema.fields) {
      const v = row[f.name] ?? "";
      const c = f.constraints ?? {};
      if (v === "") {
        if (c.required) add({ row: n, field: f.name, message: `${f.name} is required` });
        continue;
      }
      const typeError = checkType(f, v);
      if (typeError) {
        add({ row: n, field: f.name, message: `${f.name} ${typeError} (got "${v}")` });
        continue;
      }
      if (c.enum && !c.enum.includes(v)) add({ row: n, field: f.name, message: `${f.name} must be one of ${c.enum.join(", ")} (got "${v}")` });
      if (c.pattern && !new RegExp(c.pattern).test(v)) add({ row: n, field: f.name, message: `${f.name} does not match the required pattern (got "${v}")` });
      if (c.minLength && v.length < c.minLength) add({ row: n, field: f.name, message: `${f.name} is too short` });
      if (c.minimum !== undefined && Number(v) < c.minimum) add({ row: n, field: f.name, message: `${f.name} must be >= ${c.minimum} (got ${v})` });
      if (c.maximum !== undefined && Number(v) > c.maximum) add({ row: n, field: f.name, message: `${f.name} must be <= ${c.maximum} (got ${v})` });
      if (uniqueFields.has(f.name)) {
        const m = seen.get(f.name) ?? new Map<string, number>();
        if (m.has(v)) add({ row: n, field: f.name, message: `${f.name} "${v}" is duplicated (first at row ${m.get(v)})` });
        else m.set(v, n);
        seen.set(f.name, m);
      }
    }
  });

  for (const fk of schema.foreignKeys ?? []) {
    const target = tables[fk.reference.resource as TableName];
    if (!target) continue;
    const valid = new Set(target.map((r) => r[fk.reference.fields] ?? ""));
    rows.forEach((row, idx) => {
      const v = row[fk.fields] ?? "";
      if (v !== "" && !valid.has(v)) {
        add({ row: idx + 2, field: fk.fields, message: `${fk.fields} "${v}" does not exist in ${fk.reference.resource}.csv` });
      }
    });
  }
  return issues;
}
