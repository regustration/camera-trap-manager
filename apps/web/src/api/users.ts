import type { Role } from "./auth";
import { json, request } from "./client";

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  disabled: boolean;
  isSuperuser: boolean;
  /** false = account created without a password yet (cannot log in). */
  hasPassword: boolean;
  projects: Array<{ id: string; name: string; role: Role }>;
}

export const usersApi = {
  users: () => request<UserRow[]>("/api/users"),
  createUser: (email: string, password: string, name: string) =>
    request<{ id: string }>("/api/users", json("POST", { email, password, name: name || undefined })),
  updateUser: (id: string, patch: { name?: string; disabled?: boolean; isSuperuser?: boolean }) =>
    request<{ ok: true }>(`/api/users/${id}`, json("PATCH", patch)),
  resetUserPassword: (id: string, password: string) =>
    request<{ ok: true }>(`/api/users/${id}/password`, json("POST", { password })),
};
