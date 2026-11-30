// No database needed: the point is what runLoop does when every database call fails.
import type { PrismaClient } from "@ctm/db";
import { describe, expect, it } from "vitest";
import { runLoop } from "../src/runner.ts";

/** A prisma whose every call rejects, like a database that just became unreachable. */
function unreachablePrisma(): PrismaClient {
  const down = () => Promise.reject(new Error("connection refused"));
  return {
    $queryRaw: down,
    job: { findMany: down },
  } as unknown as PrismaClient;
}

describe("runLoop when the database is unreachable", () => {
  it("logs the errors and keeps running instead of rejecting, then stops on abort", async () => {
    const logs: string[] = [];
    const stop = new AbortController();
    const deps = { prisma: unreachablePrisma(), storage: {} as never, log: (l: string) => logs.push(l) };

    const loop = runLoop(deps, { signal: stop.signal, pollMs: 5 });
    // Let it run for several polls; if it were going to crash it would have by now.
    await new Promise((r) => setTimeout(r, 100));
    stop.abort();
    await expect(loop).resolves.toBeUndefined();

    expect(logs.some((l) => l.startsWith("recover error:") && l.includes("connection refused"))).toBe(true);
    expect(logs.filter((l) => l.startsWith("runner error:")).length).toBeGreaterThan(1);
  });
});
