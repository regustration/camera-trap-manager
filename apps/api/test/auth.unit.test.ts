import { describe, expect, it } from "vitest";
import { FailureLimiter } from "../src/auth/rate-limit.ts";
import { hashPassword, validatePassword, verifyPassword } from "../src/auth/password.ts";

describe("password hashing", () => {
  it("verifies the right password and rejects the wrong one", async () => {
    const h = await hashPassword("correct horse battery");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("correct horse batterY", h)).toBe(false);
  });

  it("salts every hash", async () => {
    const [a, b] = await Promise.all([hashPassword("same password!"), hashPassword("same password!")]);
    expect(a).not.toBe(b);
  });

  it("never verifies an account without a password or a malformed hash", async () => {
    expect(await verifyPassword("anything", "!")).toBe(false);
    expect(await verifyPassword("anything", "")).toBe(false);
    expect(await verifyPassword("anything", "scrypt$1$2$3$x")).toBe(false);
  });

  it("treats canonically-equivalent unicode as the same password", async () => {
    const h = await hashPassword("café-password");
    expect(await verifyPassword("café-password", h)).toBe(true);
  });
});

describe("validatePassword", () => {
  it("enforces length and rejects a single repeated character", () => {
    expect(validatePassword("short")).toMatch(/至少/);
    expect(validatePassword("aaaaaaaaaaaa")).toMatch(/同一個字元/);
    expect(validatePassword("x".repeat(201))).toMatch(/不可超過/);
    expect(validatePassword("long enough pass")).toBeNull();
  });
});

describe("FailureLimiter", () => {
  it("blocks after max failures, then recovers when the window passes", () => {
    let t = 0;
    const l = new FailureLimiter(3, 60_000, () => t);
    expect(l.retryAfterSec("k")).toBe(0);
    l.fail("k");
    l.fail("k");
    expect(l.retryAfterSec("k")).toBe(0);
    l.fail("k");
    expect(l.retryAfterSec("k")).toBe(60);
    t = 30_000;
    expect(l.retryAfterSec("k")).toBe(30);
    t = 60_001;
    expect(l.retryAfterSec("k")).toBe(0);
  });

  it("keys are independent and reset clears", () => {
    const l = new FailureLimiter(1, 60_000, () => 0);
    l.fail("a");
    expect(l.retryAfterSec("a")).toBeGreaterThan(0);
    expect(l.retryAfterSec("b")).toBe(0);
    l.reset("a");
    expect(l.retryAfterSec("a")).toBe(0);
  });
});
