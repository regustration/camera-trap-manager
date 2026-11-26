import { describe, expect, it } from "vitest";
import { type CtInput, buildCamtrapDp } from "../src/camtrap-dp/build.ts";
import { loadTableSchema, validateTable } from "../src/camtrap-dp/table-schema.ts";
import { validateCamtrapDp } from "../src/camtrap-dp/validate.ts";
import { csvEscape, parseCsv, toCsv } from "../src/csv.ts";
import { formatIsoWithOffset } from "../src/time.ts";

describe("csv", () => {
  it("quotes only when needed and round-trips awkward values", () => {
    const rows = [
      { a: "plain", b: "has,comma", c: 'say "hi"' },
      { a: "line1\nline2", b: "山羌 (Muntiacus reevesi)", c: "" },
      { a: null, b: undefined, c: 3 },
    ];
    const text = toCsv(["a", "b", "c"], rows);
    expect(text.startsWith("a,b,c\r\n")).toBe(true);
    expect(csvEscape("x")).toBe("x");
    const back = parseCsv(text);
    expect(back.columns).toEqual(["a", "b", "c"]);
    expect(back.rows).toEqual([
      { a: "plain", b: "has,comma", c: 'say "hi"' },
      { a: "line1\nline2", b: "山羌 (Muntiacus reevesi)", c: "" },
      { a: "", b: "", c: "3" },
    ]);
  });

  it("handles a BOM, LF endings and rejects an unterminated quote", () => {
    expect(parseCsv("﻿x,y\n1,2\n").rows).toEqual([{ x: "1", y: "2" }]);
    expect(() => parseCsv('x\n"open')).toThrow(/quoted/);
    expect(parseCsv("").rows).toEqual([]);
  });
});

describe("formatIsoWithOffset", () => {
  const t = new Date("2026-07-22T02:09:00Z");
  it("writes the zone offset", () => {
    expect(formatIsoWithOffset(t, "Asia/Taipei")).toBe("2026-07-22T10:09:00+08:00");
    expect(formatIsoWithOffset(t, "UTC")).toBe("2026-07-22T02:09:00Z");
    expect(formatIsoWithOffset(t, "Asia/Kolkata")).toBe("2026-07-22T07:39:00+05:30");
    expect(formatIsoWithOffset(t, "America/New_York")).toBe("2026-07-21T22:09:00-04:00");
    expect(formatIsoWithOffset(new Date("2026-01-22T02:09:00Z"), "America/New_York")).toBe("2026-01-21T21:09:00-05:00");
  });
});

const TPE = "Asia/Taipei";
const d1 = "00000000-0000-7000-8000-000000000001";

function input(over: Partial<CtInput> = {}): CtInput {
  return {
    meta: {
      title: "山區動物調查 2026",
      description: "樣區 A 的自動相機資料",
      contributors: [{ title: "王小明", role: "principalInvestigator" }],
      samplingDesign: "opportunistic",
    },
    deployments: [
      {
        id: d1,
        label: "cam-01",
        timezone: TPE,
        locationName: "核心樣區",
        latitude: 24.5,
        longitude: 121.2,
        coordinateUncertainty: 50,
        start: new Date("2026-07-01T00:00:00Z"),
        end: new Date("2026-10-01T00:00:00Z"),
        cameraId: "cam-01",
        cameraModel: "Bushnell",
        timestampIssues: true,
        baitUse: false,
      },
    ],
    media: [
      { id: "m1", deploymentId: d1, takenAt: new Date("2026-07-22T02:09:00Z"), filePath: "originals/m1/m1.mp4", fileName: "IMG_0022.MP4", mediaType: "video/mp4" },
      { id: "m2", deploymentId: d1, takenAt: new Date("2026-07-22T03:47:00Z"), filePath: "originals/m2/m2.mov", fileName: "07220012.MOV", mediaType: "video/quicktime", comments: "含逗號, 與 \"引號\"" },
    ],
    events: [
      { id: "e1", deploymentId: d1, start: new Date("2026-07-22T02:09:00Z"), end: new Date("2026-07-22T02:09:20Z") },
      { id: "e2", deploymentId: d1, start: new Date("2026-07-22T03:47:00Z"), end: new Date("2026-07-22T03:47:30Z") },
    ],
    observations: [
      {
        id: "o1",
        eventId: "e1",
        type: "animal",
        scientificName: "Muntiacus reevesi",
        // linked to the species list: the package carries a taxon identifier
        taxon: { taxonId: "https://www.gbif.org/species/2440946", idSource: "gbif", rank: "species", className: "Mammalia", orderName: "Artiodactyla", familyName: "Cervidae", vernacularZh: "山羌" },
        count: 2,
        lifeStage: "adult",
        sex: "female",
        behavior: "覓食",
        classifiedBy: "王小明",
        classifiedAt: new Date("2026-11-25T08:00:00Z"),
      },
    ],
    ...over,
  };
}

