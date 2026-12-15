import type { SubThreadView } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { orderOpenSubThreads } from "./sub-thread-order.js";

const thread = (id: string, over: Partial<SubThreadView> = {}): SubThreadView => ({
  threadId: id,
  botId: "bot",
  parentThreadId: "main",
  parentMessageId: null,
  key: null,
  title: id,
  closedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  messageCount: 0,
  ...over,
});
const ids = (list: SubThreadView[]) => list.map((item) => item.threadId);

describe("orderOpenSubThreads", () => {
  it("sorts alphabetically, ignoring case", () => {
    const list = [
      thread("b", { title: "banana" }),
      thread("a", { title: "Apple" }),
      thread("c", { title: "Cherry" }),
    ];
    expect(ids(orderOpenSubThreads(list))).toEqual(["a", "b", "c"]);
  });

  it("puts running and queued threads first, alphabetical among themselves", () => {
    const list = [
      thread("a", { title: "Alpha" }),
      thread("z", { title: "Zulu", runState: "running" }),
      thread("m", { title: "Mike", runState: "queued" }),
      thread("b", { title: "Bravo" }),
    ];
    expect(ids(orderOpenSubThreads(list))).toEqual(["m", "z", "a", "b"]);
  });

  it("drops a thread back to its alphabetical spot when its run ends", () => {
    const base = [thread("a", { title: "Alpha" }), thread("z", { title: "Zulu" })];
    expect(ids(orderOpenSubThreads([base[0]!, { ...base[1]!, runState: "running" }]))).toEqual([
      "z",
      "a",
    ]);
    expect(ids(orderOpenSubThreads(base))).toEqual(["a", "z"]);
  });

  it("puts untitled threads last, then by created time", () => {
    const list = [
      thread("u2", { title: null, createdAt: "2026-02-01T00:00:00.000Z" }),
      thread("z", { title: "Zulu" }),
      thread("u1", { title: null, createdAt: "2026-01-01T00:00:00.000Z" }),
      thread("a", { title: "Alpha" }),
    ];
    expect(ids(orderOpenSubThreads(list))).toEqual(["a", "z", "u1", "u2"]);
  });

  it("keeps the given order for equal names and leaves out closed threads", () => {
    const list = [
      thread("x1", { title: "Same" }),
      thread("gone", { title: "Aaa", closedAt: "2026-03-01T00:00:00.000Z" }),
      thread("x2", { title: "same" }),
    ];
    expect(ids(orderOpenSubThreads(list))).toEqual(["x1", "x2"]);
  });
});
