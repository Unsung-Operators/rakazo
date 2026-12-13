import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { deliverWebhookEvent } from "./webhook-inbound.js";

const target = { bot: { id: "bot-1", spaceId: "sp-1", userId: "u-1" }, threadId: "main-1" };
const routine = (name: string, threadMode?: "main" | "new" | "keyed") => ({
  memberUserId: null,
  name,
  prompt: `${name} prompt`,
  modelProvider: null,
  modelId: null,
  thinkingLevel: null,
  ...(threadMode ? { threadMode } : {}),
});

function setup(landed: unknown = null) {
  let next = 0;
  const create = vi.fn(async (_args: { data: Record<string, unknown> }) => ({
    id: `sub-${++next}`,
  }));
  const prisma = {
    message: { findFirst: vi.fn(async () => landed) },
    thread: {
      findFirst: vi.fn(async () => ({ id: "main-1", memberUserId: null })),
      create,
    },
  } as unknown as PrismaClient;
  const sendUserMessage = vi.fn(async (input: { threadId: string; prompt?: string }) => ({
    messageId: `m-${input.threadId}`,
    runId: `r-${input.threadId}`,
    seq: 1,
  }));
  const enqueue = vi.fn(async () => undefined);
  const deps = { prisma, events: { sendUserMessage }, jobs: { enqueue } };
  return { deps, create, sendUserMessage, enqueue };
}

describe("deliverWebhookEvent thread mode", () => {
  it("sends a main-mode routine into the owner's chat, as before", async () => {
    const { deps, create, sendUserMessage } = setup();
    await deliverWebhookEvent(deps, target, {
      prompt: "event",
      routines: [routine("A", "main")],
      source: "webhook",
    });
    expect(create).not.toHaveBeenCalled();
    expect(sendUserMessage).toHaveBeenCalledOnce();
    expect(sendUserMessage.mock.calls[0]?.[0].threadId).toBe("main-1");
  });

  it("treats a routine with no mode as main", async () => {
    const { deps, create, sendUserMessage } = setup();
    await deliverWebhookEvent(deps, target, {
      prompt: "event",
      routines: [routine("A")],
      source: "webhook",
    });
    expect(create).not.toHaveBeenCalled();
    expect(sendUserMessage.mock.calls[0]?.[0].threadId).toBe("main-1");
  });

  it("opens a fresh sub-thread under the owner's chat for a new-mode routine", async () => {
    const { deps, create, sendUserMessage } = setup();
    const result = await deliverWebhookEvent(deps, target, {
      prompt: "event",
      routines: [routine("A", "new")],
      source: "webhook",
    });
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0]?.[0].data).toMatchObject({
      spaceId: "sp-1",
      parentThreadId: "main-1",
      key: null,
    });
    expect(sendUserMessage.mock.calls[0]?.[0].threadId).toBe("sub-1");
    expect(result).toMatchObject({ ok: true, runId: "r-sub-1" });
  });

  it("falls back to a fresh thread for a keyed routine when the event has no key", async () => {
    const { deps, create, sendUserMessage } = setup();
    await deliverWebhookEvent(deps, target, {
      prompt: "event",
      routines: [routine("A", "keyed")],
      source: "webhook",
    });
    expect(create).toHaveBeenCalledOnce();
    expect(sendUserMessage.mock.calls[0]?.[0].threadId).toBe("sub-1");
  });

  it("splits a delivery by mode: chat routines share one message, others get a thread each", async () => {
    const { deps, create, sendUserMessage } = setup();
    await deliverWebhookEvent(deps, target, {
      prompt: "event",
      routines: [routine("A", "main"), routine("B", "new"), routine("C", "new")],
      source: "webhook",
    });
    expect(create).toHaveBeenCalledTimes(2);
    const threads = sendUserMessage.mock.calls.map((call) => call[0].threadId);
    expect(threads).toEqual(["main-1", "sub-1", "sub-2"]);
    const text = (index: number) => sendUserMessage.mock.calls[index]?.[0].prompt as string;
    expect(text(0)).toContain("A prompt");
    expect(text(0)).not.toContain("B prompt");
    expect(text(1)).toContain("B prompt");
    expect(text(2)).toContain("C prompt");
  });

  it("opens no second thread when the same delivery is retried", async () => {
    const { deps, create, sendUserMessage } = setup({ id: "landed" });
    const result = await deliverWebhookEvent(deps, target, {
      prompt: "event",
      routines: [routine("A", "new")],
      source: "webhook",
      idempotencyKey: "delivery-1",
    });
    expect(create).not.toHaveBeenCalled();
    expect(sendUserMessage).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, ignored: true });
  });
});
