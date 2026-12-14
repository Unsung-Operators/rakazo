import type { BackgroundJob } from "@rakazo/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import {
  holdRunForThreadSlot,
  parallelThreadsEnabled,
  startRunsWaitingForThreadSlot,
  THREAD_SLOT_WAIT_MS,
  threadSlotAvailable,
} from "./thread-slots.js";

const run = { id: "r-new", botId: "bot", threadId: "t-new" };
const now = new Date("2027-01-01T00:00:00Z");

function fakeDb(cap: number | null, workingThreads: string[]) {
  return {
    $queryRaw: vi.fn(async () => [{ maxParallelThreads: cap }]),
    run: {
      findMany: vi.fn(async () => workingThreads.map((threadId) => ({ threadId }))),
    },
  } as never;
}

afterEach(() => vi.unstubAllEnvs());

describe("thread slots", () => {
  it("lets any run start when the bot has no cap", async () => {
    expect(await threadSlotAvailable(fakeDb(null, ["a", "b", "c"]), run, now)).toBe(true);
  });

  it("respects the cap: a new thread waits once the cap's worth of threads are working", async () => {
    expect(await threadSlotAvailable(fakeDb(2, ["a"]), run, now)).toBe(true);
    expect(await threadSlotAvailable(fakeDb(2, ["a", "b"]), run, now)).toBe(false);
    expect(await threadSlotAvailable(fakeDb(1, ["a"]), run, now)).toBe(false);
  });

  it("takes no extra slot for a thread that already has a run working", async () => {
    expect(await threadSlotAvailable(fakeDb(1, ["t-new"]), run, now)).toBe(true);
    expect(await threadSlotAvailable(fakeDb(2, ["a", "t-new"]), run, now)).toBe(true);
  });

  it("ignores the stored cap when the feature flag is off", async () => {
    vi.stubEnv("RAKAZO_FEATURE_PARALLEL_THREADS", "false");
    expect(parallelThreadsEnabled()).toBe(false);
    expect(await threadSlotAvailable(fakeDb(1, ["a", "b"]), run, now)).toBe(true);
  });
});

function fakeDeps(opts: {
  cap: number | null;
  working: string[];
  queued: { id: string; threadId: string }[];
}) {
  const jobs: BackgroundJob[] = [];
  const deps = {
    prisma: {
      $queryRaw: async () => [{ maxParallelThreads: opts.cap }],
      run: {
        findMany: vi.fn(async (args: { where: { status?: string; trigger?: unknown } }) =>
          args.where.status === "queued"
            ? args.where.trigger && "in" in (args.where.trigger as object)
              ? opts.queued
              : []
            : opts.working.map((threadId) => ({ threadId })),
        ),
      },
    },
    jobs: { enqueue: async (job: BackgroundJob) => void jobs.push(job) },
  } as unknown as ExecutorDeps;
  return { deps, jobs };
}

describe("the queue drains", () => {
  it("wakes the oldest queued run of each thread when a slot frees", async () => {
    const { deps, jobs } = fakeDeps({
      cap: 2,
      working: [],
      queued: [
        { id: "q1", threadId: "t1" },
        { id: "q1b", threadId: "t1" },
        { id: "q2", threadId: "t2" },
      ],
    });
    await startRunsWaitingForThreadSlot(deps, "bot", "done");
    expect(jobs.map((job) => JSON.stringify(job))).toHaveLength(2);
    expect(JSON.stringify(jobs)).toContain("q1");
    expect(JSON.stringify(jobs)).toContain("q2");
  });

  it("wakes nothing when the bot has no cap", async () => {
    const { deps, jobs } = fakeDeps({
      cap: null,
      working: [],
      queued: [{ id: "q1", threadId: "t1" }],
    });
    await startRunsWaitingForThreadSlot(deps, "bot", "done");
    expect(jobs).toHaveLength(0);
  });

  it("holds a refused run with a backstop wake", async () => {
    const { deps, jobs } = fakeDeps({ cap: 1, working: ["a"], queued: [] });
    await holdRunForThreadSlot(deps, { ...run, status: "queued", startedAt: null, wakeAt: null });
    expect(jobs).toHaveLength(1);
    expect(THREAD_SLOT_WAIT_MS).toBeGreaterThan(0);
  });
});
