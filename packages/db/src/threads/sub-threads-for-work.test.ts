import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { closeSubThreadForWork, openSubThreadForWork } from "./sub-threads.js";

const input = { spaceId: "sp", userId: "u", parentThreadId: "main", key: "PROJ-1", title: "T" };

function fake(opts: { keyed?: { id: string } | null; raceWinner?: { id: string } }) {
  let keyedReads = 0;
  const findFirst = vi.fn(async (args: { where: { key?: string; id?: string } }) => {
    if (args.where.key) {
      keyedReads += 1;
      if (opts.raceWinner && keyedReads > 1) return opts.raceWinner;
      return opts.keyed ?? null;
    }
    return { id: "main", memberUserId: "member" };
  });
  const create = vi.fn(async (_args: { data: Record<string, unknown> }) => {
    if (opts.raceWinner) throw Object.assign(new Error("unique"), { code: "P2002" });
    return { id: "new-1" };
  });
  return { prisma: { thread: { findFirst, create } } as unknown as PrismaClient, create };
}

describe("openSubThreadForWork", () => {
  it("creates a thread under the parent, copying its member", async () => {
    const { prisma, create } = fake({});
    expect(await openSubThreadForWork(prisma, input)).toEqual({ id: "new-1", created: true });
    expect(create.mock.calls[0]?.[0].data).toMatchObject({
      parentThreadId: "main",
      memberUserId: "member",
      key: "PROJ-1",
    });
  });

  it("finds the thread a key already names without creating one", async () => {
    const { prisma, create } = fake({ keyed: { id: "old" } });
    expect(await openSubThreadForWork(prisma, input)).toEqual({ id: "old", created: false });
    expect(create).not.toHaveBeenCalled();
  });

  it("reads the winner's thread when two events with one key race", async () => {
    const { prisma } = fake({ raceWinner: { id: "winner" } });
    expect(await openSubThreadForWork(prisma, input)).toEqual({ id: "winner", created: false });
  });

  it("makes a fresh thread each time when there is no key", async () => {
    const { prisma, create } = fake({});
    await openSubThreadForWork(prisma, { ...input, key: undefined });
    await openSubThreadForWork(prisma, { ...input, key: null });
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0]?.[0].data.key).toBeNull();
  });

  it("refuses a parent that is not a bot's own chat", async () => {
    const prisma = {
      thread: { findFirst: vi.fn(async () => null), create: vi.fn() },
    } as unknown as PrismaClient;
    await expect(openSubThreadForWork(prisma, input)).rejects.toThrow("Thread not found");
  });
});

describe("closeSubThreadForWork", () => {
  it("only closes an open sub-thread", async () => {
    const updateMany = vi.fn(async (_args: { where: Record<string, unknown> }) => ({ count: 1 }));
    const prisma = { thread: { updateMany } } as unknown as PrismaClient;
    expect(await closeSubThreadForWork(prisma, { spaceId: "sp", threadId: "t" })).toBe(true);
    expect(updateMany.mock.calls[0]?.[0].where).toMatchObject({
      parentThreadId: { not: null },
      closedAt: null,
    });
  });
});
