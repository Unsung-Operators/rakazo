import { Trans, useLingui } from "@lingui/react/macro";
import type { SubThreadView } from "@rakazo/contracts";
import { splitSubThreads, subThreadName } from "@rakazo/core";
import { Disclosure } from "@rakazo/ui-web";
import { MessagesSquare } from "lucide-react";

function Row({ thread, onOpen }: { thread: SubThreadView; onOpen: (threadId: string) => void }) {
  const { t } = useLingui();
  const name = subThreadName(thread) ?? t`Untitled thread`;
  return (
    <li>
      <button
        type="button"
        data-testid="sub-thread-row"
        onClick={() => onOpen(thread.threadId)}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-start text-body hover:bg-muted"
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
}: {
  threads: readonly SubThreadView[];
  onOpen: (threadId: string) => void;
}) {
  const { open, closed } = splitSubThreads(threads);
  if (open.length === 0 && closed.length === 0) {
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
      {open.length > 0 ? (
        <ul>
          {open.map((thread) => (
            <Row key={thread.threadId} thread={thread} onOpen={onOpen} />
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
              <Row key={thread.threadId} thread={thread} onOpen={onOpen} />
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}
