import { describe, expect, it } from "vitest";
import {
  otherCameraRead,
  mergeReadings,
  normalizeOverlayName,
  overlayNameMatches,
  overlaySeekPoints,
  parseOverlayText,
} from "../src/overlay.ts";

const iso = (d: Date | null) => d?.toISOString().slice(0, 19);

// The strings below are what tesseract actually returned for the sample strips.
describe("parseOverlayText: Bushnell", () => {
  it("reads name, temperature and time from a clean strip", () => {
    const r = parseOverlayText("Er MW CORE_CAM 82F 27C OO 07-09-2026 17:48:42");
    expect(r).toMatchObject({ layout: "BUSHNELL", cameraName: "CORE_CAM", temperatureC: 27, pressureInHg: null });
    expect(iso(r.wallTime)).toBe("2026-07-09T17:48:42");
  });

  it("copes with icon noise, a dotted underscore and a wrong-year clock", () => {
    const r = parseOverlayText("wn ® CORE.CAM 78F 25C O 01-22-2022 19:32:04");
    expect(r.cameraName).toBe("CORE.CAM"); // compared loosely later; see overlayNameMatches
    expect(r.temperatureC).toBe(25);
    expect(iso(r.wallTime)).toBe("2022-01-22T19:32:04");
  });

  it("drops a temperature whose °F and °C disagree (a misread digit)", () => {
    expect(parseOverlayText("M CORE_CAM 32F 270 0 07-09-2026 17:48:42").temperatureC).toBeNull();
    expect(parseOverlayText("M CORE_CAM 82F 99C 0 07-09-2026 17:48:42").temperatureC).toBeNull();
  });

  it("never trusts °F on its own", () => {
    // the real misread: "27C" came out as "270", leaving only a (wrong) "32F"
    expect(parseOverlayText("M CORE_CAM 32F 270 0 07-09-2026 17:48:42").temperatureC).toBeNull();
    expect(parseOverlayText("M CORE_CAM 82F 0 07-09-2026 17:48:42").temperatureC).toBeNull();
  });
});

describe("parseOverlayText: Browning", () => {
  it("reads pressure, temperature, 12-hour time and name", () => {
    const r = parseOverlayText("& 29.42 inHg- & 28C Dp 07/22/2026 10:09AM CAMERA1 B");
    expect(r).toMatchObject({ layout: "BROWNING", cameraName: "CAMERA1", temperatureC: 28, pressureInHg: 29.42 });
    expect(iso(r.wallTime)).toBe("2026-07-22T10:09:00");
  });

  it("handles PM, noon and midnight", () => {
    expect(iso(parseOverlayText("29.5 inHg 20C 07/22/2026 12:05PM CAMERA1").wallTime)).toBe("2026-07-22T12:05:00");
    expect(iso(parseOverlayText("29.5 inHg 20C 07/22/2026 12:05AM CAMERA1").wallTime)).toBe("2026-07-22T00:05:00");
    expect(iso(parseOverlayText("29.5 inHg 20C 07/22/2026 09:51PM CAMERA1").wallTime)).toBe("2026-07-22T21:51:00");
  });

  it("rejects an implausible pressure instead of storing a misread", () => {
    expect(parseOverlayText("& 20.42 inHg- & 28C Dp 07/22/2026 10:09AM CAMERA1").pressureInHg).toBeNull();
  });

  it("keeps a name even when OCR mixes O and 0", () => {
    const r = parseOverlayText("<) 29.63 inHgt #8 23C @ 09/29/2026 07:51AM CAMERAOG");
    expect(r.cameraName).toBe("CAMERAOG");
    expect(r.temperatureC).toBe(23);
  });
});

describe("parseOverlayText: junk", () => {
  it("returns nothing usable for noise or empty text, without throwing", () => {
    for (const t of ["", "   ", "4 Seni eae w ; =. Ss SoaThE", "\n\n"]) {
      const r = parseOverlayText(t);
      expect(r.wallTime).toBeNull();
      expect(r.cameraName).toBeNull();
      expect(r.temperatureC).toBeNull();
    }
  });

  it("rejects impossible dates and times", () => {
    expect(parseOverlayText("M CORE_CAM 82F 27C 02-31-2026 17:48:42").wallTime).toBeNull();
    expect(parseOverlayText("M CORE_CAM 82F 27C 13-09-2026 17:48:42").wallTime).toBeNull();
    expect(parseOverlayText("M CORE_CAM 82F 27C 07-09-2026 27:48:42").wallTime).toBeNull();
    expect(parseOverlayText("29.5 inHg 20C 07/22/2026 13:05PM CAMERA1").wallTime).toBeNull();
    expect(parseOverlayText("M CORE_CAM 82F 27C 07-09-1999 17:48:42").wallTime).toBeNull();
  });
});

