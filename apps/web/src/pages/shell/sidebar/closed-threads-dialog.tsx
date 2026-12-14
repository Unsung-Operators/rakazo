import { Trans, useLingui } from "@lingui/react/macro";
import type { SubThreadView } from "@rakazo/contracts";
import { subThreadName } from "@rakazo/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { closeClosedThreads, useClosedThreadsTarget } from "./closed-threads-store";

/** Closed threads, the one most recently active first. */
export function sortClosedThreads(threads: readonly SubThreadView[]): SubThreadView[] {
  const at = (thread: SubThreadView) => Date.parse(thread.lastActivityAt ?? thread.createdAt);
  return threads
    .filter((thread) => thread.closedAt !== null)
    .sort((a, b) => at(b) - at(a) || b.threadId.localeCompare(a.threadId));
}

/** The Closed threads view while a bot's menu has asked for it. */
export function ClosedThreadsHost({
  onOpenThread,
}: {
  onOpenThread: (spaceId: string, botId: string, threadId: string) => void;
}) {
  const target = useClosedThreadsTarget();
  if (!target) return null;
  return (
    <ClosedThreadsDialog
      botId={target.botId}
      botName={target.botName}
      onCancel={closeClosedThreads}
      onOpenThread={(botId, threadId) => onOpenThread(target.spaceId, botId, threadId)}
    />
  );
}

/**
 * A bot's closed threads, reached from its row menu. A thread opens read-only; Reopen puts it
 * back in the sidebar list. New work in a closed thread reopens it on its own.
 */
function ClosedThreadsDialog({
  botId,
  botName,
  onCancel,
  onOpenThread,
}: {
  botId: string;
  botName: string;
  onCancel: () => void;
  onOpenThread: (botId: string, threadId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const read = queries.subThreads.list.queryOptions({ input: { botId, state: "closed" } });
  const { data, isPending, isError } = useQuery(read);
  const reopen = useSave<string>({
    save: (threadId, rpc) => rpc.subThreads.reopen({ threadId }),
    stale: [read.queryKey, queries.subThreads.listOpen.queryOptions({ input: {} }).queryKey],
    onFailed: (error) => toast.error(errorText(error, t`Could not reopen the thread`)),
  });
  const closed = sortClosedThreads(data ?? []);
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent data-testid="closed-threads-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <Trans>Closed threads</Trans>
          </DialogTitle>
          <DialogDescription dir="auto">
            <Trans>Threads of {botName} that were closed. New work in one reopens it.</Trans>
          </DialogDescription>
        </DialogHeader>
        {isPending ? null : isError ? (
          <p className="text-body-sm text-muted-foreground">
            <Trans>Could not load closed threads.</Trans>
          </p>
        ) : closed.length === 0 ? (
          <p data-testid="closed-threads-empty" className="text-body-sm text-muted-foreground">
            <Trans>No closed threads.</Trans>
          </p>
        ) : (
          <ul className="rk-scroll flex max-h-80 flex-col gap-1 overflow-y-auto">
            {closed.map((thread) => (
              <li
                key={thread.threadId}
                data-testid="closed-thread"
                className="flex items-center gap-2 rounded-lg px-1 hover:bg-accent"
              >
                <button
                  type="button"
                  data-testid="closed-thread-open"
                  onClick={() => {
                    onOpenThread(botId, thread.threadId);
                    onCancel();
                  }}
                  className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-lg px-2 text-start"
                >
                  <span className="truncate text-body-sm font-medium" dir="auto">
                    {subThreadName(thread) ?? t`Untitled thread`}
                  </span>
                  <span className="text-label text-muted-foreground">
                    {i18n.date(new Date(thread.lastActivityAt ?? thread.createdAt), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </span>
                </button>
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="closed-thread-reopen"
                  disabled={reopen.pending}
                  onClick={() => reopen.run(thread.threadId)}
                >
                  <Trans>Reopen</Trans>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
