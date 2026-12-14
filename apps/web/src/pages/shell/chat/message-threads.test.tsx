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
} from "./message-threads";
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
