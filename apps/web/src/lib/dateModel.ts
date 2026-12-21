import { computed, type WritableComputedRef } from "vue";

/**
 * Lets the day fields (DateField: `YYYY-MM-DD` or null) sit on a form that keeps its days as strings, "" = not set.
 * While the text is half typed the field reports null, so the form simply holds "" until the day is whole.
 */
export function dayModel(get: () => string, set: (day: string) => void): WritableComputedRef<string | null> {
  return computed({ get: () => get() || null, set: (v) => set(v ?? "") });
}

/** A day field that is half typed or impossible (2/31): something is written in it and it is not a date. */
export const dayUnfinished = (state: string) => state === "partial" || state === "invalid";
