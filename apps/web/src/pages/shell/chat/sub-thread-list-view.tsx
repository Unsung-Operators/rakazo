import { Trans, useLingui } from "@lingui/react/macro";
import type { SubThreadView } from "@rakazo/contracts";
import { splitSubThreads, subThreadName } from "@rakazo/core";
import { Disclosure } from "@rakazo/ui-web";
import { MessagesSquare, Plus } from "lucide-react";

function Row({
  thread,
  onOpen,
  active,
}: {
  thread: SubThreadView;
  onOpen: (threadId: string) => void;
  active: boolean;
}) {
  const { t } = useLingui();
  const name = subThreadName(thread) ?? t`Untitled thread`;
  return (
    <li>
      <button
        type="button"
        data-testid="sub-thread-row"
        aria-current={active ? "true" : undefined}
        onClick={() => onOpen(thread.threadId)}
        className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-start text-body hover:bg-muted ${active ? "bg-muted font-medium" : ""}`}
      >
        <span className="truncate" dir="auto">
          {name}
        </span>
        <span className="flex shrink-0 items-center gap-2 text-body-sm text-muted-foreground">
          {thread.runState === "running" ? (
            <span data-testid="sub-thread-running" className="text-primary">
              <Trans>Running</Trans>
            </span>
          ) : thread.runState === "queued" ? (
            <span data-testid="sub-thread-queued">
              <Trans>Queued</Trans>
            </span>
          ) : null}
          {thread.messageCount}
        </span>
      </button>
    </li>
  );
}

/** A bot's threads: open ones first, closed ones collapsed below. */
export function SubThreadListView({
  threads,
  onOpen,
  activeId,
  onMain,
  onNew,
}: {
  threads: readonly SubThreadView[];
  onOpen: (threadId: string) => void;
  /** The thread shown now; none means the main chat is. */
  activeId?: string | undefined;
  /** Switches back to the main chat. When given, the list starts with a "Main chat" entry. */
  onMain?: () => void;
  /** Starts an empty thread. When given, the list offers a "New thread" entry. */
  onNew?: () => void;
}) {
  const { open, closed } = splitSubThreads(threads);
  const empty = open.length === 0 && closed.length === 0;
  if (empty && !onMain && !onNew) {
    return (
      <div className="flex flex-col items-center gap-2 p-6 text-center text-muted-foreground">
        <MessagesSquare size={20} aria-hidden />
        <p className="text-body">
          <Trans>No threads yet. Use "Reply in thread" on a message to start one.</Trans>
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {onMain ? (
        <button
          type="button"
          data-testid="sub-thread-main-row"
          aria-current={activeId ? undefined : "true"}
          onClick={onMain}
          className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-start text-body hover:bg-muted ${activeId ? "" : "bg-muted font-medium"}`}
        >
          <Trans>Main chat</Trans>
        </button>
      ) : null}
      {onNew ? (
        <button
          type="button"
          data-testid="sub-thread-new"
          onClick={onNew}
          className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-start text-body hover:bg-muted"
        >
          <Plus size={16} aria-hidden />
          <Trans>New thread</Trans>
        </button>
      ) : null}
      {open.length > 0 ? (
        <ul>
          {open.map((thread) => (
            <Row
              key={thread.threadId}
              thread={thread}
              onOpen={onOpen}
              active={thread.threadId === activeId}
            />
          ))}
        </ul>
      ) : null}
      {closed.length > 0 ? (
        <Disclosure
          data-testid="closed-sub-threads"
          summary={<Trans>Closed ({closed.length})</Trans>}
          summaryClassName="px-3 py-2 text-body-sm text-muted-foreground"
        >
          <ul>
            {closed.map((thread) => (
              <Row
                key={thread.threadId}
                thread={thread}
                onOpen={onOpen}
                active={thread.threadId === activeId}
              />
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}