describe("buildCamtrapDp against the official 1.0 schemas", () => {
  it("a complete, valid dataset has no errors or warnings", () => {
    const r = buildCamtrapDp(input());
    expect(r.issues).toEqual([]);
    expect(r.counts).toEqual({ deployments: 1, media: 2, observations: 2, events: 2 });
    expect(Object.keys(r.files).sort()).toEqual(["datapackage.json", "deployments.csv", "media.csv", "observations.csv"]);
  });

  it("columns follow the official order exactly, and times carry the zone offset", () => {
    const r = buildCamtrapDp(input());
    for (const t of ["deployments", "media", "observations"] as const) {
      expect(parseCsv(r.files[`${t}.csv`]!).columns).toEqual(loadTableSchema(t).fields.map((f) => f.name));
    }
    const dep = parseCsv(r.files["deployments.csv"]!).rows[0]!;
    expect(dep).toMatchObject({
      deploymentStart: "2026-07-01T08:00:00+08:00",
      timestampIssues: "true",
      baitUse: "false",
      latitude: "24.5",
    });
    const media = parseCsv(r.files["media.csv"]!).rows;
    expect(media[0]).toMatchObject({ timestamp: "2026-07-22T10:09:00+08:00", filePublic: "false", captureMethod: "activityDetection" });
    expect(media[1]!.mediaComments).toBe('含逗號, 與 "引號"');
  });

  it("untagged events become 'unclassified'; this can be switched off", () => {
    const rows = parseCsv(buildCamtrapDp(input()).files["observations.csv"]!).rows;
    expect(rows.map((r) => [r.eventID, r.observationType])).toEqual([
      ["e1", "animal"],
      ["e2", "unclassified"],
    ]);
    expect(rows[0]).toMatchObject({
      observationLevel: "event",
      mediaID: "",
      scientificName: "Muntiacus reevesi",
      count: "2",
      lifeStage: "adult",
      sex: "female",
      classificationMethod: "human",
      classificationTimestamp: "2026-11-25T16:00:00+08:00",
      eventStart: "2026-07-22T10:09:00+08:00",
    });
    const off = buildCamtrapDp(input({ includeUnclassified: false }));
    expect(parseCsv(off.files["observations.csv"]!).rows).toHaveLength(1);
    expect(off.issues).toEqual([]);
  });

  it("warns about a species with no list entry or GBIF key, and about one identified only by TaiCOL", () => {
    const base = input();
    const o = base.observations[0]!;
    const bare = buildCamtrapDp({ ...base, observations: [{ ...o, taxon: null, speciesLabel: "山羌" }] });
    expect(bare.issues.map((i) => [i.level, i.message])).toEqual([["warning", "物種「山羌」沒有對應名錄或 GBIF 識別碼，taxonomic 只有學名（可到物種清單對應名錄）"]]);
    expect(JSON.parse(bare.files["datapackage.json"]!).taxonomic).toEqual([{ scientificName: "Muntiacus reevesi" }]);

    const taicol = buildCamtrapDp({ ...base, observations: [{ ...o, taxon: { taxonId: "https://taicol.tw/taxon/t1", idSource: "taicol" }, speciesLabel: "山羌" }] });
    expect(taicol.issues.map((i) => i.message)).toEqual(["物種「山羌」沒有 GBIF 識別碼，taxonID 改用 TaiCOL 連結"]);
    expect(JSON.parse(taicol.files["datapackage.json"]!).taxonomic).toEqual([{ scientificName: "Muntiacus reevesi", taxonID: "https://taicol.tw/taxon/t1" }]);
  });

  it("datapackage.json has every required piece, with no license unless one was chosen", () => {
    const pkg = JSON.parse(buildCamtrapDp(input({ meta: { ...input().meta, created: new Date("2026-11-25T08:00:00.123Z") } })).files["datapackage.json"]!);
    expect(pkg.profile).toBe("https://raw.githubusercontent.com/tdwg/camtrap-dp/1.0/camtrap-dp-profile.json");
    expect(pkg.created).toBe("2026-11-25T08:00:00Z");
    expect(pkg.resources.map((r: { name: string }) => r.name)).toEqual(["deployments", "media", "observations"]);
    expect(pkg.project).toMatchObject({ samplingDesign: "opportunistic", captureMethod: ["activityDetection"], individualAnimals: false, observationLevel: ["event"] });
    expect(pkg.spatial).toEqual({ type: "Point", coordinates: [121.2, 24.5] });
    expect(pkg.temporal).toEqual({ start: "2026-07-01", end: "2026-10-01" });
    expect(pkg.taxonomic).toEqual([
      {
        scientificName: "Muntiacus reevesi",
        taxonID: "https://www.gbif.org/species/2440946",
        taxonRank: "species",
        kingdom: "Animalia",
        phylum: "Chordata",
        class: "Mammalia",
        order: "Artiodactyla",
        family: "Cervidae",
        genus: "Muntiacus",
        vernacularNames: { zho: "山羌" },
      },
    ]);
    expect(pkg.licenses).toBeUndefined();

    const licensed = JSON.parse(
      buildCamtrapDp(input({ meta: { ...input().meta, licenses: [{ scope: "data", name: "CC-BY-4.0" }, { scope: "media", name: "CC-BY-4.0" }] } })).files["datapackage.json"]!,
    );
    expect(licensed.licenses).toHaveLength(2);
  });

  it("spatial becomes a bounding polygon when deployments differ", () => {
    const second = { ...input().deployments[0]!, id: "d2", label: "cam-02", latitude: 24.7, longitude: 121.5 };
    const r = buildCamtrapDp(input({ deployments: [...input().deployments, second] }));
    const pkg = JSON.parse(r.files["datapackage.json"]!);
    expect(pkg.spatial.type).toBe("Polygon");
    expect(pkg.spatial.coordinates[0]).toHaveLength(5);
    expect(pkg.spatial.coordinates[0][0]).toEqual([121.2, 24.5]);
  });
});

