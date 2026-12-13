import { describe, expect, it } from "vitest";
import { readHistoryDefaultScope } from "./history-search-scope.js";

describe("readHistoryDefaultScope", () => {
  it("reads the three scopes and treats anything else as the built-in this chat", () => {
    for (const scope of ["this_thread", "bot", "my_chats"])
      expect(readHistoryDefaultScope(scope)).toBe(scope);
    for (const other of [null, undefined, "", "all", "this_chat", 3])
      expect(readHistoryDefaultScope(other)).toBeNull();
  });
});
