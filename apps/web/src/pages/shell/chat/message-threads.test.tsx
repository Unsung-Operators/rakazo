// @vitest-environment jsdom

import type { SubThreadView, ThreadMessage } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import type { SubThreadsModel } from "./message-threads";
import { SubThreadMarker, SubThreadsContext } from "./message-threads";
import { ChatBodySlot, ChatComposerSlot, SubThreadChatHost } from "./sub-thread-chat";
import { SubThreadListView } from "./sub-thread-list-view";
import { SubThreadBar } from "./sub-thread-view";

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

const message: ThreadMessage = {
  id: "m1",
  threadId: "main",
  seq: 1,
  role: "bot",
  createdAt: "2026-01-01T00:00:00.000Z",
  blocks: [{ kind: "text", text: "hello" }],
};

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("lists open threads and keeps closed ones collapsed", async () => {
  const onOpen = vi.fn();
  await act(async () =>
    root.render(
      <SubThreadListView
        threads={[
          thread("a", { title: "Login bug", messageCount: 3 }),
          thread("b", { key: "PROJ-1", closedAt: "2026-02-01T00:00:00.000Z" }),
        ]}
        onOpen={onOpen}
      />,
    ),
  );
  const rows = [...container.querySelectorAll<HTMLElement>('[data-testid="sub-thread-row"]')];
  expect(rows.map((row) => row.textContent)).toEqual(["Login bug3", "PROJ-1" + "0"]);
  expect(
    container.querySelector("[data-slot=disclosure] button")?.getAttribute("aria-expanded"),
  ).toBe("false");
  await act(async () => rows[0]?.click());
  expect(onOpen).toHaveBeenCalledWith("a");
});

it("says how to start a thread when there are none", async () => {
  await act(async () => root.render(<SubThreadListView threads={[]} onOpen={vi.fn()} />));
  expect(container.textContent).toContain("Reply in thread");
});

it("marks the message that started a thread and opens it on click", async () => {
  const open = vi.fn();
  const rememberQuote = vi.fn();
  const started = thread("t1", { parentMessageId: "m1", messageCount: 4 });
  const model: SubThreadsModel = {
    threads: [started],
    startedBy: new Map([["m1", started]]),
    replyInThread: vi.fn(),
    open,
    rememberQuote,
  };
  await act(async () =>
    root.render(
      <SubThreadsContext value={model}>
        <SubThreadMarker message={message} />
        <SubThreadMarker message={{ ...message, id: "m2" }} />
      </SubThreadsContext>,
    ),
  );
  const markers = container.querySelectorAll<HTMLElement>('[data-testid="sub-thread-marker"]');
  expect(markers).toHaveLength(1);
  await act(async () => markers[0]?.click());
  expect(open).toHaveBeenCalledWith("t1");
  expect(rememberQuote).toHaveBeenCalledWith("m1", "hello");
});

it("renders no marker outside a chat that has threads", async () => {
  await act(async () => root.render(<SubThreadMarker message={message} />));
  expect(container.querySelector('[data-testid="sub-thread-marker"]')).toBeNull();
});

it("shows the main chat's body and composer while no thread is open", async () => {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <SpaceRpcProvider spaceId="space">
          <SubThreadChatHost
            botId="bot"
            thread={undefined}
            env={undefined}
            listKey={[]}
            onBack={vi.fn()}
          >
            <ChatBodySlot>
              <p>main body</p>
            </ChatBodySlot>
            <ChatComposerSlot>
              <p>main composer</p>
            </ChatComposerSlot>
          </SubThreadChatHost>
        </SpaceRpcProvider>
      </QueryClientProvider>,
    ),
  );
  expect(container.textContent).toContain("main body");
  expect(container.textContent).toContain("main composer");
});

it("offers the way back, a rename and close or reopen above an open thread", async () => {
  const onBack = vi.fn();
  const onRename = vi.fn();
  const onToggleClosed = vi.fn();
  await act(async () =>
    root.render(
      <SubThreadBar
        thread={thread("t1", { title: "Login bug" })}
        quote="the parent message"
        pending={false}
        onBack={onBack}
        onRename={onRename}
        onToggleClosed={onToggleClosed}
      />,
    ),
  );
  expect(container.querySelector('[data-testid="sub-thread-quote"]')?.textContent).toBe(
    "the parent message",
  );
  await act(async () =>
    container.querySelector<HTMLElement>('[data-testid="sub-thread-back"]')?.click(),
  );
  expect(onBack).toHaveBeenCalledTimes(1);
  const buttons = [...container.querySelectorAll<HTMLButtonElement>("button")];
  await act(async () => buttons.find((button) => button.textContent === "Close thread")?.click());
  expect(onToggleClosed).toHaveBeenCalledTimes(1);
});
