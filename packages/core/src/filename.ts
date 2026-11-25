// Camera file names carry a sequence number and, for Bushnell, MMDD of the camera clock.
//   Bushnell: 07220012.MOV  -> MM=07 DD=22 seq=0012
//   Browning: IMG_0053.MP4  -> seq=53
// MMDD comes from the same (possibly wrong) clock, so it is a consistency check, not an independent source.

export interface FilenameInfo {
  pattern: "BUSHNELL" | "BROWNING" | "UNKNOWN";
  sequence: number | null;
  monthDay: { month: number; day: number } | null;
  ext: string;
}

export function parseCameraFilename(name: string): FilenameInfo {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";

  const bushnell = /^(\d{2})(\d{2})(\d{4})\.[A-Za-z0-9]+$/.exec(base);
  if (bushnell) {
    const month = Number(bushnell[1]);
    const day = Number(bushnell[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { pattern: "BUSHNELL", sequence: Number(bushnell[3]), monthDay: { month, day }, ext };
    }
  }
  const browning = /^IMG_(\d{4,})\.[A-Za-z0-9]+$/i.exec(base);
  if (browning) {
    return { pattern: "BROWNING", sequence: Number(browning[1]), monthDay: null, ext };
  }
  return { pattern: "UNKNOWN", sequence: null, monthDay: null, ext };
}

/** Upload helpers strip a "brand-" prefix; tolerate it so tests can use the tmp/ sample names. */
export function stripBrandPrefix(name: string): string {
  return name.replace(/^(bushnell|browning)-/i, "");
}