describe("camera name comparison", () => {
  it("ignores case, punctuation and the O/0, I/1 confusions OCR makes", () => {
    expect(normalizeOverlayName("core.cam")).toBe(normalizeOverlayName("CORE_CAM"));
    expect(overlayNameMatches("CAMERAOG", "CAMERA06")).toBe(true);
    expect(overlayNameMatches("CAMERA1", "CAMERAl")).toBe(true);
  });
  it("forgives one stray trailing letter, but not a digit", () => {
    expect(overlayNameMatches("CAMERA1T", "CAMERA1")).toBe(true); // real read of the Browning sample
    expect(overlayNameMatches("CAMERA1B", "CAMERA1")).toBe(true);
    expect(overlayNameMatches("CAMERA1", "CAMERA1T")).toBe(true);
    expect(overlayNameMatches("CAMERA12", "CAMERA1")).toBe(false); // a different camera
    expect(overlayNameMatches("CAMERA1TT", "CAMERA1")).toBe(false);
    expect(overlayNameMatches("CAMERAT", "CAMERA1")).toBe(false); // a replaced character is a difference
  });
  it("flags a genuinely different name, and says 'unknown' when either side is empty", () => {
    expect(overlayNameMatches("CAMERA1", "CORE_CAM")).toBe(false);
    expect(overlayNameMatches("CAMERA1", "CAMERA2")).toBe(false);
    expect(overlayNameMatches(null, "CORE_CAM")).toBeNull();
    expect(overlayNameMatches("CORE_CAM", null)).toBeNull();
    expect(overlayNameMatches("CORE_CAM", "")).toBeNull();
  });
});

describe("mergeReadings", () => {
  it("lets the majority of frames outvote one OCR slip", () => {
    const m = mergeReadings([
      parseOverlayText("M CORE_CAM 82F 27C 0 07-09-2026 17:48:42"),
      parseOverlayText("M CORE_CAM 82F 27C 0 07-09-2026 17:48:43"),
      parseOverlayText("M CORE.GAM 82F 27C 0 07-09-2026 17:48:44"),
    ]);
    expect(normalizeOverlayName(m.cameraName!)).toBe(normalizeOverlayName("CORE_CAM"));
    expect(m.temperatureC).toBe(27);
    expect(iso(m.wallTime)).toBe("2026-07-09T17:48:42"); // earliest frame
    expect(m.layout).toBe("BUSHNELL");
  });

  it("ignores frames that read nothing, and handles all-empty input", () => {
    const m = mergeReadings([parseOverlayText(""), parseOverlayText("29.4 inHg 20C 07/22/2026 10:09AM CAMERA1")]);
    expect(m.cameraName).toBe("CAMERA1");
    expect(mergeReadings([parseOverlayText(""), parseOverlayText("xx")]).cameraName).toBeNull();
    expect(mergeReadings([]).wallTime).toBeNull();
  });
});

describe("overlaySeekPoints", () => {
  it("samples inside the clip", () => {
    expect(overlaySeekPoints(30)).toEqual([4.5, 15, 25.5]);
    expect(overlaySeekPoints(1)).toEqual([0]);
    expect(overlaySeekPoints(null)).toEqual([0]);
  });
});

describe("maker logo and swapped camera", () => {
  it("never takes the logo for the camera name", () => {
    expect(parseOverlayText("Bushnell CORE_CAM 78F 25C @ 09-24-2025 19:33:01").cameraName).toBe("CORE_CAM");
    expect(parseOverlayText("Bushnell 78F 25C @ 09-24-2025 19:33:01").cameraName).toBeNull();
  });

  const cameras = [{ id: "b", name: "Browning-01", overlayName: "CAMERA01" }, { id: "c", name: "Core-01", overlayName: "CORE_CAM" }];
  it("names the other camera when most of a card shows it", () => {
    const counts = [{ name: "CORE_CAM", count: 9 }, { name: "CAMERAO1", count: 1 }];
    expect(otherCameraRead(counts, "CAMERA01", cameras)).toEqual({ read: "CORE_CAM", cameraId: "c", cameraName: "Core-01" });
    expect(otherCameraRead(counts, "CAMERA01", cameras.slice(0, 1))).toEqual({ read: "CORE_CAM", cameraId: null, cameraName: null });
  });
  it("says nothing for a matching card, a split one, or nothing to compare", () => {
    expect(otherCameraRead([{ name: "CAMERAO1", count: 5 }], "CAMERA01", cameras)).toBeNull();
    expect(otherCameraRead([{ name: "CORE_CAM", count: 2 }, { name: "CAMERA01", count: 2 }], "CAMERA01", cameras)).toBeNull();
    expect(otherCameraRead([{ name: "BUSHNELL", count: 5 }], "CAMERA01", cameras)).toBeNull();
    expect(otherCameraRead([{ name: "CORE_CAM", count: 5 }], null, cameras)).toBeNull();
  });
});
