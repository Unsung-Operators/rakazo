import { describe, expect, it } from "vitest";
import { defaultRoutineThreadMode, RoutineThreadModeSchema } from "./routine.js";

describe("defaultRoutineThreadMode", () => {
  it("starts webhook and Git routines in their own thread and keeps the rest in the chat", () => {
    expect(defaultRoutineThreadMode({ webhookEnabled: true })).toBe("new");
    expect(defaultRoutineThreadMode({ githubEnabled: true })).toBe("new");
    expect(defaultRoutineThreadMode({})).toBe("main");
  });

  it("accepts only the three modes", () => {
    expect(RoutineThreadModeSchema.safeParse("keyed").success).toBe(true);
    expect(RoutineThreadModeSchema.safeParse("other").success).toBe(false);
  });
});
