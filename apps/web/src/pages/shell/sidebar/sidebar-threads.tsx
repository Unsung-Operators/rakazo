import { Trans, useLingui } from "@lingui/react/macro";
import type { SubThreadView } from "@rakazo/contracts";
import { subThreadName } from "@rakazo/core";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
} from "@rakazo/ui-web";
import { ChevronRight, Ellipsis, Plus } from "lucide-react";
import { useRef, useState } from "react";

/** Open threads that have a run working or waiting, shown first and counted when collapsed. */
export function activeThreadCount(threads: readonly SubThreadView[]): number {
  return threads.filter((thread) => thread.runState).length;
}

/** Running and queued threads first, then the rest, each group keeping its given order. */
export function orderSidebarThreads(threads: readonly SubThreadView[]): SubThreadView[] {
  const open = threads.filter((thread) => thread.closedAt === null);
  return [
    ...open.filter((thread) => thread.runState),
    ...open.filter((thread) => !thread.runState),
  ];
}

/** True while one of the selected bot's threads is open: the thread row, not the bot row, is active. */
export function botRowThreadOpen(selected: boolean, currentThreadId: string | undefined): boolean {
  return selected && Boolean(currentThreadId);
}

/** The chevron on the right of a bot row that has open threads. It only toggles the list. */
export function ThreadChevron({
  botName,
  expanded,
  listId,
  onToggle,
}: {
  botName: string;
  expanded: boolean;
  listId: string;
  onToggle: () => void;
}) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      data-testid="bot-threads-toggle"
      aria-expanded={expanded}
      aria-controls={listId}
      aria-label={expanded ? t`Hide threads of ${botName}` : t`Show threads of ${botName}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className="absolute end-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
    >
      <ChevronRight
        size={14}
        aria-hidden="true"
        className={`transition-transform rtl:-scale-x-100 ${expanded ? "rotate-90 rtl:-rotate-90" : ""}`}
      />
    </button>
  );
}

function ThreadRow({
  thread,
  current,
  onOpen,
  onRename,
  onClose,
}: {
  thread: SubThreadView;
  current: boolean;
  onOpen: () => void;
  onRename: (title: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const name = subThreadName(thread) ?? t`Untitled thread`;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(name);
  const cancelled = useRef(false);
  const finish = () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const next = title.trim();
    if (next && next !== name) onRename(next);
    setEditing(false);
  };
  return (
    <li
      data-testid="sidebar-thread"
      className="group/thread relative flex items-center rounded-xl hover:bg-accent"
    >
      {editing ? (
        <Input
          autoFocus
          aria-label={t`Thread title`}
          data-testid="sidebar-thread-title"
          className="m-1 min-w-0 flex-1"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={finish}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              cancelled.current = true;
              setTitle(name);
              setEditing(false);
            }
          }}
        />
      ) : (
        <button
          type="button"
          data-testid="sidebar-thread-open"
          aria-current={current ? "true" : undefined}
          onClick={onOpen}
          className={`flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-xl ps-2.5 pe-9 text-start text-body-sm ${current ? "bg-sidebar-accent font-medium" : ""}`}
        >
          <span className="min-w-0 flex-1 truncate" dir="auto">
            {name}
          </span>
          {thread.runState === "running" ? (
            <span data-testid="sub-thread-running" className="shrink-0 text-label text-primary">
              <Trans>Running</Trans>
            </span>
          ) : thread.runState === "queued" ? (
            <span
              data-testid="sub-thread-queued"
              className="shrink-0 text-label text-muted-foreground"
            >
              <Trans>Queued</Trans>
            </span>
          ) : null}
        </button>
      )}
      {editing ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t`Actions for ${name}`}
            data-testid="sidebar-thread-actions"
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                className="absolute end-1 text-muted-foreground group-hover/thread:opacity-100 group-has-focus-visible/thread:opacity-100 data-popup-open:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:opacity-0"
              />
            }
          >
            <Ellipsis size={14} aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={() => {
                cancelled.current = false;
                setTitle(name);
                setEditing(true);
              }}
            >
              <Trans>Rename</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onClose}>
              <Trans>Close</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

/**
 * A bot's open threads under its roster row: about five rows, then it scrolls inside. Closed
 * threads never show here; they have their own view. Collapsed, a running count stands in.
 */
export function BotThreads({
  botId,
  threads,
  expanded,
  currentId,
  onToggle,
  onOpen,
  onRename,
  onClose,
  onNew,
  creating = false,
}: {
  botId: string;
  threads: readonly SubThreadView[];
  expanded: boolean;
  currentId: string | undefined;
  onToggle: () => void;
  onOpen: (threadId: string) => void;
  onRename: (threadId: string, title: string) => void;
  onClose: (threadId: string) => void;
  /** Starts an empty thread for this bot and opens it. */
  onNew: () => void;
  creating?: boolean;
}) {
  const { t } = useLingui();
  const ordered = orderSidebarThreads(threads);
  const running = activeThreadCount(ordered);
  if (!expanded) {
    if (running === 0) return null;
    return (
      <button
        type="button"
        data-testid="bot-threads-count"
        onClick={onToggle}
        className="ms-14 mb-0.5 text-start text-label font-medium text-status-working"
      >
        <Trans>{running} running</Trans>
      </button>
    );
  }
  return (
    <div id={`bot-threads-${botId}`} className="ms-6 border-s border-sidebar-border ps-1">
      <ul
        data-testid="bot-threads"
        className="rk-scroll flex max-h-[11.25rem] flex-col gap-0.5 overflow-y-auto"
      >
        {ordered.map((thread) => (
          <ThreadRow
            key={thread.threadId}
            thread={thread}
            current={thread.threadId === currentId}
            onOpen={() => onOpen(thread.threadId)}
            onRename={(title) => onRename(thread.threadId, title)}
            onClose={() => onClose(thread.threadId)}
          />
        ))}
      </ul>
      <button
        type="button"
        data-testid="sidebar-new-thread"
        disabled={creating}
        aria-label={t`New thread`}
        onClick={onNew}
        className="mt-0.5 flex min-h-9 w-full items-center gap-2 rounded-xl ps-2.5 pe-9 text-start text-body-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
      >
        <Plus size={14} aria-hidden="true" />
        <Trans>New thread</Trans>
      </button>
    </div>
  );
}
