import { t } from "@lingui/core/macro";
import type { SubThreadView } from "@rakazo/contracts";
import { clientFeatureEnabled } from "@rakazo/contracts";
import { toast } from "@rakazo/ui-web";
import { useIsMobile } from "@rakazo/ui-web/hooks/use-mobile";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import type { useOpenSubThread } from "../chat/use-open-sub-thread";
import { orderSidebarThreads } from "./sidebar-threads";

function storageKey(userId: string | null | undefined): string | null {
  return userId ? `rakazo:expanded-bot-threads:${userId}` : null;
}

function readExpanded(key: string | null): Set<string> {
  if (!key) return new Set();
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return new Set(
      Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [],
    );
  } catch {
    return new Set();
  }
}

/** Which bots have their thread list open; remembered per user. */
function useExpandedThreadBots(userId: string | null | undefined) {
  const key = storageKey(userId);
  const [expanded, setExpanded] = useState(() => readExpanded(key));
  const [loadedFor, setLoadedFor] = useState(key);
  if (loadedFor !== key) {
    setLoadedFor(key);
    setExpanded(readExpanded(key));
  }
  const set = useCallback(
    (botId: string, open: boolean) =>
      setExpanded((previous) => {
        if (previous.has(botId) === open) return previous;
        const next = new Set(previous);
        if (open) next.add(botId);
        else next.delete(botId);
        if (key) {
          try {
            window.localStorage.setItem(key, JSON.stringify([...next]));
          } catch {
            // The list still works without storage.
          }
        }
        return next;
      }),
    [key],
  );
  return { expanded, setExpanded: set };
}

/**
 * The open threads of every bot, for the sidebar roster, and what a thread's menu does. Off
 * when the deployment switches sub-threads off: nothing is read and no thread control shows.
 */
export function useSidebarThreads({
  userId,
  sub,
  openSpaceChat,
}: {
  userId: string | null | undefined;
  sub: Pick<ReturnType<typeof useOpenSubThread>, "subThreadId" | "openSubThread" | "openThreadOf">;
  openSpaceChat: (spaceId: string, path: string) => void;
}) {
  const isMobile = useIsMobile();
  const currentThreadId = sub.subThreadId;
  const queries = useSpaceQueries();
  const me = useQuery(queries.me.queryOptions());
  const enabled = me.isSuccess && clientFeatureEnabled(me.data.features, "sub_threads");
  const read = queries.subThreads.listOpen.queryOptions({
    input: {},
    enabled,
    // Running threads change often; new ones can start from a webhook or routine at any time.
    refetchInterval: (query) =>
      query.state.data?.some((thread) => thread.runState) ? 4_000 : 15_000,
  });
  const { data } = useQuery(read);
  const byBot = useMemo(() => {
    const map = new Map<string, SubThreadView[]>();
    for (const thread of data ?? []) {
      if (thread.closedAt !== null) continue;
      const list = map.get(thread.botId);
      if (list) list.push(thread);
      else map.set(thread.botId, [thread]);
    }
    for (const [botId, list] of map) map.set(botId, orderSidebarThreads(list));
    return map;
  }, [data]);
  const { expanded, setExpanded } = useExpandedThreadBots(userId);
  const stale = [read.queryKey];
  const rename = useSave<{ threadId: string; title: string }>({
    save: (input, rpc) => rpc.subThreads.rename(input),
    stale,
    failed: t`Could not rename the thread`,
  });
  const close = useSave<string>({
    save: (threadId, rpc) => rpc.subThreads.close({ threadId }),
    stale,
    onSaved: (_saved, threadId) => {
      if (threadId === currentThreadId) sub.openSubThread(undefined);
    },
    onFailed: (error) => toast.error(errorText(error, t`Could not close the thread`)),
  });
  const create = useSave<{ spaceId: string; botId: string }, { threadId: string }>({
    save: (input, rpc) => rpc.subThreads.create({ botId: input.botId }),
    stale,
    onSaved: (created, input) => {
      setExpanded(input.botId, true);
      sub.openThreadOf(input.botId, created.threadId);
      openSpaceChat(input.spaceId, `/app/${input.botId}`);
    },
    onFailed: (error) => toast.error(errorText(error, t`Could not start a thread`)),
  });
  return {
    enabled,
    byBot,
    expanded,
    setExpanded,
    currentThreadId,
    isMobile,
    /** Opens a thread of a bot: the bot's chat, pointed at the thread. */
    openThread: (spaceId: string, botId: string, threadId: string) => {
      sub.openThreadOf(botId, threadId);
      openSpaceChat(spaceId, `/app/${botId}`);
    },
    /** Back to the main chat, as a click on the bot's row does. */
    openMain: () => sub.openSubThread(undefined),
    rename: (threadId: string, title: string) => rename.run({ threadId, title }),
    close: (threadId: string) => close.run(threadId),
    /** Starts an empty thread of a bot, then opens it and shows it in the list. */
    startThread: (spaceId: string, botId: string) => create.run({ spaceId, botId }),
    creating: create.pending,
    /** Reads that a thread opened or changed elsewhere must refresh. */
    staleKey: read.queryKey,
  };
}
