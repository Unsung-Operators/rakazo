import type { SubThreadView } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  splitSubThreads,
  subThreadLabel,
  subThreadName,
  threadsByParentMessage,
} from "./sub-thread-list.js";

const thread = (id: string, over: Partial<SubThreadView> = {}): SubThreadView => ({
  threadId: id,
  botId: "bot",
  parentThreadId: "main",
  parentMessageId: null,
  key: null,
  title: null,
  closedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  messageCount: 0,
  ...over,
});

describe("splitSubThreads", () => {
  it("keeps open and closed apart, newest first", () => {
    const { open, closed } = splitSubThreads([
      thread("a", { createdAt: "2026-01-01T00:00:00.000Z" }),
      thread("b", { createdAt: "2026-02-01T00:00:00.000Z" }),
      thread("c", { closedAt: "2026-03-01T00:00:00.000Z" }),
    ]);
    expect(open.map((item) => item.threadId)).toEqual(["b", "a"]);
    expect(closed.map((item) => item.threadId)).toEqual(["c"]);
  });
});

describe("subThreadName", () => {
  it("prefers the title, then the key, else null", () => {
    expect(subThreadName({ title: "Login bug", key: "PROJ-1" })).toBe("Login bug");
    expect(subThreadName({ title: " ", key: "PROJ-1" })).toBe("PROJ-1");
    expect(subThreadName({ title: null, key: null })).toBeNull();
  });
});

describe("threadsByParentMessage", () => {
  it("maps a message to the newest thread it started and skips parentless threads", () => {
    const map = threadsByParentMessage([
      thread("old", { parentMessageId: "m1", createdAt: "2026-01-01T00:00:00.000Z" }),
      thread("new", { parentMessageId: "m1", createdAt: "2026-02-01T00:00:00.000Z" }),
      thread("loose"),
    ]);
    expect(map.get("m1")?.threadId).toBe("new");
    expect(map.size).toBe(1);
  });
});

describe("subThreadLabel", () => {
  it("prefers the name, then the first line of the starting message, else null", () => {
    expect(subThreadLabel({ title: "Login bug", key: null }, "hello")).toBe("Login bug");
    expect(subThreadLabel({ title: null, key: null }, "  First line\nsecond")).toBe("First line");
    expect(subThreadLabel({ title: null, key: null }, "x".repeat(100))).toBe(`${"x".repeat(59)}…`);
    expect(subThreadLabel({ title: null, key: null }, "  ")).toBeNull();
    expect(subThreadLabel({ title: null, key: null })).toBeNull();
  });
});
