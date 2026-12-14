import { Trans, useLingui } from "@lingui/react/macro";
import type { SubThreadView, ThreadMessage } from "@rakazo/contracts";
import { clientFeatureEnabled } from "@rakazo/contracts";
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
import type { CSSProperties, ReactNode } from "react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ChatTarget } from "../../../lib/query/query";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { SubThreadListView } from "./sub-thread-list-view";
import { SubThreadBar } from "./sub-thread-view";

export type SubThreadsModel = {
  threads: readonly SubThreadView[];
  /** The thread a main-chat message started, if any. */
  startedBy: ReadonlyMap<string, SubThreadView>;
  /** Opens the thread a message started, or starts one from it. */
  replyInThread: (message: ThreadMessage) => void;
  open: (threadId: string) => void;
  /** The id of the thread shown in place of the main chat, if one is. */
  openId?: string | undefined;
  /** Switches back to the main chat. */
  openMain: () => void;
  /** Starts an empty thread, tied to no message, and opens it. */
  newThread: () => void;
  /** Remembers a main-chat message's text so the thread it started can quote it. */
  rememberQuote?: (messageId: string, text: string) => void;
  /** The thread shown in place of the main chat, with the actions its bar offers. */
  opened?: {
    thread: SubThreadView;
    quote: string | undefined;
    pending: boolean;
    back: () => void;
    rename: (title: string) => void;
    toggleClosed: () => void;
  };
};

export const SubThreadsContext = createContext<SubThreadsModel | null>(null);

function useSubThreads() {
  return useContext(SubThreadsContext);
}

/**
 * Threads of the open bot chat: the list, "Reply in thread", the "N replies" marker and the
 * bar of the thread shown in place of the main chat. Which thread is open lives in the shell,
 * which points the chat view at it. Chats that cannot have threads (groups) get no value.
 */
export function SubThreadsProvider({
  target,
  openId,
  onOpenChange,
  children,
}: {
  target?: ChatTarget;
  openId?: string | undefined;
  onOpenChange?: (threadId: string | undefined) => void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const botId = target && "botId" in target ? target.botId : undefined;
  // A deployment can switch threads off: nothing is read and no thread control shows.
  const me = useQuery(queries.me.queryOptions());
  const threadsOn = me.isSuccess && clientFeatureEnabled(me.data.features, "sub_threads");
  const read = queries.subThreads.list.queryOptions({
    input: { botId: botId ?? "", state: "all" },
    enabled: Boolean(botId) && threadsOn,
    // New threads can start from a webhook or routine while the chat is open.
    refetchInterval: (query) =>
      query.state.data?.some((thread) => thread.runState) ? 4_000 : 15_000,
  });
  const { data } = useQuery(read);
  const setOpenId = (id: string | undefined) => onOpenChange?.(id);
  const create = useSave<string | undefined, { threadId: string }>({
    save: (parentMessageId, rpc) =>
      rpc.subThreads.create({
        botId: botId ?? "",
        ...(parentMessageId ? { parentMessageId } : {}),
      }),
    stale: [read.queryKey],
    onSaved: (created) => setOpenId(created.threadId),
    onFailed: (error) => toast.error(errorText(error, t`Could not start a thread`)),
  });
  const rename = useSave<string>({
    save: (title, client) => client.subThreads.rename({ threadId: openId ?? "", title }),
    stale: [read.queryKey],
    onFailed: (error) => toast.error(errorText(error, t`Could not rename`)),
  });
  const opened = (data ?? []).find((thread) => thread.threadId === openId);
  const toggle = useSave<void>({
    save: (_input, client) =>
      opened?.closedAt
        ? client.subThreads.reopen({ threadId: openId ?? "" })
        : client.subThreads.close({ threadId: openId ?? "" }),
    stale: [read.queryKey],
    onFailed: (error) => toast.error(errorText(error, t`Could not update the thread`)),
  });
  const quotes = useRef(new Map<string, string>());
  const createRun = useRef(create.run);
  createRun.current = create.run;
  const value = useMemo<SubThreadsModel | null>(() => {
    if (!botId) return null;
    const startedBy = threadsByParentMessage(data ?? []);
    return {
      threads: data ?? [],
      startedBy,
      open: setOpenId,
      openId,
      openMain: () => setOpenId(undefined),
      newThread: () => createRun.current(undefined),
      rememberQuote: (messageId, text) => quotes.current.set(messageId, text),
      replyInThread: (message) => {
        const text = copyableMessageText(message);
        if (text) quotes.current.set(message.id, text);
        const existing = startedBy.get(message.id);
        if (existing) setOpenId(existing.threadId);
        else createRun.current(message.id);
      },
      ...(opened
        ? {
            opened: {
              thread: opened,
              quote: opened.parentMessageId
                ? quotes.current.get(opened.parentMessageId)
                : undefined,
              pending: rename.pending || toggle.pending,
              back: () => setOpenId(undefined),
              rename: (title: string) => rename.run(title),
              toggleClosed: () => toggle.run(),
            },
          }
        : {}),
    };
  }, [botId, data, opened, openId, rename.pending, toggle.pending, onOpenChange]);
  return <SubThreadsContext value={threadsOn ? value : null}>{children}</SubThreadsContext>;
}

/** The bar above a thread shown in place of the main chat; nothing in the main chat. */
export function SubThreadBarSlot() {
  const opened = useSubThreads()?.opened;
  if (!opened) return null;
  return (
    <SubThreadBar
      thread={opened.thread}
      quote={opened.quote}
      pending={opened.pending}
      onBack={opened.back}
      onRename={opened.rename}
      onToggleClosed={opened.toggleClosed}
    />
  );
}

/**
 * The thread shown in place of the main chat sits below the floating header, so the bar is
 * not covered; the transcript under the bar then needs only a small gap of its own.
 */
export function SubThreadBody({ children }: { children: ReactNode }) {
  const opened = useSubThreads()?.opened;
  if (!opened) return <>{children}</>;
  return (
    <div className="contents" style={{ "--chat-top-clearance": "0.75rem" } as CSSProperties}>
      {children}
    </div>
  );
}

/** Header menu: the bot's threads, and the way back to a closed one. */
export function SubThreadsMenu() {
  const { t } = useLingui();
  const model = useSubThreads();
  const [menuOpen, setMenuOpen] = useState(false);
  if (!model) return null;
  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger
        aria-label={t`Threads`}
        render={<Button variant="floating" size="icon-lg" className="app-no-drag" />}
      >
        <MessagesSquare strokeWidth={1.75} className="size-4.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 w-80 overflow-y-auto p-2">
        <SubThreadListView
          threads={model.threads}
          onOpen={(threadId) => {
            setMenuOpen(false);
            model.open(threadId);
          }}
          activeId={model.openId}
          onNew={() => {
            setMenuOpen(false);
            model.newThread();
          }}
          onMain={() => {
            setMenuOpen(false);
            model.openMain();
          }}
        />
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
  if (!model || !thread || model.opened) return null;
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
  if (!model || model.opened || message.role === "system") return null;
  const started = model.startedBy.has(message.id);
  return (
    <DropdownMenuItem onClick={() => model.replyInThread(message)}>
      <MessagesSquare size={14} />
      {started ? <Trans>Open thread</Trans> : <Trans>Reply in thread</Trans>}
    </DropdownMenuItem>
  );
}
