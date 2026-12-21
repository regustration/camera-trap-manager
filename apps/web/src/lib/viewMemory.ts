// Remembers the conditions of a page while the person is sent elsewhere to fix something (e.g. a missing coordinate)
// and brought back: the map's date range, the export's picked deployments. In memory only, one entry per key; a
// restore takes the entry out, so a later normal visit starts fresh.
const memory = new Map<string, unknown>();

/** The outing the dashboard reminder was clicked for: 回收管理 opens on it. */
export const TRIPS_OPEN = "trips.open";

export const remember = (key: string, value: unknown) => void memory.set(key, value);

export function restore<T>(key: string): T | undefined {
  const v = memory.get(key) as T | undefined;
  memory.delete(key);
  return v;
}

/** A deployment lacks what the Camtrap DP export and the map need. */
export const lacksCoordinates = (d: { latitude: number | null; longitude: number | null }) => d.latitude === null || d.longitude === null;
