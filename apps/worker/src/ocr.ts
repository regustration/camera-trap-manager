// Reads the burned-in strip with tesseract.js (WASM, no system install). The English data ships in
// @tesseract.js-data/eng and is loaded from disk, so nothing is downloaded at run time.
import {
  type OverlayReading,
  buildOverlayStripArgs,
  mergeReadings,
  overlaySeekPoints,
  parseOverlayText,
  runFfmpeg,
} from "@ctm/core";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { type Worker, createWorker } from "tesseract.js";

const require = createRequire(import.meta.url);

/** `(source file, duration, scratch dir) -> reading`. The runner takes this so tests can stub it. */
export type OverlayReader = (src: string, durationSec: number | null, workDir: string) => Promise<OverlayReading>;

let shared: Promise<Worker> | undefined;

function ocrWorker(): Promise<Worker> {
  shared ??= (async () => {
    const langPath = dirname(require.resolve("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"));
    const w = await createWorker("eng", 1, { langPath, gzip: true, cacheMethod: "none" });
    await w.setParameters({ tessedit_pageseg_mode: "7" as never }); // the strip is a single line of text
    return w;
  })();
  // A failed start must not be cached, or every later job would fail the same way.
  shared.catch(() => (shared = undefined));
  return shared;
}

export async function closeOcr(): Promise<void> {
  const w = shared;
  shared = undefined;
  if (w) await (await w.catch(() => null))?.terminate();
}

/** Sample a few frames, read each strip, and let the frames vote (see mergeReadings). */
export const readOverlay: OverlayReader = async (src, durationSec, workDir) => {
  const w = await ocrWorker();
  const readings: OverlayReading[] = [];
  for (const [i, at] of overlaySeekPoints(durationSec).entries()) {
    const png = join(workDir, `strip-${i}.png`);
    try {
      await runFfmpeg(buildOverlayStripArgs(src, png, at), { timeoutMs: 60_000 });
      const { data } = await w.recognize(png);
      readings.push(parseOverlayText(data.text));
    } finally {
      await rm(png, { force: true });
    }
  }
  return mergeReadings(readings);
};
