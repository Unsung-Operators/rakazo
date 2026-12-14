import { describe, expect, it } from "vitest";
import { clientFeatureEnabled, featureEnabled, resolveFeatureFlags } from "./features.js";

describe("feature flags", () => {
  it("defaults on when unset or empty", () => {
    expect(featureEnabled("parallel_threads", {})).toBe(true);
    expect(featureEnabled("parallel_threads", { RAKAZO_FEATURE_PARALLEL_THREADS: "" })).toBe(true);
  });
  it.each(["0", "false", "OFF", " no ", "disabled"])("turns off for %s", (value) => {
    expect(featureEnabled("parallel_threads", { RAKAZO_FEATURE_PARALLEL_THREADS: value })).toBe(
      false,
    );
    expect(resolveFeatureFlags({ RAKAZO_FEATURE_PARALLEL_THREADS: value }).parallel_threads).toBe(
      false,
    );
  });
  it("stays on for true and unknown values", () => {
    expect(featureEnabled("parallel_threads", { RAKAZO_FEATURE_PARALLEL_THREADS: "1" })).toBe(true);
  });
  it("clients default a missing flag to on", () => {
    expect(clientFeatureEnabled(undefined, "parallel_threads")).toBe(true);
    expect(clientFeatureEnabled({ parallel_threads: false }, "parallel_threads")).toBe(false);
  });
});
