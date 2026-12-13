import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const actor: Actor = {
  spaceId: "space-test",
  userId: "user-test",
  email: "user@example.test",
  isDeploymentOwner: false,
};

const target = { botId: "bot-1", subThreadId: "sub-1" };
const message = { ...target, messageId: "message-1" };

function client() {
  const router = createRouter({
    prisma: {
      space: { findUnique: async () => null },
      $queryRaw: vi.fn().mockResolvedValue([{ bypass: null }]),
    },
    env: { webOrigin: "http://localhost:5173", defaultProvider: "fake", defaultModel: "fake" },
    dataDir: "/tmp/thread-sub-thread-test",
  } as unknown as RouterDeps);
  return createRouterClient(router, { context: { actor } }).threads as unknown as Record<
    string,
    (input: unknown) => Promise<unknown>
  >;
}

const REFUSED = "This is not available in a thread";

/** Whether the route gets past its sub-thread check; the stub database fails it right after. */
async function allowed(route: string, input: unknown) {
  try {
    await client()[route]?.(input);
  } catch (error) {
    return !(error instanceof Error && error.message.includes(REFUSED));
  }
  return true;
}

describe("routes that work inside a sub-thread", () => {
  const groups: Record<string, Array<[string, unknown]>> = {
    "reading and pins": [
      ["pins", target],
      ["setPin", { ...message, pinned: true }],
      ["exportMarkdown", target],
    ],
    "message actions": [
      ["react", { ...message, reaction: "👍", clientNonce: "nonce-1" }],
      ["skipImage", { ...message, artifactId: "artifact-1" }],
    ],
    runs: [
      ["stop", target],
      ["retry", { ...target, runId: "run-1" }],
      ["stopHelper", message],
      ["followUp", { ...target, text: "hi", clientNonce: "nonce-2" }],
    ],
    "read state": [
      ["markRead", target],
      ["markUnread", target],
      ["snooze", { ...target, until: null }],
    ],
  };
  for (const [group, routes] of Object.entries(groups)) {
    it(`allows a sub-thread on ${group}`, async () => {
      for (const [route, input] of routes) expect(await allowed(route, input), route).toBe(true);
    });
  }

  it("keeps whole-chat routes to the main chat", async () => {
    expect(await allowed("clear", target)).toBe(false);
  });
});
