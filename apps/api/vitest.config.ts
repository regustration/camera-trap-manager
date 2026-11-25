import { defineConfig } from "vitest/config";

// Integration tests share one Postgres database, so test files must not run in parallel.
export default defineConfig({ test: { fileParallelism: false, testTimeout: 60_000, hookTimeout: 60_000 } });
