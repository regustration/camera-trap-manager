import { z } from "zod";

export const iso = z.iso.datetime({ offset: true }).transform((s) => new Date(s));

export const correctionInput = z.discriminatedUnion("method", [
  z.object({
    method: z.literal("ANCHOR"),
    anchorId: z.string(),
    trueWall: iso,
    rawFrom: iso.optional(),
    rawTo: iso.optional(),
    spanDays: z.number().positive().optional(),
  }),
  z.object({
    method: z.literal("SHIFT"),
    offsetSec: z.number().int(),
    rawFrom: iso.optional(),
    rawTo: iso.optional(),
  }),
]);

export const previewBody = z.object({
  tz: z.string().min(1),
  items: z.array(z.object({ id: z.string(), rawWall: iso })).max(5000),
  input: correctionInput,
});

export const applyBody = z.object({
  input: correctionInput,
  reason: z.string().max(500).optional(),
  /** Limit the correction to one batch (one SD card) of the deployment. */
  batchId: z.uuid().optional(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
