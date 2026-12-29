import { isBrandName, mergeReadings, parseOverlayText } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";

/**
 * Read the camera name again, from the stored OCR text, on files where the maker's logo was taken for the name.
 * No pictures are read again, and names a person corrected are left alone (they are never a brand).
 */
export async function rereadOverlayNames(prisma: PrismaClient): Promise<number> {
  const rows = await prisma.media.findMany({
    where: { overlayCameraName: { not: null }, overlayText: { not: null } },
    select: { id: true, overlayCameraName: true, overlayText: true },
  });
  const wrong = rows.filter((r) => isBrandName(r.overlayCameraName!));
  const byName = new Map<string | null, string[]>();
  for (const r of wrong) {
    const name = mergeReadings(r.overlayText!.split("\n").map(parseOverlayText)).cameraName;
    byName.set(name, [...(byName.get(name) ?? []), r.id]);
  }
  for (const [name, ids] of byName) await prisma.media.updateMany({ where: { id: { in: ids } }, data: { overlayCameraName: name } });
  return wrong.length;
}
