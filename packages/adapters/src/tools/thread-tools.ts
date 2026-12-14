import type { ConnectorTool } from "@rakazo/adapter-kit";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { closeSubThread } from "@rakazo/db";
import { FEATURE_OFF_MESSAGE, serverFeatureEnabled } from "../features.js";

export const CLOSE_THREAD_TOOL = "close_thread";

export const closeThreadTool: ConnectorTool = {
  name: CLOSE_THREAD_TOOL,
  description:
    "Close a sub-thread once its task is finished, so it leaves the thread list. With no arguments it closes the thread this run is in. Pass threadId to close another sub-thread of yours in the same chat. A closed thread stays readable and opens again by itself when new work arrives in it, so closing never loses anything. Finish your reply as usual: the current run is not interrupted. The main chat cannot be closed.",
  inputSchema: {
    type: "object",
    properties: {
      threadId: {
        type: "string",
        description: "Another sub-thread of this chat to close. Defaults to the current thread.",
      },
    },
  },
};

type CloseThreadContext = {
  prisma: Pick<PrismaClient, "thread">;
  spaceId: string;
  userId: string;
  botId: string;
  /** The thread the run is in: a main chat or one of its sub-threads. */
  thread: { id: string; parentThreadId: string | null };
  env?: Readonly<Record<string, string | undefined>>;
};

/** Whether this server offers close_thread: its own flag, which also needs sub-threads. */
export function closeThreadToolEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return serverFeatureEnabled("thread_close_tool", env);
}

/**
 * Closes a sub-thread for a bot. It may close the thread it runs in, or another sub-thread of the
 * same chat; the actor is the run's user, so the thread must be one that user can see. Closing
 * only stamps `closedAt`, so a run still working in the thread finishes normally.
 */
export async function closeThreadFromTool(
  ctx: CloseThreadContext,
  args: { threadId?: unknown },
): Promise<{ closed: true; threadId: string } | { error: string }> {
  if (!closeThreadToolEnabled(ctx.env)) return { error: FEATURE_OFF_MESSAGE.thread_close_tool };
  const given = typeof args.threadId === "string" ? args.threadId.trim() : "";
  const targetId = given || ctx.thread.id;
  if (!given && !ctx.thread.parentThreadId)
    return {
      error: "This is the main chat, which cannot be closed. Only sub-threads can be closed.",
    };
  // The chat whose sub-threads this bot may close: the main chat of the current thread.
  const mainChatId = ctx.thread.parentThreadId ?? ctx.thread.id;
  const target = await ctx.prisma.thread.findFirst({
    where: { id: targetId, spaceId: ctx.spaceId },
    select: {
      id: true,
      parentThreadId: true,
      closedAt: true,
      parentThread: { select: { botId: true, memberBotId: true } },
    },
  });
  if (!target) return { error: "Thread not found." };
  if (!target.parentThreadId)
    return {
      error: "That is a main chat, which cannot be closed. Only sub-threads can be closed.",
    };
  if (target.parentThreadId !== mainChatId)
    return {
      error:
        "That thread belongs to a different chat. You can close only sub-threads of this chat.",
    };
  const owner = target.parentThread?.botId ?? target.parentThread?.memberBotId;
  if (owner !== ctx.botId) return { error: "That thread belongs to a different bot." };
  if (target.closedAt) return { error: "That thread is already closed." };
  try {
    await closeSubThread(ctx.prisma, { spaceId: ctx.spaceId, userId: ctx.userId }, target.id);
  } catch (error) {
    if (error instanceof ClientError) return { error: error.message };
    throw error;
  }
  return { closed: true, threadId: target.id };
}
