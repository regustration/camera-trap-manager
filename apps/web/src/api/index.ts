// The web app's whole view of the HTTP API. One module per domain (types + calls); this file glues them
// into the single `api` object and re-exports every type, so callers keep importing from "@/api".
import { authApi } from "./auth";
import { batchesApi } from "./batches";
import { camerasApi } from "./cameras";
import { correctionsApi } from "./corrections";
import { dashboardApi } from "./dashboard";
import { deploymentsApi } from "./deployments";
import { exportApi } from "./export";
import { importsApi } from "./imports";
import { mediaApi } from "./media";
import { observationsApi } from "./observations";
import { projectsApi } from "./projects";
import { reportsApi } from "./reports";
import { searchApi } from "./search";
import { speciesApi } from "./species";
import { statsApi } from "./stats";
import { taxaAdminApi } from "./taxa-admin";
import { tripsApi } from "./trips";
import { usersApi } from "./users";

export { ApiError, setUnauthorizedHandler } from "./client";
export type * from "./auth";
export type * from "./batches";
export type * from "./cameras";
export type * from "./corrections";
export type * from "./dashboard";
export type * from "./deployments";
export type * from "./export";
export type * from "./imports";
export type * from "./media";
export type * from "./observations";
export type * from "./projects";
export type * from "./reports";
export type * from "./search";
export type * from "./species";
export type * from "./stats";
export type * from "./taxa-admin";
export type * from "./trips";
export type * from "./users";

export const api = {
  ...authApi,
  ...usersApi,
  ...projectsApi,
  ...camerasApi,
  ...deploymentsApi,
  ...batchesApi,
  ...mediaApi,
  ...correctionsApi,
  ...observationsApi,
  ...speciesApi,
  ...searchApi,
  ...statsApi,
  ...taxaAdminApi,
  ...dashboardApi,
  ...reportsApi,
  ...importsApi,
  ...exportApi,
  ...tripsApi,
};