describe("problems are reported in plain words", () => {
  const messages = (r: ReturnType<typeof buildCamtrapDp>, level: "error" | "warning") =>
    r.issues.filter((i) => i.level === level).map((i) => i.message);

  it("a deployment without coordinates is one clear error (not a pile of schema errors)", () => {
    const dep = { ...input().deployments[0]!, latitude: null, longitude: null };
    const r = buildCamtrapDp(input({ deployments: [dep] }));
    expect(messages(r, "error").filter((m) => m.includes("布設「cam-01」"))).toHaveLength(1);
    expect(r.issues.some((i) => i.field === "latitude")).toBe(false);
    expect(messages(r, "error").some((m) => m === '"spatial" is required')).toBe(false); // already explained in words
    expect(messages(r, "error").some((m) => m.includes("spatial"))).toBe(true);
  });

  it("missing start/end are derived from the media and warned about", () => {
    const dep = { ...input().deployments[0]!, start: null, end: null };
    const r = buildCamtrapDp(input({ deployments: [dep] }));
    expect(messages(r, "error")).toEqual([]);
    expect(messages(r, "warning").some((m) => m.includes("推算"))).toBe(true);
    expect(parseCsv(r.files["deployments.csv"]!).rows[0]!.deploymentStart).toBe("2026-07-22T10:09:00+08:00");
  });

  it("no start/end and no media is an error", () => {
    const dep = { ...input().deployments[0]!, start: null, end: null };
    const r = buildCamtrapDp(input({ deployments: [dep], media: [], events: [], observations: [] }));
    expect(messages(r, "error").some((m) => m.includes("起訖時間"))).toBe(true);
  });

  it("a species without a scientific name is a warning, listed once", () => {
    const base = input().observations[0]!;
    const r = buildCamtrapDp(
      input({
        observations: [
          { ...base, id: "a", scientificName: null, speciesLabel: "山羌" },
          { ...base, id: "b", eventId: "e2", scientificName: null, speciesLabel: "山羌" },
        ],
      }),
    );
    expect(messages(r, "error")).toEqual([]);
    expect(messages(r, "warning").filter((m) => m.includes("山羌"))).toHaveLength(1);
  });

  it("an animal without a count exports as 1", () => {
    const r = buildCamtrapDp(input({ observations: [{ ...input().observations[0]!, count: null }] }));
    expect(parseCsv(r.files["observations.csv"]!).rows[0]!.count).toBe("1");
  });

  it("needs at least one contributor", () => {
    const r = buildCamtrapDp(input({ meta: { ...input().meta, contributors: [] } }));
    expect(messages(r, "error").some((m) => m.includes("貢獻者"))).toBe(true);
  });
});

