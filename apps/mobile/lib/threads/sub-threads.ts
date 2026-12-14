import type { SubThreadView } from "@rakazo/contracts";
import { clientFeatureEnabled } from "@rakazo/contracts";
import { threadsByParentMessage } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useCallback } from "react";
import { useSpaceChanges } from "../api/roster-signals";
import { queryClient, rpcQuery, useSave } from "../query/query";

/** Whether this server has threads on; a deployment can switch them off. */
export function useSubThreadsEnabled(): boolean {
  const me = useQuery(rpcQuery("me"), queryClient);
  return me.isSuccess && clientFeatureEnabled(me.data.features, "sub_threads");
}

/** A bot's threads (open and closed), read on focus and whenever runs change. */
export function useSubThreads(botId: string) {
  const enabled = useSubThreadsEnabled();
  const read = rpcQuery("subThreads/list", { botId, state: "all" });
  const query = useQuery({ ...read, enabled: Boolean(botId) && enabled }, queryClient);
  const { refetch } = query;
  useFocusEffect(
    useCallback(() => {
      if (botId) void refetch();
    }, [botId, refetch]),
  );
  useSpaceChanges("runs", refetch, useIsFocused() && Boolean(botId));
  return {
    threads: query.data as SubThreadView[] | undefined,
    failed: query.isError,
    retry: () => void refetch(),
    queryKey: read.queryKey,
  };
}

/** One thread's title and state, read on focus and whenever runs change. */
export function useSubThread(botId: string, threadId: string) {
  const meta = rpcQuery("subThreads/get", { threadId });
  const metaQuery = useQuery({ ...meta, enabled: Boolean(threadId) }, queryClient);
  const { refetch } = metaQuery;
  useFocusEffect(useCallback(() => void refetch(), [refetch]));
  useSpaceChanges("runs", refetch, useIsFocused() && Boolean(threadId));
  return {
    thread: metaQuery.data as SubThreadView | undefined,
    failed: metaQuery.isError,
    staleKeys: [meta.queryKey, rpcQuery("subThreads/list", { botId, state: "all" }).queryKey],
  };
}

type ThreadAction<T> = { onSaved?: () => void; onFailed: (error: unknown) => void } & { _t?: T };

/** Rename, and close or reopen, one thread; each refreshes the thread's reads. */
export function useSubThreadActions(
  threadId: string,
  closed: boolean,
  stale: ReturnType<typeof useSubThread>["staleKeys"],
  handlers: {
    rename: ThreadAction<string>;
    toggle: Pick<ThreadAction<void>, "onFailed">;
  },
) {
  const rename = useSave<string>({
    save: (next, rpc) => rpc("subThreads/rename", { threadId, title: next }),
    stale,
    ...handlers.rename,
  });
  const toggle = useSave<void>({
    save: (_input, rpc) => rpc(closed ? "subThreads/reopen" : "subThreads/close", { threadId }),
    stale,
    ...handlers.toggle,
  });
  return { rename, toggle };
}

/**
 * "Reply in thread" for a bot chat: opens the thread a message already started, or starts one
 * from it and opens that. Nothing is offered without a bot, so a group chat has no such action.
 */
export function useReplyInThread(
  botId: string | undefined,
  open: (threadId: string) => void,
  onFailed: (error: unknown) => void,
): ((messageId: string) => void) | undefined {
  const threadsOn = useSubThreadsEnabled();
  const { threads, queryKey } = useSubThreads(botId ?? "");
  const create = useSave<string, { threadId: string }>({
    save: (parentMessageId, rpc) =>
      rpc("subThreads/create", { botId: botId ?? "", parentMessageId }) as Promise<{
        threadId: string;
      }>,
    stale: [queryKey],
    onSaved: (created) => open(created.threadId),
    onFailed,
  });
  const started = threadsByParentMessage(threads ?? []);
  if (!botId || !threadsOn) return undefined;
  return (messageId) => {
    const existing = started.get(messageId);
    if (existing) open(existing.threadId);
    else if (!create.pending) create.run(messageId);
  };
}
