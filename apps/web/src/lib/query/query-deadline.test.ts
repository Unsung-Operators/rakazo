import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withQueryDeadline } from "./query-deadline";

const stalled = () => new Promise<never>(() => {});

describe("withQueryDeadline", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("rejects and aborts transport at the deadline even if transport never settles", async () => {
    const run = vi.fn((_signal: AbortSignal) => stalled());
    const result = withQueryDeadline(new AbortController().signal, 8_000, run);
    const rejection = expect(result).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(8_000);
    await rejection;
    expect(run.mock.calls[0]?.[0].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates cancellation and clears the timer", async () => {
    const parent = new AbortController();
    const run = vi.fn((_signal: AbortSignal) => stalled());
    const result = withQueryDeadline(parent.signal, 8_000, run);
    await Promise.resolve();
    parent.abort();
    await expect(result).rejects.toBe(parent.signal.reason);
    expect(run.mock.calls[0]?.[0].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns transport results and errors unchanged, clearing the timer", async () => {
    const parent = new AbortController();
    const error = new Error("RPC failed");
    await expect(withQueryDeadline(parent.signal, 8_000, async () => 42)).resolves.toBe(42);
    await expect(withQueryDeadline(parent.signal, 8_000, () => Promise.reject(error))).rejects.toBe(
      error,
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});
