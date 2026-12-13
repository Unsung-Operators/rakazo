import { describe, expect, it } from "vitest";
import { chatCapabilities, sameTarget, targetInput, targetKey } from "./chat-target";

describe("chat target", () => {
  it("keys a main chat by its bot alone", () => {
    expect(targetKey({ botId: "b1" })).toBe("b1");
    expect(targetKey({ botId: "b1", subThreadId: undefined })).toBe("b1");
  });

  it("keys a thread apart from its main chat and from other threads", () => {
    const keys = new Set([
      targetKey({ botId: "b1" }),
      targetKey({ botId: "b1", subThreadId: "t1" }),
      targetKey({ botId: "b1", subThreadId: "t2" }),
      targetKey({ botId: "b2", subThreadId: "t1" }),
    ]);
    expect(keys.size).toBe(4);
  });

  it("compares targets by key", () => {
    expect(sameTarget({ botId: "b1" }, { botId: "b1" })).toBe(true);
    expect(sameTarget({ botId: "b1" }, { botId: "b1", subThreadId: "t" })).toBe(false);
    expect(sameTarget(undefined, undefined)).toBe(true);
    expect(sameTarget(undefined, { botId: "b1" })).toBe(false);
  });

  it("addresses a main chat with the bare bot input", () => {
    expect(targetInput({ botId: "b1" })).toEqual({ botId: "b1" });
    expect(targetInput({ botId: "b1", subThreadId: "t" })).toEqual({
      botId: "b1",
      subThreadId: "t",
    });
  });

  it("allows everything in a main chat", () => {
    expect(chatCapabilities({ botId: "b1" })).toEqual({
      canClear: true,
      canCall: true,
      canOpenThreads: true,
      canAttach: true,
      showMainChatBar: false,
    });
  });

  it("hides clear and call and shows the main-chat bar in a thread", () => {
    expect(chatCapabilities({ botId: "b1", subThreadId: "t" })).toEqual({
      canClear: false,
      canCall: false,
      canOpenThreads: false,
      canAttach: false,
      showMainChatBar: true,
    });
  });
});
