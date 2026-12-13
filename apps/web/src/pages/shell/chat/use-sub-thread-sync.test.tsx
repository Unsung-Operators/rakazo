// @vitest-environment jsdom

import type { ThreadSnapshot } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSubThreadSync } from "./use-sub-thread-sync";

const get = vi.fn();
const subscribe = vi.fn();

vi.mock("../../../lib/query/query", () => ({
  useSpaceQueries: () => ({
    threads: {
      get: {
        queryOptions: ({
          input,
          enabled,
        }: {
          input: { botId: string; subThreadId: string };
          enabled?: boolean;
        }) => ({
          queryKey: ["threads", "get", input],
          queryFn: () => get(input),
          enabled,
        }),
      },
    },
  }),
}));
vi.mock("../../../lib/query/space-rpc", () => {
  const rpc = { threads: { subscribe: (...args: unknown[]) => subscribe(...args) } };
  return { useSpaceRpc: () => rpc };
});

const snapshot = (cursor: number, text: string): ThreadSnapshot =>
  ({
    threadId: "sub",
    cursor,
    olderCursor: null,
    messages: [{ id: `m${cursor}`, role: "user", blocks: [{ kind: "text", text }] }],
  }) as unknown as ThreadSnapshot;

let root: Root;
let container: HTMLDivElement;
let latest: ReturnType<typeof useSubThreadSync>;

function Probe({ subThreadId }: { subThreadId: string | undefined }) {
  latest = useSubThreadSync({ botId: "bot", subThreadId, streamReplies: true });
  return null;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  get.mockReset();
  subscribe.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(subThreadId: string | undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <Probe subThreadId={subThreadId} />
      </QueryClientProvider>,
    ),
  );
  // Let the first read settle and the stream open.
  await act(async () => {
    await flush();
  });
}

it("stays idle without a thread", async () => {
  await render(undefined);
  expect(get).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
  expect(latest.snapshot).toBeNull();
});

it("reads the thread, follows it from the first cursor, and re-reads on each event", async () => {
  get.mockResolvedValueOnce(snapshot(3, "one")).mockResolvedValue(snapshot(4, "two"));
  const gate = deferred();
  subscribe.mockImplementation(async () => ({
    async *[Symbol.asyncIterator]() {
      await gate.promise;
      yield { id: "e" };
      await deferred().promise;
    },
  }));
  await render("sub");
  expect(get).toHaveBeenCalledWith({ botId: "bot", subThreadId: "sub" });
  expect(latest.snapshot?.cursor).toBe(3);
  expect(subscribe).toHaveBeenCalledWith(
    { botId: "bot", subThreadId: "sub", cursor: 3 },
    expect.anything(),
  );
  await act(async () => {
    gate.resolve();
    await vi.waitFor(() => expect(latest.snapshot?.cursor).toBe(4));
  });
  // The stream was not restarted from the newer cursor.
  expect(subscribe).toHaveBeenCalledTimes(1);
});

it("reports a failed first read", async () => {
  get.mockRejectedValue(new Error("down"));
  await render("sub");
  expect(latest.failed).toBe(true);
  expect(subscribe).not.toHaveBeenCalled();
});
