// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import SubThreads from "../../app/sub-threads";

const state = vi.hoisted(() => ({ push: vi.fn(), threads: [] as unknown[] }));
const text = (children?: ReactNode) => createElement("div", null, children);

vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ botId: "bot-1", name: "Helper" }),
  useRouter: () => ({ push: state.push }),
}));
vi.mock("react-native", () => ({
  ScrollView: ({ children }: { children?: ReactNode }) => text(children),
}));
vi.mock("./sub-threads", () => ({
  useSubThreads: () => ({ threads: state.threads, failed: false, retry: vi.fn() }),
}));
vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../native/native", () => ({ native: {} }));
vi.mock("../../components/ui/load-failure", () => ({ LoadFailure: () => text("failed") }));
vi.mock("../../components/ui/loading-indicator", () => ({
  LoadingIndicator: () => text("loading"),
}));
vi.mock("../../components/settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children?: ReactNode }) => text(children),
  SettingsLabel: ({ children }: { children?: ReactNode }) => text(children),
  SettingsRow: ({ title, onPress }: { title: string; onPress?: () => void }) =>
    createElement("button", { type: "button", onClick: onPress }, title),
}));

const thread = (threadId: string, title: string, closedAt: string | null) => ({
  threadId,
  title,
  key: null,
  closedAt,
  createdAt: "2026-01-01T00:00:00.000Z",
  messageCount: 2,
});

let host: HTMLElement | undefined;
afterEach(() => {
  host?.remove();
  state.push.mockClear();
});

it("lists open threads and opens one into its own screen", async () => {
  state.threads = [thread("t1", "Plan", null), thread("t2", "Old", "2026-01-02T00:00:00.000Z")];
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(host as HTMLElement).render(createElement(SubThreads)));
  const buttons = [...(host.querySelectorAll("button") ?? [])];
  expect(buttons.map((b) => b.textContent)).toEqual(["Plan", "Old"]);
  await act(async () => buttons[0]?.click());
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/sub-thread",
    params: { botId: "bot-1", threadId: "t1", name: "Helper" },
  });
});
