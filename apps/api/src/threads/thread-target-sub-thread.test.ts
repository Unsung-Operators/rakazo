import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveThreadTarget } from "./thread-target.js";

const actor = { spaceId: "sp-1", userId: "u-1" } as Actor;

function prismaWith(found: { id: string } | null) {
  const findFirst = vi.fn(async (_args: { where: Record<string, unknown> }) => found);
  const bot = {
    findFirst: vi.fn(async () => ({ id: "bot-1", spaceId: "sp-1", thread: { id: "main-1" } })),
  };
  return { prisma: { thread: { findFirst }, bot } as unknown as PrismaClient, findFirst };
}

describe("resolveThreadTarget with a sub-thread", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuses a thread when this server has threads switched off", async () => {
    vi.stubEnv("RAKAZO_FEATURE_SUB_THREADS", "false");
    const { prisma, findFirst } = prismaWith({ id: "sub-1" });
    await expect(
      resolveThreadTarget(
        prisma,
        actor,
        { botId: "bot-1", subThreadId: "sub-1" },
        { allowSubThread: true },
      ),
    ).rejects.toThrow("turned off");
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("targets the sub-thread of the caller's own chat with the bot", async () => {
    const { prisma, findFirst } = prismaWith({ id: "sub-1" });
    const target = await resolveThreadTarget(
      prisma,
      actor,
      { botId: "bot-1", subThreadId: "sub-1" },
      { allowSubThread: true },
    );
    expect(target).toMatchObject({
      kind: "bot",
      botId: "bot-1",
      threadId: "sub-1",
      subThread: true,
    });
    expect(findFirst.mock.calls[0]?.[0]?.where).toMatchObject({
      id: "sub-1",
      spaceId: "sp-1",
      parentThreadId: "main-1",
    });
  });

  it("answers a thread that is not the caller's as not found", async () => {
    const { prisma } = prismaWith(null);
    await expect(
      resolveThreadTarget(
        prisma,
        actor,
        { botId: "bot-1", subThreadId: "other" },
        { allowSubThread: true },
      ),
    ).rejects.toThrow("Thread not found");
  });

  it("refuses a thread on a call that did not opt in", async () => {
    const { prisma, findFirst } = prismaWith({ id: "sub-1" });
    await expect(
      resolveThreadTarget(prisma, actor, { botId: "bot-1", subThreadId: "sub-1" }),
    ).rejects.toThrow("not available in a thread");
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("still resolves the main chat when no thread is named", async () => {
    const { prisma, findFirst } = prismaWith(null);
    const target = await resolveThreadTarget(prisma, actor, { botId: "bot-1" });
    expect(target).toMatchObject({ threadId: "main-1" });
    expect(findFirst).not.toHaveBeenCalled();
  });
});
