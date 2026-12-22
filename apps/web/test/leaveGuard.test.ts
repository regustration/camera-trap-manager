import { beforeEach, describe, expect, it } from "vitest";
import { answerConfirm, confirmState } from "../src/lib/confirm";
import { confirmLeave, dirtyDrafts, registerLeaveCheck, resetLeaveChecks } from "../src/lib/leaveGuard";
import { createLatest } from "../src/lib/latest";

describe("leave guard (review 05)", () => {
  beforeEach(() => resetLeaveChecks());

  it("does not ask when nothing is unsaved", async () => {
    registerLeaveCheck(() => ({ dirty: false, what: "標記表單" }));
    expect(await confirmLeave()).toBe(true);
    expect(confirmState.open).toBe(false);
  });

  it("asks once for several unsaved things, and cancelling keeps them", async () => {
    registerLeaveCheck(() => ({ dirty: true, what: "標記表單" }));
    registerLeaveCheck(() => ({ dirty: true, what: "報告文字" }));
    registerLeaveCheck(() => ({ dirty: false, what: "別的" }));
    const answer = confirmLeave();
    expect(confirmState.open).toBe(true);
    expect(confirmState.options?.message?.[0]).toContain("標記表單");
    expect(confirmState.options?.message?.[0]).toContain("報告文字");
    expect(confirmState.options?.cancelLabel).toBe("繼續編輯");
    answerConfirm(false);
    expect(await answer).toBe(false);
    expect(dirtyDrafts()).toHaveLength(2);
  });

  it("gives the go-ahead when the person gives the draft up, and a saved draft stops asking", async () => {
    let dirty = true;
    registerLeaveCheck(() => ({ dirty, what: "標記表單" }));
    const answer = confirmLeave();
    answerConfirm(true);
    expect(await answer).toBe(true);
    dirty = false;
    expect(await confirmLeave()).toBe(true);
    expect(confirmState.open).toBe(false);
  });

  it("unregistering removes the check", async () => {
    const off = registerLeaveCheck(() => ({ dirty: true, what: "x" }));
    off();
    expect(await confirmLeave()).toBe(true);
  });
});

describe("latest request wins (review 14)", () => {
  it("a later ticket makes the earlier one stale, and invalidate drops every open one", () => {
    const l = createLatest();
    const a = l.begin();
    const b = l.begin();
    expect(l.isCurrent(a)).toBe(false);
    expect(l.isCurrent(b)).toBe(true);
    l.invalidate();
    expect(l.isCurrent(b)).toBe(false);
  });

  it("project A answered late after B finished: only B's ticket may write", async () => {
    const l = createLatest();
    const written: string[] = [];
    const load = async (project: string, delay: number) => {
      const t = l.begin();
      await new Promise((r) => setTimeout(r, delay));
      if (l.isCurrent(t)) written.push(project);
    };
    await Promise.all([load("A", 30), load("B", 5)]);
    expect(written).toEqual(["B"]);
  });
});
