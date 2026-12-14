import { afterEach, describe, expect, it, vi } from "vitest";
import { parseBotSettingsPatch, parseMaxParallelThreads } from "./update-bot-patch.js";

describe("maxParallelThreads in update_bot", () => {
  it("reads numbers, numeric text and unlimited", () => {
    expect(parseMaxParallelThreads(3)).toEqual({ value: 3 });
    expect(parseMaxParallelThreads("4")).toEqual({ value: 4 });
    expect(parseMaxParallelThreads("Unlimited")).toEqual({ value: null });
    expect(parseMaxParallelThreads(undefined)).toEqual({ value: undefined });
  });

  it("refuses values outside 1 to 64", () => {
    for (const bad of [0, 65, 1.5, "many"])
      expect(parseMaxParallelThreads(bad)).toHaveProperty("error");
  });

  it("puts the cap in the settings patch, and null lifts it", () => {
    const bot = { id: "b", disabledBuiltinTools: [] };
    expect(parseBotSettingsPatch({ maxParallelThreads: "2" }, bot)).toEqual({
      patch: { maxParallelThreads: 2 },
    });
    expect(parseBotSettingsPatch({ maxParallelThreads: "unlimited" }, bot)).toEqual({
      patch: { maxParallelThreads: null },
    });
  });
});

describe("maxParallelThreads with the feature flag off", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("rejects the setting in update_bot", () => {
    vi.stubEnv("RAKAZO_FEATURE_PARALLEL_THREADS", "false");
    expect(parseMaxParallelThreads(2)).toEqual({
      error: "Parallel threads is turned off on this server.",
    });
    expect(
      parseBotSettingsPatch({ maxParallelThreads: 2 }, { id: "b", disabledBuiltinTools: [] }),
    ).toHaveProperty("error");
  });

  it("still accepts an absent value", () => {
    vi.stubEnv("RAKAZO_FEATURE_PARALLEL_THREADS", "false");
    expect(parseMaxParallelThreads(undefined)).toEqual({ value: undefined });
  });
});
