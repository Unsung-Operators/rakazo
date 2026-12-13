import { useLingui } from "@lingui/react/macro";
import type { SubThreadView, ThreadMessage } from "@rakazo/contracts";
import { copyableMessageText, subThreadName } from "@rakazo/core";
import { Button, Input, Textarea, toast } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";

/** Plain text of a message; blocks with no text (cards, files) are left to the main chat. */
function MessageLine({ message }: { message: ThreadMessage }) {
  const text = copyableMessageText(message);
  if (!text) return null;
  return (
    <div
      data-testid="sub-thread-message"
      data-role={message.role}
      className={
        message.role === "user"
          ? "ms-auto max-w-[85%] rounded-2xl bg-muted px-3 py-2 text-body"
          : "max-w-[85%] px-1 py-1 text-body"
      }
    >
      <p className="whitespace-pre-wrap" dir="auto">
        {text}
      </p>
    </div>
  );
}

/** Messages of one thread, oldest first, with the box that sends into it. */
export function SubThreadConversation({
  botId,
  thread,
  quote,
}: {
  botId: string;
  thread: SubThreadView;
  /** Text of the main-chat message that started the thread. */
  quote?: string;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const rpc = useSpaceRpc();
  const target = { botId, subThreadId: thread.threadId };
  const read = queries.threads.get.queryOptions({ input: target });
  const snapshot = useQuery(read);
  const [draft, setDraft] = useState("");
  // The stream starts from the first cursor read; later reads must not restart it.
  const cursor = useRef<number>(undefined);
  if (cursor.current === undefined) cursor.current = snapshot.data?.cursor;
  const subscribeFrom = cursor.current;
  const { refetch } = snapshot;
  // Any new event on the thread (a message, a run step) makes the read out of date.
  useEffect(() => {
    if (subscribeFrom === undefined) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const events = await rpc.threads.subscribe(
          { botId, subThreadId: thread.threadId, cursor: subscribeFrom },
          { signal: abort.signal },
        );
        for await (const _event of events) {
          if (abort.signal.aborted) return;
          void refetch();
        }
      } catch {
        // The stream ends when the dialog closes or the connection drops; the next open reads again.
      }
    })();
    return () => abort.abort();
  }, [botId, thread.threadId, subscribeFrom, rpc, refetch]);
  const send = useSave<string>({
    save: (text, rpc) => rpc.threads.send({ ...target, text }),
    stale: [read.queryKey],
    onSaved: () => setDraft(""),
    onFailed: (error) => toast.error(errorText(error, t`Could not send`)),
  });
  const messages = snapshot.data?.messages ?? [];
  const canSend = draft.trim().length > 0 && !send.pending;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div
        data-testid="sub-thread-transcript"
        className="rk-scroll flex min-h-48 flex-1 flex-col gap-2 overflow-y-auto"
      >
        {quote ? (
          <blockquote
            data-testid="sub-thread-quote"
            dir="auto"
            className="line-clamp-4 whitespace-pre-wrap border-s-2 border-border ps-3 text-body-sm text-muted-foreground"
          >
            {quote}
          </blockquote>
        ) : null}
        {messages.map((message) => (
          <MessageLine key={message.id} message={message} />
        ))}
      </div>
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend) send.run(draft.trim());
        }}
      >
        <Textarea
          aria-label={t`Message in this thread`}
          value={draft}
          rows={2}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (canSend) send.run(draft.trim());
            }
          }}
        />
        <Button type="submit" disabled={!canSend}>
          {t`Send`}
        </Button>
      </form>
    </div>
  );
}

/** The title with its rename field and the close or reopen button. */
export function SubThreadHeaderControls({
  thread,
  onRename,
  onToggleClosed,
  pending,
}: {
  thread: SubThreadView;
  onRename: (title: string) => void;
  onToggleClosed: () => void;
  pending: boolean;
}) {
  const { t } = useLingui();
  const name = subThreadName(thread) ?? "";
  const [title, setTitle] = useState(name);
  useEffect(() => setTitle(name), [name]);
  const commit = () => {
    const next = title.trim();
    if (next && next !== name) onRename(next);
    else setTitle(name);
  };
  return (
    <div className="flex items-center gap-2">
      <Input
        aria-label={t`Thread title`}
        value={title}
        disabled={pending}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      <Button variant="outline" disabled={pending} onClick={onToggleClosed}>
        {thread.closedAt ? t`Reopen` : t`Close thread`}
      </Button>
    </div>
  );
}
