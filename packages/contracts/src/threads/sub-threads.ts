import { oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../ids.js";

export const SUB_THREAD_KEY_MAX_LENGTH = 200;
export const SUB_THREAD_TITLE_MAX_LENGTH = 200;

/** A thread that branches from a bot's chat and keeps its own history and summary. */
const SubThreadSchema = z.object({
  threadId: Id,
  botId: Id,
  parentThreadId: Id,
  /** The message in the main chat it branched from. */
  parentMessageId: Id.nullable(),
  /** The caller-defined name that finds this thread again; unique per chat. */
  key: z.string().nullable(),
  title: z.string().nullable(),
  /** Null while open; closed threads stay readable and reopen when new work arrives. */
  closedAt: z.string().nullable(),
  createdAt: z.string(),
  messageCount: z.number().int().nonnegative(),
  /** Whether a run is working in this thread or waits for a slot; absent when idle or the feature is off. */
  runState: z.enum(["running", "queued"]).nullable().optional(),
  /** When the last message was written; absent for a thread with none. */
  lastActivityAt: z.string().nullable().optional(),
});
export type SubThreadView = z.infer<typeof SubThreadSchema>;

const threadRef = z.object({ threadId: Id });

export const subThreadsRpc = {
  subThreads: {
    /** Starts a thread in the caller's chat with the bot, optionally from one of its messages. */
    create: oc
      .input(
        z.object({
          botId: Id,
          parentMessageId: Id.optional(),
          key: z.string().trim().min(1).max(SUB_THREAD_KEY_MAX_LENGTH).optional(),
          title: z.string().trim().min(1).max(SUB_THREAD_TITLE_MAX_LENGTH).optional(),
        }),
      )
      .output(SubThreadSchema),
    list: oc
      .input(
        z.object({
          botId: Id,
          state: z.enum(["open", "closed", "all"]).optional(),
          key: z.string().trim().min(1).max(SUB_THREAD_KEY_MAX_LENGTH).optional(),
        }),
      )
      .output(z.array(SubThreadSchema)),
    /** The open threads of every bot chat the caller can read: what the sidebar lists. */
    listOpen: oc.input(z.object({})).output(z.array(SubThreadSchema)),
    get: oc.input(threadRef).output(SubThreadSchema),
    rename: oc
      .input(threadRef.extend({ title: z.string().trim().min(1).max(SUB_THREAD_TITLE_MAX_LENGTH) }))
      .output(SubThreadSchema),
    close: oc.input(threadRef).output(SubThreadSchema),
    reopen: oc.input(threadRef).output(SubThreadSchema),
  },
};
