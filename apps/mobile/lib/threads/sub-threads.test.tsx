// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../query/query";
import {
  useReplyInThread,
  useSubThreadActions,
  useSubThreadMessages,
  useSubThreads,
} from "./sub-threads";

const scope = vi.hoisted(() => ({ rpc: vi.fn(), changes: vi.fn() }));
vi.mock("../api/api", () => ({
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space-a",
  captureApiRequestContext: async () => ({
    apiBase: "https://app.example.test",
    sessionGeneration: 1,
    headers: { "x-rakazo-space-id": "space-a" },
  }),
  rpc: scope.rpc,
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../api/roster-signals", () => ({ useSpaceChanges: scope.changes }));

type Lists = ReturnType<typeof useSubThreads>;
type Messages = ReturnType<typeof useSubThreadMessages>;
type Actions = ReturnType<typeof useSubThreadActions>;
let list: Lists | undefined;
let thread: Messages | undefined;
let actions: Actions | undefined;
const failed = vi.fn();
const sent = vi.fn();

function Screen({ closed, botId = "bot-1" }: { closed: boolean; botId?: string }) {
  list = useSubThreads(botId);
  thread = useSubThreadMessages(botId, "t-1");
  actions = useSubThreadActions(botId, "t-1", closed, thread.staleKeys, {
    send: { onSaved: sent, onFailed: failed },
    rename: { onFailed: failed },
    toggle: { onFailed: failed },
  });
  return null;
}

const calls = () => scope.rpc.mock.calls.map(([name, input]) => [name, input]);
let container: HTMLDivElement;
let root: Root;
async function render(props: { closed: boolean; botId?: string }) {
  await act(async () => root.render(<Screen {...props} />));
  await act(flush);
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.clear();
  list = thread = actions = undefined;
  failed.mockReset();
  sent.mockReset();
  scope.changes.mockReset();
  scope.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name === "subThreads/list") return [{ id: "t-1", title: "Plan" }];
    if (name === "subThreads/get") return { id: "t-1", title: "Plan" };
    if (name === "threads/get") return { messages: [{ id: "m-1" }] };
    return {};
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("sub-thread reads", () => {
  it("lists a bot's open and closed threads", async () => {
    await render({ closed: false });
    expect(list?.threads).toEqual([{ id: "t-1", title: "Plan" }]);
    expect(calls()).toContainEqual(["subThreads/list", { botId: "bot-1", state: "all" }]);
    expect(list?.failed).toBe(false);
  });

  it("reads a thread and its messages, and follows run changes", async () => {
    await render({ closed: false });
    expect(thread?.loaded).toBe(true);
    expect(thread?.messages).toEqual([{ id: "m-1" }]);
    expect(calls()).toContainEqual(["threads/get", { botId: "bot-1", subThreadId: "t-1" }]);
    expect(scope.changes).toHaveBeenCalledWith("runs", expect.any(Function), expect.any(Boolean));
  });

  it("reads nothing without a bot", async () => {
    await render({ closed: false, botId: "" });
    expect(calls().filter(([name]) => name === "subThreads/list")).toEqual([]);
    expect(list?.threads).toBeUndefined();
  });

  it("reports a failed read", async () => {
    scope.rpc.mockRejectedValue(new Error("offline"));
    await render({ closed: false });
    expect(list?.failed).toBe(true);
    expect(thread?.failed).toBe(true);
    expect(thread?.loaded).toBe(false);
  });
});

describe("useSubThreadActions", () => {
  it("sends text into the thread", async () => {
    await render({ closed: false });
    await act(async () => actions?.send.run("hello"));
    await act(flush);
    expect(calls()).toContainEqual([
      "threads/send",
      { botId: "bot-1", subThreadId: "t-1", text: "hello" },
    ]);
    expect(sent).toHaveBeenCalled();
  });

  it("renames the thread", async () => {
    await render({ closed: false });
    await act(async () => actions?.rename.run("New"));
    await act(flush);
    expect(calls()).toContainEqual(["subThreads/rename", { threadId: "t-1", title: "New" }]);
  });

  it("closes an open thread and reopens a closed one", async () => {
    await render({ closed: false });
    await act(async () => actions?.toggle.run());
    await act(flush);
    expect(calls()).toContainEqual(["subThreads/close", { threadId: "t-1" }]);
    await render({ closed: true });
    await act(async () => actions?.toggle.run());
    await act(flush);
    expect(calls()).toContainEqual(["subThreads/reopen", { threadId: "t-1" }]);
  });

  it("rereads the thread after a save", async () => {
    await render({ closed: false });
    const before = calls().filter(([name]) => name === "threads/get").length;
    await act(async () => actions?.send.run("again"));
    await act(flush);
    expect(calls().filter(([name]) => name === "threads/get").length).toBeGreaterThan(before);
  });

  it("reports a failed save", async () => {
    await render({ closed: false });
    scope.rpc.mockRejectedValueOnce(new Error("no"));
    await act(async () => actions?.rename.run("X"));
    await act(flush);
    expect(failed).toHaveBeenCalled();
  });
});

describe("useReplyInThread", () => {
  let reply: ReturnType<typeof useReplyInThread>;
  const open = vi.fn();
  function Chat({ botId }: { botId?: string }) {
    reply = useReplyInThread(botId, open, failed);
    return null;
  }
  const mount = async (botId?: string) => {
    open.mockReset();
    await act(async () => root.render(<Chat botId={botId} />));
    await act(flush);
  };

  it("opens the thread a message already started", async () => {
    scope.rpc.mockImplementation(async (name: string) =>
      name === "subThreads/list"
        ? [{ threadId: "t-9", parentMessageId: "m-1", createdAt: "2026-01-01T00:00:00Z" }]
        : {},
    );
    await mount("bot-1");
    await act(async () => reply?.("m-1"));
    expect(open).toHaveBeenCalledWith("t-9");
    expect(calls().map(([name]) => name)).not.toContain("subThreads/create");
  });

  it("starts a thread from a message and opens it", async () => {
    scope.rpc.mockImplementation(async (name: string) =>
      name === "subThreads/create" ? { threadId: "t-new" } : [],
    );
    await mount("bot-1");
    await act(async () => reply?.("m-2"));
    await act(flush);
    expect(calls()).toContainEqual([
      "subThreads/create",
      { botId: "bot-1", parentMessageId: "m-2" },
    ]);
    expect(open).toHaveBeenCalledWith("t-new");
  });

  it("reports a thread that could not be started", async () => {
    scope.rpc.mockImplementation(async (name: string) => {
      if (name === "subThreads/create") throw new Error("no");
      return [];
    });
    await mount("bot-1");
    await act(async () => reply?.("m-2"));
    await act(flush);
    expect(failed).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("is not offered without a bot", async () => {
    await mount(undefined);
    expect(reply).toBeUndefined();
  });
});
