import { featureEnabled } from "@rakazo/contracts";
import { PERSON_RUN_TRIGGERS } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { wakeRun } from "../wakeups/wake-run.js";

/** How long a run held back for a thread slot waits before it looks again if no run woke it. */
export const THREAD_SLOT_WAIT_MS = 30_000;

/** Most queued runs one released slot wakes; the claim itself enforces the cap. */
const WAKE_BATCH = 16;

/** The deployment's switch for the parallel-threads cap. Off: every bot runs as before the feature. */
export function parallelThreadsEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return featureEnabled("parallel_threads", env);
}

type SlotRun = { id: string; botId: string; threadId: string };

/**
 * Serialises slot decisions for one bot, so two claims never both take the last slot. Lock after
 * the thread row, like every other claim lock.
 */
async function lockBotForThreadSlots(tx: Prisma.TransactionClient, botId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM bots WHERE id = ${botId} FOR NO KEY UPDATE`;
}

/**
 * The bot's cap, or null when unlimited or the feature is off. A plain read of the one column, so
 * a bot without a cap costs no lock.
 */
async function threadCap(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  botId: string,
): Promise<number | null> {
  if (!parallelThreadsEnabled()) return null;
  const rows = await db.$queryRaw<{ maxParallelThreads?: number | null }[]>`
    SELECT "maxParallelThreads" FROM bots WHERE id = ${botId}`;
  const cap = Array.isArray(rows) ? rows[0]?.maxParallelThreads : null;
  return typeof cap === "number" ? cap : null;
}

/**
 * Whether this run's thread may start work now: it already has a run working, or fewer threads
 * than the cap are working. A run whose lease expired holds nothing, so a crash frees its slot.
 */
export async function threadSlotAvailable(
  db: Pick<Prisma.TransactionClient, "$queryRaw" | "run">,
  run: SlotRun,
  now: Date,
  lockFirst = false,
): Promise<boolean> {
  const cap = await threadCap(db, run.botId);
  if (cap === null) return true;
  if (lockFirst) await lockBotForThreadSlots(db as Prisma.TransactionClient, run.botId);
  const working = await db.run.findMany({
    where: {
      botId: run.botId,
      id: { not: run.id },
      status: { in: ["leased", "running"] },
      leaseExpiresAt: { gt: now },
    },
    distinct: ["threadId"],
    select: { threadId: true },
  });
  if (working.some((other) => other.threadId === run.threadId)) return true;
  return working.length < cap;
}

/** After a refused claim: a queued run the cap holds back looks again soon. */
export function holdRunForThreadSlot(
  deps: ExecutorDeps,
  run: SlotRun & { status: string; startedAt: Date | null; wakeAt: Date | null },
): Promise<void> {
  // The executor loop has no tenant of its own, so the slot count reads as the system.
  return runAsSystem("hold a queued run for a thread slot", () => holdQueuedRun(deps, run));
}

async function holdQueuedRun(
  deps: ExecutorDeps,
  run: SlotRun & { status: string; startedAt: Date | null; wakeAt: Date | null },
): Promise<void> {
  if (run.status !== "queued" || run.startedAt) return;
  const now = new Date();
  if (run.wakeAt && run.wakeAt > now) return;
  if (await threadSlotAvailable(deps.prisma, run, now)) return;
  await wakeRun(deps.jobs, run.id, { at: new Date(now.getTime() + THREAD_SLOT_WAIT_MS) });
  // A slot freed before the wake time was saved found nothing to start.
  if (await threadSlotAvailable(deps.prisma, run, new Date())) await wakeRun(deps.jobs, run.id);
}

/**
 * A run stopped working: queued runs of this bot that its cap held back may start now. One per
 * thread, people before background work, oldest first.
 */
export async function startRunsWaitingForThreadSlot(
  deps: ExecutorDeps,
  botId: string,
  releasedBy: string,
): Promise<void> {
  if ((await threadCap(deps.prisma, botId)) === null) return;
  const due = {
    botId,
    status: "queued" as const,
    id: { not: releasedBy },
    startedAt: null,
    OR: [{ wakeAt: null }, { wakeAt: { lte: new Date() } }],
  };
  const order = [{ createdAt: "asc" as const }, { id: "asc" as const }];
  const people = await deps.prisma.run.findMany({
    where: { ...due, trigger: { in: [...PERSON_RUN_TRIGGERS] } },
    orderBy: order,
    distinct: ["threadId"],
    take: WAKE_BATCH,
    select: { id: true, threadId: true },
  });
  const background = await deps.prisma.run.findMany({
    where: { ...due, trigger: { notIn: [...PERSON_RUN_TRIGGERS] } },
    orderBy: order,
    distinct: ["threadId"],
    take: WAKE_BATCH,
    select: { id: true, threadId: true },
  });
  const seen = new Set<string>();
  for (const next of [...people, ...background]) {
    if (seen.has(next.threadId) || seen.size >= WAKE_BATCH) continue;
    seen.add(next.threadId);
    await wakeRun(deps.jobs, next.id);
  }
}
