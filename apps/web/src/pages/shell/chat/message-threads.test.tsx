// @vitest-environment jsdom

import type { SubThreadView, ThreadMessage } from "@rakazo/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SubThreadsModel } from "./message-threads";
import {
  SubThreadBarSlot,
  SubThreadBody,
  SubThreadMarker,
  SubThreadsContext,
  SubThreadsMenu,
} from "./message-threads";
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

it("marks threads that are running or queued, and nothing for idle ones", async () => {
  await act(async () =>
    root.render(
      <SubThreadListView
        threads={[
          thread("a", { runState: "running" }),
          thread("b", { runState: "queued" }),
          thread("c"),
        ]}
        onOpen={vi.fn()}
      />,
    ),
  );
  expect(container.querySelectorAll('[data-testid="sub-thread-running"]')).toHaveLength(1);
  expect(container.querySelectorAll('[data-testid="sub-thread-queued"]')).toHaveLength(1);
  expect(container.querySelectorAll('[data-testid="sub-thread-row"]')).toHaveLength(3);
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
    openMain: vi.fn(),
    newThread: vi.fn(),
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

it("shows a bar only while a thread is open in place of the main chat", async () => {
  const back = vi.fn();
  const base: SubThreadsModel = {
    threads: [],
    startedBy: new Map(),
    replyInThread: vi.fn(),
    open: vi.fn(),
    openMain: vi.fn(),
    newThread: vi.fn(),
  };
  await act(async () =>
    root.render(
      <SubThreadsContext value={base}>
        <SubThreadBarSlot />
      </SubThreadsContext>,
    ),
  );
  expect(container.querySelector('[data-testid="sub-thread-bar"]')).toBeNull();
  const opened = {
    thread: thread("t1", { title: "Login bug" }),
    quote: undefined,
    pending: false,
    back,
    rename: vi.fn(),
    toggleClosed: vi.fn(),
  };
  await act(async () =>
    root.render(
      <SubThreadsContext value={{ ...base, opened }}>
        <SubThreadBarSlot />
      </SubThreadsContext>,
    ),
  );
  await act(async () =>
    container.querySelector<HTMLElement>('[data-testid="sub-thread-back"]')?.click(),
  );
  expect(back).toHaveBeenCalledTimes(1);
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
  await act(async () =>
    container.querySelector<HTMLElement>('[data-testid="sub-thread-actions"]')?.click(),
  );
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  await act(async () => items.find((item) => item.textContent === "Close thread")?.click());
  expect(onToggleClosed).toHaveBeenCalledTimes(1);
});

it("swaps the name for an input with the pencil: Enter saves, Escape cancels", async () => {
  const onRename = vi.fn();
  const render = () =>
    root.render(
      <SubThreadBar
        thread={thread("t1", { title: "Login bug" })}
        pending={false}
        onBack={vi.fn()}
        onRename={onRename}
        onToggleClosed={vi.fn()}
      />,
    );
  await act(async () => render());
  const pencil = () => container.querySelector<HTMLElement>('[data-testid="sub-thread-rename"]');
  const field = () =>
    container.querySelector<HTMLInputElement>('input[data-testid="sub-thread-title"]');
  expect(field()).toBeNull();
  await act(async () => pencil()?.click());
  const setValue = async (value: string) => {
    const input = field();
    if (!input) throw new Error("no input");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await setValue("Dropped");
  await act(async () =>
    field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
  );
  expect(onRename).not.toHaveBeenCalled();
  expect(field()).toBeNull();
  await act(async () => pencil()?.click());
  await setValue("Renamed");
  await act(async () => field()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(onRename).toHaveBeenCalledWith("Renamed");
});

it("shows an unnamed thread by the start of its first message", async () => {
  await act(async () =>
    root.render(
      <SubThreadBar
        thread={thread("t1")}
        quote={"Where is the invoice?\nsecond line"}
        pending={false}
        onBack={vi.fn()}
        onRename={vi.fn()}
        onToggleClosed={vi.fn()}
      />,
    ),
  );
  const title = container.querySelector<HTMLElement>('[data-testid="sub-thread-title"]');
  expect(title?.textContent).toBe("Where is the invoice?");
  await act(async () =>
    root.render(
      <SubThreadBar
        thread={thread("t1")}
        pending={false}
        onBack={vi.fn()}
        onRename={vi.fn()}
        onToggleClosed={vi.fn()}
      />,
    ),
  );
  expect(container.querySelector('[data-testid="sub-thread-title"]')?.textContent).toBe(
    "Untitled thread",
  );
});

it("lists the main chat first, marks the active entry and switches back", async () => {
  const onMain = vi.fn();
  const onOpen = vi.fn();
  const threads = [thread("a", { title: "Login bug" })];
  const render = (activeId?: string) =>
    root.render(
      <SubThreadListView threads={threads} onOpen={onOpen} onMain={onMain} activeId={activeId} />,
    );
  await act(async () => render("a"));
  const main = container.querySelector<HTMLElement>('[data-testid="sub-thread-main-row"]');
  const row = container.querySelector<HTMLElement>('[data-testid="sub-thread-row"]');
  expect(container.querySelector("button")).toBe(main);
  expect(main?.getAttribute("aria-current")).toBeNull();
  expect(row?.getAttribute("aria-current")).toBe("true");
  await act(async () => main?.click());
  expect(onMain).toHaveBeenCalledTimes(1);
  await act(async () => render(undefined));
  expect(
    container.querySelector('[data-testid="sub-thread-main-row"]')?.getAttribute("aria-current"),
  ).toBe("true");
  expect(
    container.querySelector('[data-testid="sub-thread-row"]')?.getAttribute("aria-current"),
  ).toBeNull();
});

it("offers the main chat even when the bot has no other thread", async () => {
  await act(async () =>
    root.render(<SubThreadListView threads={[]} onOpen={vi.fn()} onMain={vi.fn()} />),
  );
  expect(container.querySelector('[data-testid="sub-thread-main-row"]')).not.toBeNull();
});

it("closes the threads menu once a thread or the main chat is picked", async () => {
  const open = vi.fn();
  const openMain = vi.fn();
  const newThread = vi.fn();
  const model: SubThreadsModel = {
    threads: [thread("a", { title: "Login bug" })],
    startedBy: new Map(),
    replyInThread: vi.fn(),
    open,
    openMain,
    newThread,
    rememberQuote: vi.fn(),
  };
  await act(async () =>
    root.render(
      <SubThreadsContext value={model}>
        <SubThreadsMenu />
      </SubThreadsContext>,
    ),
  );
  const trigger = () => container.querySelector<HTMLElement>('[aria-label="Threads"]');
  const row = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  await act(async () => trigger()?.click());
  expect(row("sub-thread-row")).not.toBeNull();
  await act(async () => row("sub-thread-row")?.click());
  expect(open).toHaveBeenCalledWith("a");
  await vi.waitFor(() => expect(row("sub-thread-row")).toBeNull());
  await act(async () => trigger()?.click());
  await act(async () => row("sub-thread-main-row")?.click());
  expect(openMain).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(row("sub-thread-main-row")).toBeNull());
});

it("starts an empty thread from the menu, which also shows when the bot has no threads", async () => {
  const newThread = vi.fn();
  const model: SubThreadsModel = {
    threads: [],
    startedBy: new Map(),
    replyInThread: vi.fn(),
    open: vi.fn(),
    openMain: vi.fn(),
    newThread,
  };
  await act(async () =>
    root.render(
      <SubThreadsContext value={model}>
        <SubThreadsMenu />
      </SubThreadsContext>,
    ),
  );
  await act(async () => container.querySelector<HTMLElement>('[aria-label="Threads"]')?.click());
  const row = () => document.body.querySelector<HTMLElement>('[data-testid="sub-thread-new"]');
  expect(row()).not.toBeNull();
  await act(async () => row()?.click());
  expect(newThread).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(row()).toBeNull());
});

it("keeps the thread bar below the floating header and gives the transcript only a small gap", async () => {
  const model: SubThreadsModel = {
    threads: [],
    startedBy: new Map(),
    replyInThread: vi.fn(),
    open: vi.fn(),
    openMain: vi.fn(),
    newThread: vi.fn(),
    opened: {
      thread: thread("t1", { title: "Login bug" }),
      quote: undefined,
      pending: false,
      back: vi.fn(),
      rename: vi.fn(),
      toggleClosed: vi.fn(),
    },
  };
  await act(async () =>
    root.render(
      <SubThreadsContext value={model}>
        <SubThreadBarSlot />
        <SubThreadBody>
          <p data-testid="body" />
        </SubThreadBody>
      </SubThreadsContext>,
    ),
  );
  const wrapper = container.querySelector('[data-testid="body"]')?.parentElement;
  expect(wrapper?.style.getPropertyValue("--chat-top-clearance")).toBe("0.75rem");
});
