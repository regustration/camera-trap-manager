// Wording of an event card. The card says how many files the event holds ("3 支", videos; "張", photos) and the best
// star any of them has: files rated 1, 3 and 2 show three stars. No rating at all shows nothing.
import type { EventCard } from "@/api";

type Counts = Pick<EventCard, "videoCount" | "photoCount">;

export function fileCountLabel(c: Counts): string {
  const parts: string[] = [];
  if (c.videoCount) parts.push(`${c.videoCount} 支`);
  if (c.photoCount) parts.push(`${c.photoCount} 張`);
  return parts.join(" · ") || "0 個檔案";
}

/** "★★★" for the best rating, "" when nothing is rated. */
export const starsLabel = (maxRating: number | null): string => (maxRating ? "★".repeat(Math.min(3, Math.max(1, maxRating))) : "");

export const BACKUP_LABEL = { done: "已備份", pending: "備份中" } as const;
