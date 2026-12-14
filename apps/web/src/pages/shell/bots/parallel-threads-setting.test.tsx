// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ update: vi.fn(), list: vi.fn(), get: vi.fn() }));
vi.mock("../../../lib/query/rpc", () => {
  const rpc = { bots: api };
  return { rpc, rpcForSpace: () => rpc, createSpaceRpc: () => rpc, selectedSpaceId: () => null };
});

import { ParallelThreadsSetting } from "./parallel-threads-setting";

let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.loadAndActivate({ locale: "en", messages: {} });
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => host.remove());

async function show(maxParallelThreads: number | null) {
  await act(async () =>
    createRoot(host).render(
      <I18nProvider i18n={i18n}>
        <QueryClientProvider client={new QueryClient()}>
          <ParallelThreadsSetting bot={{ id: "b", maxParallelThreads }} />
        </QueryClientProvider>
      </I18nProvider>,
    ),
  );
}

it("shows Unlimited when the bot has no cap", async () => {
  await show(null);
  expect(host.textContent).toContain("Parallel threads");
  expect(host.textContent).toContain("Unlimited");
});

it("shows the cap, even one the picker does not list", async () => {
  await show(5);
  expect(host.textContent).toContain("5");
  expect(host.textContent).not.toContain("Unlimited");
});
