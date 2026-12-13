import { createRouterClient, ORPCError } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

// Every route stops at its target lookup, so this pins which routes accept a sub-thread.
const seen: Array<{ allowSubThread?: boolean } | undefined> = [];
vi.mock("../threads/thread-target.js", async (original) => ({
  ...(await original<typeof import("../threads/thread-target.js")>()),
  resolveThreadTarget: async (
    _prisma: unknown,
    _actor: unknown,
    _input: unknown,
    options?: { allowSubThread?: boolean },
  ) => {
    seen.push(options);
    throw new ORPCError("BAD_REQUEST", { message: "stop-at-target" });
  },
}));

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

async function allowed(route: string, input: unknown) {
  seen.length = 0;
  try {
    await client()[route]?.(input);
  } catch {
    // The mocked target lookup ends every route here.
  }
  expect(seen, `${route} never resolved its target`).toHaveLength(1);
  return seen[0]?.allowSubThread === true;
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
