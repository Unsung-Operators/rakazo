import type { ThreadSnapshot } from "@rakazo/contracts";
import { withLiveStreamingProgress } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useSpaceQueries } from "../../../lib/query/query";
import { useSpaceRpc } from "../../../lib/query/space-rpc";

/**
 * The snapshot of one thread of a bot's chat, kept current: it is read once, then every event on
 * the thread's stream re-reads it. This is the only place that fetches and subscribes for a
 * thread shown in place of the main chat. It stays idle while no thread is given.
 */
export function useSubThreadSync({
  botId,
  subThreadId,
  streamReplies,
}: {
  botId: string | undefined;
  subThreadId: string | undefined;
  streamReplies: boolean;
}) {
  const queries = useSpaceQueries();
  const rpc = useSpaceRpc();
  const enabled = Boolean(botId && subThreadId);
  const read = queries.threads.get.queryOptions({
    input: { botId: botId ?? "", subThreadId: subThreadId ?? "" },
    enabled,
  });
  const query = useQuery(read);
  const { refetch } = query;
  // The stream starts from the first cursor read of this thread; later reads must not restart it.
  const first = useRef<{ id: string | undefined; cursor: number | undefined }>({
    id: undefined,
    cursor: undefined,
  });
  if (first.current.id !== subThreadId) first.current = { id: subThreadId, cursor: undefined };
  if (first.current.cursor === undefined && query.data) first.current.cursor = query.data.cursor;
  const subscribeFrom = first.current.cursor;
  useEffect(() => {
    if (!botId || !subThreadId || subscribeFrom === undefined) return;
    const abort = new AbortController();
    let reading = false;
    let again = false;
    // Events arrive faster than reads finish while a reply streams; one read runs at a time.
    const reread = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        do {
          again = false;
          await refetch();
        } while (again && !abort.signal.aborted);
      } finally {
        reading = false;
      }
    };
    void (async () => {
      try {
        const events = await rpc.threads.subscribe(
          { botId, subThreadId, cursor: subscribeFrom },
          { signal: abort.signal },
        );
        for await (const _event of events) {
          if (abort.signal.aborted) return;
          void reread();
        }
      } catch {
        // The stream ends when the thread closes or the connection drops; the next open reads again.
      }
    })();
    return () => abort.abort();
  }, [botId, subThreadId, subscribeFrom, rpc, refetch]);
  const snapshot = useMemo<ThreadSnapshot | null>(
    () => withLiveStreamingProgress(query.data ?? null, streamReplies),
    [query.data, streamReplies],
  );
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);
  return {
    snapshot,
    refresh,
    queryKey: read.queryKey,
    loading: enabled && query.isPending,
    failed: enabled && query.isError && !query.data,
  };
}
