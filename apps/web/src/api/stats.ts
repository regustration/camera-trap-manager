import { request } from "./client";

export interface StatsFilters {
  from?: string;
  to?: string;
  deployment?: string;
  /** Minutes within which records of one species at one deployment count as the same detection. */
  gap?: number;
}

export interface SpeciesStat {
  speciesId: string | null;
  name: string;
  scientificName: string | null;
  /** Alien (non-native) species. */
  alien?: boolean;
  events: number;
  detections: number;
  individuals: number;
  deployments: number;
  firstSeen: string;
  lastSeen: string;
  rai: number | null;
  hourly: number[];
}

export interface DeploymentStat {
  id: string;
  cameraName: string;
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  cameraDays: number;
  files: number;
  events: number;
  detections: number;
  speciesCount: number;
  rai: number | null;
  top: Array<{ name: string; detections: number }>;
  effortFrom: string | null;
  effortPeriods?: Array<{ from: string; to: string }>;
  effortTo: string | null;
}

export interface AccumulationPoint {
  samples: number;
  mean: number;
  min: number;
  max: number;
}

export interface TrendStats {
  months: string[];
  cameraDays: number[];
  species: Array<{ speciesId: string | null; name: string; detections: number[] }>;
}

export interface ProjectStats {
  independenceMin: number;
  summary: {
    deployments: number;
    cameraDays: number;
    files: number;
    events: number;
    taggedEvents: number;
    untaggedEvents: number;
    humanEvents: number;
    vehicleEvents: number;
    blankEvents: number;
    speciesCount: number;
    detections: number;
    rai: number | null;
  };
  species: SpeciesStat[];
  deployments: DeploymentStat[];
  hourly: number[];
  monthly: Array<{ month: string; detections: number }>;
  accumulation: AccumulationPoint[];
  trend: TrendStats;
}

export const statsApi = {
  stats: (projectId: string, f: StatsFilters) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request<ProjectStats>(`/api/projects/${projectId}/stats?${qs}`);
  },
};
