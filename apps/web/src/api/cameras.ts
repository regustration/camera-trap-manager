import { json, request } from "./client";

export interface Camera {
  id: string;
  name: string;
  brand: string;
  model: string | null;
  serial: string | null;
  overlayName: string | null;
  note: string | null;
  deploymentCount: number;
}

export interface CameraInput {
  name: string;
  brand: string;
  model?: string | null;
  serial?: string | null;
  overlayName?: string | null;
  note?: string | null;
}

export const camerasApi = {
  cameras: (projectId: string) => request<Camera[]>(`/api/projects/${projectId}/cameras`),
  addCamera: (projectId: string, body: CameraInput) =>
    request<Camera>(`/api/projects/${projectId}/cameras`, json("POST", body)),
  updateCamera: (id: string, body: CameraInput) => request<{ ok: true }>(`/api/cameras/${id}`, json("PATCH", body)),
  deleteCamera: (id: string) => request<{ ok: true }>(`/api/cameras/${id}`, json("DELETE")),
};