describe("the validator itself", () => {
  const good = buildCamtrapDp(input()).files;
  const withRow = (file: "observations.csv" | "media.csv" | "deployments.csv", edit: (r: Record<string, string>) => void) => {
    const p = parseCsv(good[file]!);
    edit(p.rows[0]!);
    return { ...good, [file]: toCsv(p.columns, p.rows) };
  };
  const errors = (files: Record<string, string>) => validateCamtrapDp(files).filter((i) => i.level === "error");

  it("accepts the good package", () => {
    expect(errors(good)).toEqual([]);
  });

  it("catches enum, type, range, pattern and required violations", () => {
    expect(errors(withRow("observations.csv", (r) => (r.lifeStage = "baby"))).map((e) => e.field)).toContain("lifeStage");
    expect(errors(withRow("observations.csv", (r) => (r.sex = "unknown"))).map((e) => e.field)).toContain("sex");
    expect(errors(withRow("observations.csv", (r) => (r.count = "0"))).map((e) => e.field)).toContain("count");
    expect(errors(withRow("observations.csv", (r) => (r.count = "two"))).map((e) => e.field)).toContain("count");
    expect(errors(withRow("deployments.csv", (r) => (r.latitude = "91"))).map((e) => e.field)).toContain("latitude");
    expect(errors(withRow("deployments.csv", (r) => (r.deploymentStart = "2026-07-01"))).map((e) => e.field)).toContain("deploymentStart");
    expect(errors(withRow("media.csv", (r) => (r.filePath = "../secret.mp4"))).map((e) => e.field)).toContain("filePath");
    expect(errors(withRow("media.csv", (r) => (r.filePath = "/abs/x.mp4"))).map((e) => e.field)).toContain("filePath");
    expect(errors(withRow("media.csv", (r) => (r.fileMediatype = "text/plain"))).map((e) => e.field)).toContain("fileMediatype");
    expect(errors(withRow("observations.csv", (r) => (r.observationID = ""))).map((e) => e.field)).toContain("observationID");
  });

  it("catches duplicate ids and broken foreign keys", () => {
    const p = parseCsv(good["media.csv"]!);
    p.rows[1]!.mediaID = p.rows[0]!.mediaID ?? "";
    expect(errors({ ...good, "media.csv": toCsv(p.columns, p.rows) }).some((e) => /duplicated/.test(e.message))).toBe(true);
    expect(errors(withRow("media.csv", (r) => (r.deploymentID = "nope"))).some((e) => /does not exist in deployments/.test(e.message))).toBe(true);
  });

  it("catches an event that ends before it starts", () => {
    const bad = withRow("observations.csv", (r) => {
      r.eventStart = "2026-07-22T12:00:00+08:00";
      r.eventEnd = "2026-07-22T10:00:00+08:00";
    });
    expect(errors(bad).some((e) => e.message.includes("before eventStart"))).toBe(true);
  });

  it("catches wrong or missing columns and a broken datapackage.json", () => {
    const p = parseCsv(good["media.csv"]!);
    expect(errors({ ...good, "media.csv": toCsv(p.columns.slice(1), p.rows) }).some((e) => /columns must be exactly/.test(e.message))).toBe(true);
    expect(errors({ ...good, "datapackage.json": "{" })[0]!.message).toMatch(/not valid JSON/);
    const pkg = JSON.parse(good["datapackage.json"]!);
    delete pkg.project;
    pkg.licenses = [{ scope: "data", name: "x" }];
    pkg.project = { title: "t", samplingDesign: "whatever", captureMethod: [], individualAnimals: "no", observationLevel: ["event"] };
    const msgs = errors({ ...good, "datapackage.json": JSON.stringify(pkg) }).map((e) => e.message);
    expect(msgs.some((m) => m.includes("samplingDesign"))).toBe(true);
    expect(msgs.some((m) => m.includes("individualAnimals"))).toBe(true);
    expect(msgs.some((m) => m.includes("licenses"))).toBe(true);
  });

  it("caps the number of issues per file so a bad file stays readable", () => {
    const columns = loadTableSchema("media").fields.map((f) => f.name);
    const rows = Array.from({ length: 200 }, () => Object.fromEntries(columns.map((c) => [c, ""])));
    const issues = validateTable("media", columns, rows, loadTableSchema("media"));
    expect(issues.length).toBeLessThanOrEqual(40);
  });
});
