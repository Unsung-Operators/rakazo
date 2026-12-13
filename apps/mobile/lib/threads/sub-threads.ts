import type { SubThreadView, ThreadMessage } from "@rakazo/contracts";
import { useQuery } from "@tanstack/react-query";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useCallback } from "react";
import { useSpaceChanges } from "../api/roster-signals";
import { queryClient, rpcQuery, useSave } from "../query/query";

/** A bot's threads (open and closed), read on focus and whenever runs change. */
export function useSubThreads(botId: string) {
  const read = rpcQuery("subThreads/list", { botId, state: "all" });
  const query = useQuery({ ...read, enabled: Boolean(botId) }, queryClient);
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

/** One thread and its messages, read on focus and whenever runs change. */
export function useSubThreadMessages(botId: string, threadId: string) {
  const meta = rpcQuery("subThreads/get", { threadId });
  const messages = rpcQuery("threads/get", { botId, subThreadId: threadId });
  const metaQuery = useQuery({ ...meta, enabled: Boolean(threadId) }, queryClient);
  const messageQuery = useQuery({ ...messages, enabled: Boolean(threadId && botId) }, queryClient);
  const refetch = useCallback(() => {
    void metaQuery.refetch();
    void messageQuery.refetch();
  }, [metaQuery.refetch, messageQuery.refetch]);
  useFocusEffect(useCallback(() => refetch(), [refetch]));
  useSpaceChanges("runs", refetch, useIsFocused() && Boolean(threadId));
  return {
    thread: metaQuery.data as SubThreadView | undefined,
    messages: (messageQuery.data?.messages ?? []) as ThreadMessage[],
    loaded: messageQuery.data !== undefined && metaQuery.data !== undefined,
    failed: metaQuery.isError || messageQuery.isError,
    retry: refetch,
    staleKeys: [
      meta.queryKey,
      messages.queryKey,
      rpcQuery("subThreads/list", { botId, state: "all" }).queryKey,
    ],
  };
}

type ThreadAction<T> = { onSaved?: () => void; onFailed: (error: unknown) => void } & { _t?: T };

/** Send into, rename, and close or reopen one thread; each refreshes the thread's reads. */
export function useSubThreadActions(
  botId: string,
  threadId: string,
  closed: boolean,
  stale: ReturnType<typeof useSubThreadMessages>["staleKeys"],
  handlers: {
    send: ThreadAction<string>;
    rename: ThreadAction<string>;
    toggle: Pick<ThreadAction<void>, "onFailed">;
  },
) {
  const send = useSave<string>({
    save: (text, rpc) => rpc("threads/send", { botId, subThreadId: threadId, text }),
    stale,
    ...handlers.send,
  });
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
  return { send, rename, toggle };
}
