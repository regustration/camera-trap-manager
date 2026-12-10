import type { Role } from "./auth";
import { json, request } from "./client";

/** Everything the deployment form edits. Start/end are LOCAL wall-clock strings in `timezone`. */
export interface DeploymentInput {
  cameraId: string;
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinateUncertainty: number | null;
  cameraHeight: number | null;
  cameraTilt: number | null;
  detectionDistance: number | null;
  baitUse: boolean | null;
  habitat: string | null;
  timezone: string;
  startLocal: string | null;
  endLocal: string | null;
  note: string | null;
}

export interface DeploymentSummary extends Omit<DeploymentInput, "startLocal" | "endLocal"> {
  id: string;
  projectId: string;
  projectName: string;
  /** The caller's role in this deployment's project. */
  role: Role;
  cameraName: string;
  brand: string;
  cameraModel: string | null;
  /** The name the camera prints on its strip (e.g. CORE_CAM); null = not registered. */
  cameraOverlayName: string | null;
  startLocal: string | null;
  endLocal: string | null;
  deploymentStart: string | null;
  deploymentEnd: string | null;
  mediaCount: number;
  suspectCount: number;
  correctedCount: number;
}

export const deploymentsApi = {
  deployments: () => request<DeploymentSummary[]>("/api/deployments"),
  addDeployment: (projectId: string, body: DeploymentInput) =>
    request<{ id: string }>(`/api/projects/${projectId}/deployments`, json("POST", body)),
  updateDeployment: (id: string, body: DeploymentInput) =>
    request<{ ok: true; recomputed: number }>(`/api/deployments/${id}`, json("PATCH", body)),
  deleteDeployment: (id: string) => request<{ ok: true }>(`/api/deployments/${id}`, json("DELETE")),
};
