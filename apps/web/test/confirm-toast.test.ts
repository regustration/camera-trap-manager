import { beforeEach, describe, expect, it, vi } from "vitest";
import { answerConfirm, askConfirm, confirmState } from "../src/lib/confirm";
import { dismissToast, toast, toasts } from "../src/lib/toast";

describe("askConfirm", () => {
  beforeEach(() => answerConfirm(false));
  it("resolves with the answer and closes", async () => {
    const p = askConfirm({ title: "刪除？" });
    expect(confirmState.open).toBe(true);
    answerConfirm(true);
    await expect(p).resolves.toBe(true);
    expect(confirmState.open).toBe(false);
    expect(confirmState.options).toEqual({ title: "刪除？" });
  });
  it("ends the earlier question as cancelled when a newer one replaces it", async () => {
    const first = askConfirm({ title: "一" });
    const second = askConfirm({ title: "二" });
    await expect(first).resolves.toBe(false);
    expect(confirmState.options?.title).toBe("二");
    answerConfirm(true);
    await expect(second).resolves.toBe(true);
  });
  it("treats a second answer as nothing", async () => {
    const p = askConfirm({ title: "x" });
    answerConfirm(false);
    answerConfirm(true);
    await expect(p).resolves.toBe(false);
  });
});

describe("toast", () => {
  it("queues once per call, in order, and can be dismissed", () => {
    vi.useFakeTimers();
    toasts.splice(0);
    toast("已儲存");
    toast("失敗", "error");
    expect(toasts.map((t) => [t.text, t.kind])).toEqual([["已儲存", "ok"], ["失敗", "error"]]);
    dismissToast(toasts[0]!.id);
    expect(toasts).toHaveLength(1);
    vi.runAllTimers();
    expect(toasts).toHaveLength(0);
    vi.useRealTimers();
  });
});
