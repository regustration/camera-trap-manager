// Upcoming / unfinished outings for the dashboard. One entry per outing that still has a station waiting for its
// inspection record. The date is the outing's planned day; "today" is judged in an IANA zone, never in UTC:
// 00:30 in Taipei is still the previous day in UTC. An outing may hold stations of several zones: the zone of its first
// unfinished station is used and reported (timezone, mixedZones) so the screen can say which day it counted on.
//
// These numbers are a second group next to the per-deployment reminders. They are never added to them and never write to
// a deployment's own next collection day.
import { siteName } from "@ctm/core/site";
import { dueState, todayIn, type DueState } from "@ctm/core";

export interface TripForReminder {
  id: string;
  plannedOn: Date;
  visits: Array<{ status: string; deployment: { timezone: string; locationName?: string | null; camera: { name: string } } }>;
}

export interface TripReminder {
  id: string;
  plannedOn: string;
  pending: number;
  total: number;
  state: DueState;
  timezone: string;
  mixedZones: boolean;
  today: string;
  stations: string[];
}

export function tripReminders(trips: TripForReminder[], leadDays: number, now: Date): TripReminder[] {
  const out: TripReminder[] = [];
  for (const t of trips) {
    const open = t.visits.filter((v) => v.status === "PENDING");
    if (!open.length) continue; // finished (or all given up on): no reminder
    const timezone = open[0]!.deployment.timezone;
    const today = todayIn(timezone, now);
    const plannedOn = t.plannedOn.toISOString().slice(0, 10);
    out.push({
      id: t.id,
      plannedOn,
      pending: open.length,
      total: t.visits.length,
      state: dueState(plannedOn, today, leadDays),
      timezone,
      mixedZones: new Set(open.map((v) => v.deployment.timezone)).size > 1,
      today,
      stations: open.map((v) => siteName({ cameraName: v.deployment.camera.name, locationName: v.deployment.locationName })),
    });
  }
  return out.sort((a, b) => a.plannedOn.localeCompare(b.plannedOn) || a.id.localeCompare(b.id));
}
