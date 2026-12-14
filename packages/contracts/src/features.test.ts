import { describe, expect, it } from "vitest";
import {
  clientFeatureEnabled,
  FEATURE_FLAG_ENV,
  FEATURE_FLAGS,
  featureEnabled,
  resolveFeatureFlags,
} from "./features.js";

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

describe("every flag", () => {
  it.each(FEATURE_FLAGS)("%s reads its own variable, independent of the others", (flag) => {
    const off = { [FEATURE_FLAG_ENV[flag]]: "false" };
    const resolved = resolveFeatureFlags(off);
    expect(resolved[flag]).toBe(false);
    for (const other of FEATURE_FLAGS.filter((f) => f !== flag)) expect(resolved[other]).toBe(true);
    expect(resolveFeatureFlags({})[flag]).toBe(true);
  });
});
