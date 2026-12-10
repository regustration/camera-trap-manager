import { json, request } from "./client";

export type Role = "VIEWER" | "EDITOR" | "ADMIN";

export interface MeResponse {
  user: { id: string; email: string; name: string | null; isSuperuser: boolean };
  /** Import features this server runs. Off on a public server: the pages are hidden and the API answers 404. */
  capabilities: { inbox: boolean; upload: boolean };
  projects: Array<{ id: string; name: string; description: string | null; role: Role }>;
}

export const authApi = {
  login: (email: string, password: string) => request<MeResponse>("/api/auth/login", json("POST", { email, password })),
  logout: () => request<{ ok: true }>("/api/auth/logout", json("POST")),
  me: () => request<MeResponse>("/api/auth/me"),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>("/api/auth/password", json("POST", { currentPassword, newPassword })),
};
