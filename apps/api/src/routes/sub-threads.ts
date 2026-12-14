import { assertFeatureEnabled } from "@rakazo/adapters";
import type { Actor, SubThreadView } from "@rakazo/contracts";
import { clientFeatureEnabled } from "@rakazo/contracts";
import type { SubThread } from "@rakazo/db";
import {
  closeSubThread,
  createSubThread,
  getSubThread,
  listSubThreads,
  renameSubThread,
  reopenSubThread,
  subThreadRunStates,
} from "@rakazo/db";
import { resolveThreadTarget } from "../threads/thread-target.js";
import type { RouterContext } from "./context.js";

function view(thread: SubThread, runState?: "running" | "queued"): SubThreadView {
  return {
    threadId: thread.id,
    botId: thread.botId,
    parentThreadId: thread.parentThreadId,
    parentMessageId: thread.parentMessageId,
    key: thread.key,
    title: thread.title,
    closedAt: thread.closedAt?.toISOString() ?? null,
    createdAt: thread.createdAt.toISOString(),
    messageCount: thread.messageCount,
    ...(runState ? { runState } : {}),
  };
}

/** Sub-threads follow their chat's access: the caller must reach the bot and, if private, own it. */
export function subThreadsRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  const { prisma } = deps;
  /** Reads a sub-thread, refusing one whose bot the caller can no longer reach. */
  const reachable = async (actor: Actor, threadId: string) => {
    assertFeatureEnabled("sub_threads");
    const thread = await getSubThread(prisma, actor, threadId);
    await resolveThreadTarget(prisma, actor, { botId: thread.botId });
    return thread;
  };
  return {
    subThreads: {
      create: authed.subThreads.create.handler(async ({ context, input }) => {
        assertFeatureEnabled("sub_threads");
        if (input.key !== undefined) assertFeatureEnabled("thread_keys");
        const { actor } = context;
        const parent = await resolveThreadTarget(prisma, actor, { botId: input.botId });
        return view(
          await createSubThread(prisma, actor, {
            parentThreadId: parent.threadId,
            parentMessageId: input.parentMessageId,
            key: input.key,
            title: input.title,
          }),
        );
      }),
      list: authed.subThreads.list.handler(async ({ context, input }) => {
        assertFeatureEnabled("sub_threads");
        if (input.key !== undefined) assertFeatureEnabled("thread_keys");
        const parent = await resolveThreadTarget(prisma, context.actor, { botId: input.botId });
        const threads = await listSubThreads(prisma, context.actor, {
          parentThreadId: parent.threadId,
          state: input.state,
          key: input.key,
        });
        // Running and queued status belongs to parallel threads: off, the list is as before.
        const states = !clientFeatureEnabled(deps.env?.features, "parallel_threads")
          ? new Map<string, "running" | "queued">()
          : await subThreadRunStates(
              prisma,
              threads.map((thread) => thread.id),
            );
        return threads.map((thread) => view(thread, states.get(thread.id)));
      }),
      get: authed.subThreads.get.handler(async ({ context, input }) =>
        view(await reachable(context.actor, input.threadId)),
      ),
      rename: authed.subThreads.rename.handler(async ({ context, input }) => {
        await reachable(context.actor, input.threadId);
        return view(await renameSubThread(prisma, context.actor, input.threadId, input.title));
      }),
      close: authed.subThreads.close.handler(async ({ context, input }) => {
        await reachable(context.actor, input.threadId);
        return view(await closeSubThread(prisma, context.actor, input.threadId));
      }),
      reopen: authed.subThreads.reopen.handler(async ({ context, input }) => {
        await reachable(context.actor, input.threadId);
        return view(await reopenSubThread(prisma, context.actor, input.threadId));
      }),
    },
  };
}
