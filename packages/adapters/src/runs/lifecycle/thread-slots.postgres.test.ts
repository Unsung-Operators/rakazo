import { randomUUID } from "node:crypto";
import type { BackgroundJob } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, provisionMessagingIdentity, runAsSystem } from "@rakazo/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { claimRun } from "./run-lifecycle.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

describePostgres("a bot's thread cap (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let identity: { userId: string; spaceId: string; botId: string; threadId: string };
  let deps: ExecutorDeps;
  const subThreads: string[] = [];
  const address = `thread-slots-${randomUUID()}@rakazo.test`;

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    const provisioned = await runAsSystem("thread slot fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    const { userId, spaceId, botId, threadId } = provisioned;
    identity = { userId, spaceId, botId, threadId };
  });
  beforeEach(async () => {
    await system.run.deleteMany({ where: { botId: identity.botId } });
    await system.bot.update({ where: { id: identity.botId }, data: { maxParallelThreads: null } });
    deps = {
      prisma: system,
      jobs: { enqueue: async (_job: BackgroundJob) => undefined },
      events: { notify: async () => undefined },
    } as unknown as ExecutorDeps;
  });
  afterEach(() => {
    delete process.env.RAKAZO_FEATURE_PARALLEL_THREADS;
  });
  afterAll(async () => {
    if (identity) {
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: identity.spaceId } });
      await system.user.deleteMany({ where: { id: identity.userId } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  async function newThread() {
    const thread = await system.thread.create({
      data: {
        spaceId: identity.spaceId,
        userId: identity.userId,
        parentThreadId: identity.threadId,
      },
    });
    subThreads.push(thread.id);
    return thread.id;
  }

  async function createRun(threadId: string, status: "queued" | "running") {
    const task = await system.task.create({
      data: { ...identity, threadId, prompt: "work", status: "queued" },
    });
    return system.run.create({
      data: {
        spaceId: identity.spaceId,
        botId: identity.botId,
        threadId,
        taskId: task.id,
        userId: identity.userId,
        trigger: "user",
        status,
        startedAt: status === "running" ? new Date() : undefined,
        leaseOwner: status === "running" ? "worker" : null,
        leaseFence: status === "running" ? 1 : 0,
        leaseExpiresAt: status === "running" ? new Date(Date.now() + 60_000) : null,
      },
    });
  }

  const cap = (maxParallelThreads: number | null) =>
    system.bot.update({ where: { id: identity.botId }, data: { maxParallelThreads } });

  it("starts any number of threads while the bot has no cap", async () => {
    await createRun(await newThread(), "running");
    await createRun(await newThread(), "running");
    const queued = await createRun(await newThread(), "queued");
    expect(await claimRun(deps, queued, "worker-2")).toBeDefined();
  });

  it("holds a run in a new thread once the cap's worth of threads are working", async () => {
    await cap(2);
    await createRun(await newThread(), "running");
    await createRun(await newThread(), "running");
    const queued = await createRun(await newThread(), "queued");
    expect(await claimRun(deps, queued, "worker-2")).toBeUndefined();
    expect((await system.run.findUniqueOrThrow({ where: { id: queued.id } })).status).toBe(
      "queued",
    );
  });

  it("starts the held run once a working thread finishes (the queue drains)", async () => {
    await cap(1);
    const working = await createRun(await newThread(), "running");
    const queued = await createRun(await newThread(), "queued");
    expect(await claimRun(deps, queued, "worker-2")).toBeUndefined();
    await system.run.update({ where: { id: working.id }, data: { status: "completed" } });
    expect(await claimRun(deps, queued, "worker-2")).toBeDefined();
  });

  it("frees the slot of a run whose lease expired", async () => {
    await cap(1);
    const crashed = await createRun(await newThread(), "running");
    await system.run.update({
      where: { id: crashed.id },
      data: { leaseExpiresAt: new Date(Date.now() - 1000) },
    });
    const queued = await createRun(await newThread(), "queued");
    expect(await claimRun(deps, queued, "worker-2")).toBeDefined();
  });

  it("never lets two claims take the last slot", async () => {
    await cap(1);
    const a = await createRun(await newThread(), "queued");
    const b = await createRun(await newThread(), "queued");
    const claims = await Promise.all([claimRun(deps, a, "w1"), claimRun(deps, b, "w2")]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it("ignores the cap when the feature flag is off", async () => {
    await cap(1);
    process.env.RAKAZO_FEATURE_PARALLEL_THREADS = "false";
    await createRun(await newThread(), "running");
    const queued = await createRun(await newThread(), "queued");
    expect(await claimRun(deps, queued, "worker-2")).toBeDefined();
  });
});
