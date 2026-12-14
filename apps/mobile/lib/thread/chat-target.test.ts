import { describe, expect, it } from "vitest";
import { chatCapabilities, chatKey, chatRpcTarget, chatScreenParams } from "./chat-target";

describe("chat target", () => {
  it("keys a main chat by its bot and a thread by bot and thread", () => {
    expect(chatKey({ botId: "b" })).toBe("b");
    expect(chatKey({ botId: "b", subThreadId: "t" })).toBe("b/t");
    expect(chatKey({ groupId: "g" })).toBe("g");
    expect(chatKey({})).toBeUndefined();
  });

  it("addresses a thread through the bot with its thread id", () => {
    expect(chatRpcTarget({ botId: "b" })).toEqual({ botId: "b" });
    expect(chatRpcTarget({ botId: "b", subThreadId: "t" })).toEqual({
      botId: "b",
      subThreadId: "t",
    });
    expect(chatRpcTarget({ groupId: "g" })).toEqual({ groupId: "g" });
  });

  it("hides calls, threads and attachments, and shows the bar, in a thread", () => {
    expect(chatCapabilities({ botId: "b" })).toMatchObject({
      canCall: true,
      showMainChatBar: false,
    });
    expect(chatCapabilities({ botId: "b", subThreadId: "t" })).toEqual({
      canCall: false,
      canOpenThreads: false,
      canAttach: false,
      canSaveOffline: false,
      showMainChatBar: true,
    });
  });
});

describe("chatScreenParams", () => {
  it("addresses the main chat without a subThreadId and a thread with one", () => {
    expect(chatScreenParams("b1", "Bot")).toEqual({ botId: "b1", name: "Bot" });
    expect(chatScreenParams("b1", undefined, "t1")).toEqual({ botId: "b1", subThreadId: "t1" });
  });
});
