// The start day and camera a person gives (or leaves to the default) when a new card is brought in.
import { localDay } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { batchDefaults } from "@ctm/services";

export type Placement =
  | { ok: true; startedOn: string | null; cameraId: string }
  | { ok: false; code: number; error: string; message: string };

/** What was left out takes the default; a camera of another project is answered like one that does not exist. */
export async function resolvePlacement(
  prisma: PrismaClient,
  deployment: { id: string; projectId: string; timezone: string },
  given: { startedOn?: string; cameraId?: string; retrievedOn?: string },
): Promise<Placement> {
  const retrievedDay = given.retrievedOn ?? localDay(new Date(), deployment.timezone);
  if (given.startedOn && given.startedOn > retrievedDay) {
    return { ok: false, code: 400, error: "invalid_start", message: `開始日 ${given.startedOn} 晚於回收日 ${retrievedDay}` };
  }
  if (given.cameraId) {
    const camera = await prisma.camera.findUnique({ where: { id: given.cameraId }, select: { projectId: true } });
    if (camera?.projectId !== deployment.projectId) return { ok: false, code: 400, error: "invalid_camera", message: "找不到這台相機" };
  }
  const defaults = await batchDefaults(prisma, deployment.id, retrievedDay);
  return { ok: true, startedOn: given.startedOn ?? defaults.startedOn, cameraId: given.cameraId ?? defaults.cameraId };
}

/** A "YYYY-MM-DD" as a `@db.Date` value. */
export const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
