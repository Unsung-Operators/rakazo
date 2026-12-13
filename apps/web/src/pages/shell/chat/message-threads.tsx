import { Trans, useLingui } from "@lingui/react/macro";
import type { SubThreadView, ThreadMessage } from "@rakazo/contracts";
import { copyableMessageText, threadsByParentMessage } from "@rakazo/core";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { MessagesSquare } from "lucide-react";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ChatTarget } from "../../../lib/query/query";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import type { SubThreadChatEnv } from "./sub-thread-chat";
import { SubThreadChatHost } from "./sub-thread-chat";
import { SubThreadListView } from "./sub-thread-list-view";

export type SubThreadsModel = {
  threads: readonly SubThreadView[];
  /** The thread a main-chat message started, if any. */
  startedBy: ReadonlyMap<string, SubThreadView>;
  /** Opens the thread a message started, or starts one from it. */
  replyInThread: (message: ThreadMessage) => void;
  open: (threadId: string) => void;
  /** Remembers a main-chat message's text so the thread it started can quote it. */
  rememberQuote?: (messageId: string, text: string) => void;
};

export const SubThreadsContext = createContext<SubThreadsModel | null>(null);

function useSubThreads() {
  return useContext(SubThreadsContext);
}

/**
 * Threads of the open bot chat: the list, "Reply in thread", the "N replies" marker and the
 * thread that takes the place of the main chat while it is open. Chats that cannot have threads (groups) get no provider value.
 */
export function SubThreadsProvider({
  target,
  chat,
  children,
}: {
  target?: ChatTarget;
  /** What the shell lends a thread to show it as a chat; without it threads open nowhere. */
  chat?: SubThreadChatEnv;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const botId = target?.botId;
  const read = queries.subThreads.list.queryOptions({
    input: { botId: botId ?? "", state: "all" },
    enabled: Boolean(botId),
    // New threads can start from a webhook or routine while the chat is open.
    refetchInterval: 15_000,
  });
  const { data } = useQuery(read);
  const [openId, setOpenId] = useState<string | null>(null);
  // A thread belongs to one bot's chat; moving to another chat leaves it.
  useEffect(() => setOpenId(null), [botId]);
  const create = useSave<string, { threadId: string }>({
    save: (parentMessageId, rpc) => rpc.subThreads.create({ botId: botId ?? "", parentMessageId }),
    stale: [read.queryKey],
    onSaved: (created) => setOpenId(created.threadId),
    onFailed: (error) => toast.error(errorText(error, t`Could not start a thread`)),
  });
  const quotes = useRef(new Map<string, string>());
  const createRun = useRef(create.run);
  createRun.current = create.run;
  const threads = data ?? [];
  const value = useMemo<SubThreadsModel | null>(() => {
    if (!botId) return null;
    const startedBy = threadsByParentMessage(data ?? []);
    return {
      threads: data ?? [],
      startedBy,
      open: setOpenId,
      rememberQuote: (messageId, text) => quotes.current.set(messageId, text),
      replyInThread: (message) => {
        const text = copyableMessageText(message);
        if (text) quotes.current.set(message.id, text);
        const existing = startedBy.get(message.id);
        if (existing) setOpenId(existing.threadId);
        else createRun.current(message.id);
      },
    };
  }, [botId, data]);
  const opened = threads.find((thread) => thread.threadId === openId);
  return (
    <SubThreadsContext value={value}>
      <SubThreadChatHost
        botId={botId}
        thread={opened}
        quote={opened?.parentMessageId ? quotes.current.get(opened.parentMessageId) : undefined}
        env={chat}
        listKey={read.queryKey}
        onBack={() => setOpenId(null)}
      >
        {children}
      </SubThreadChatHost>
    </SubThreadsContext>
  );
}

/** Header menu: the bot's threads, and the way back to a closed one. */
export function SubThreadsMenu() {
  const { t } = useLingui();
  const model = useSubThreads();
  if (!model || model.threads.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t`Threads`}
        render={<Button variant="floating" size="icon-lg" className="app-no-drag" />}
      >
        <MessagesSquare strokeWidth={1.75} className="size-4.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 w-80 overflow-y-auto p-2">
        <SubThreadListView threads={model.threads} onOpen={model.open} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Under a main-chat message that started a thread: opens it. */
export function SubThreadMarker({ message }: { message: ThreadMessage }) {
  const model = useSubThreads();
  const thread = model?.startedBy.get(message.id);
  const remember = model?.rememberQuote;
  const text = copyableMessageText(message);
  useEffect(() => {
    if (thread && text) remember?.(message.id, text);
  }, [thread, text, remember, message.id]);
  if (!model || !thread) return null;
  return (
    <button
      type="button"
      data-testid="sub-thread-marker"
      onClick={() => model.open(thread.threadId)}
      className="mt-1 flex items-center gap-1.5 text-body-sm text-muted-foreground hover:text-foreground"
    >
      <MessagesSquare size={13} aria-hidden />
      {thread.messageCount > 0 ? (
        <Trans>Thread: {thread.messageCount} messages</Trans>
      ) : (
        <Trans>Thread started</Trans>
      )}
    </button>
  );
}

/** The "Reply in thread" menu action, offered only where threads exist. */
export function ReplyInThreadItem({ message }: { message: ThreadMessage }) {
  const model = useSubThreads();
  if (!model || message.role === "system") return null;
  const started = model.startedBy.has(message.id);
  return (
    <DropdownMenuItem onClick={() => model.replyInThread(message)}>
      <MessagesSquare size={14} />
      {started ? <Trans>Open thread</Trans> : <Trans>Reply in thread</Trans>}
    </DropdownMenuItem>
  );
}
