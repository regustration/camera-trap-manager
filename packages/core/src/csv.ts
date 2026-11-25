// RFC 4180 CSV: comma separated, double-quote escaping, CRLF between records, UTF-8.

const NEEDS_QUOTES = /[",\r\n]/;

export function csvEscape(value: string): string {
  return NEEDS_QUOTES.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function toCsv(columns: readonly string[], rows: ReadonlyArray<Record<string, string | number | boolean | null | undefined>>): string {
  const cell = (v: string | number | boolean | null | undefined) => (v === null || v === undefined ? "" : csvEscape(String(v)));
  const lines = [columns.map(csvEscape).join(",")];
  for (const r of rows) lines.push(columns.map((c) => cell(r[c])).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/** Parse CSV text into rows of header-keyed strings. Used to validate what we produce. */
export function parseCsv(text: string): { columns: string[]; rows: Array<Record<string, string>> } {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;
  const endField = () => {
    record.push(field);
    field = "";
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };

  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") endField();
    else if (ch === "\r") {
      if (src[i + 1] === "\n") i++;
      endRecord();
    } else if (ch === "\n") endRecord();
    else field += ch;
  }
  if (field !== "" || record.length > 0) endRecord();
  if (inQuotes) throw new Error("CSV ends inside a quoted field");

  const [header, ...body] = records;
  if (!header) return { columns: [], rows: [] };
  return {
    columns: header,
    rows: body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""]))),
  };
}
