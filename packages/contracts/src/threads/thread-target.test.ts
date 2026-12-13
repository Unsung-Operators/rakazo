import { describe, expect, it } from "vitest";
import { threadTarget } from "./thread-send.js";

describe("threadTarget", () => {
  it("takes a thread only with a bot", () => {
    expect(threadTarget.safeParse({ botId: "b", subThreadId: "s" }).success).toBe(true);
    expect(threadTarget.safeParse({ groupId: "g", subThreadId: "s" }).success).toBe(false);
    expect(threadTarget.safeParse({ botId: "b" }).success).toBe(true);
  });
});
