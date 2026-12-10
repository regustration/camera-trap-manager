import type { Role } from "./auth";
import { json, request } from "./client";

export interface Member {
  userId: string;
  email: string;
  name: string | null;
  role: Role;
  disabled: boolean;
}

export const projectsApi = {
  createProject: (name: string, description: string) =>
    request<{ id: string }>("/api/projects", json("POST", { name, description })),
  updateProject: (id: string, name: string, description: string) =>
    request<{ ok: true }>(`/api/projects/${id}`, json("PATCH", { name, description })),
  deleteProject: (id: string) => request<{ ok: true }>(`/api/projects/${id}`, json("DELETE")),
  members: (projectId: string) => request<Member[]>(`/api/projects/${projectId}/members`),
  /** `newAccount` creates the account too (initial password required); omit it to add an existing account. */
  addMember: (projectId: string, email: string, role: Role, newAccount?: { password: string; name?: string }) =>
    request<{ ok: true }>(`/api/projects/${projectId}/members`, json("POST", { email, role, ...newAccount })),
  setMemberRole: (projectId: string, userId: string, role: Role) =>
    request<{ ok: true }>(`/api/projects/${projectId}/members/${userId}`, json("PATCH", { role })),
  removeMember: (projectId: string, userId: string) =>
    request<{ ok: true }>(`/api/projects/${projectId}/members/${userId}`, json("DELETE")),
};
