// Which import features this server runs, and the guard that keeps a public server from running them.
// See docs/split-architecture.md §7.2.
//
//   INBOX_DIR       set  -> the inbox exists (API routes, and the worker scans it)
//   UPLOAD_ENABLED  "false" / "0" / "off" / "no" -> the web upload routes are not registered
//   PUBLIC_MODE     "true" -> refuse to start if either feature is on (a copied .env must not open them by accident)

export interface ImportFeatures {
  inbox: boolean;
  upload: boolean;
}

/** Everything on: what an app built without options gets (tests, a single machine without configuration). */
export const ALL_FEATURES: ImportFeatures = { inbox: true, upload: true };

const OFF = new Set(["false", "0", "off", "no"]);

export function importFeatures(env: NodeJS.ProcessEnv = process.env): ImportFeatures {
  return {
    inbox: !!env.INBOX_DIR?.trim(),
    upload: !OFF.has((env.UPLOAD_ENABLED ?? "").trim().toLowerCase()),
  };
}

export const isPublicMode = (env: NodeJS.ProcessEnv = process.env) => (env.PUBLIC_MODE ?? "").trim().toLowerCase() === "true";

/**
 * What is wrong with this configuration for a public server (empty = fine, or not in public mode).
 * The worker only scans the inbox, so only the API cares about the upload switch.
 */
export function publicModeProblems(scope: "api" | "worker", env: NodeJS.ProcessEnv = process.env): string[] {
  if (!isPublicMode(env)) return [];
  const f = importFeatures(env);
  const problems: string[] = [];
  if (f.inbox) problems.push("INBOX_DIR is set: the inbox must stay off on a public server (unset INBOX_DIR)");
  if (scope === "api" && f.upload) problems.push("web upload is on: set UPLOAD_ENABLED=false on a public server");
  return problems;
}

/** Throws with every problem listed, so the process exits at startup instead of serving an import feature. */
export function assertPublicModeSafe(scope: "api" | "worker", env: NodeJS.ProcessEnv = process.env): void {
  const problems = publicModeProblems(scope, env);
  if (problems.length) throw new Error(`PUBLIC_MODE=true but this server would run import features:\n- ${problems.join("\n- ")}`);
}
