import { useLingui } from "@lingui/react/macro";
import type { SubThreadView } from "@rakazo/contracts";
import { subThreadLabel, subThreadName } from "@rakazo/core";
import { Button, Input } from "@rakazo/ui-web";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { TRANSCRIPT_CONTENT_PADDING } from "../../../lib/chat/transcript-layout";

/** The title with its rename field and the close or reopen button. */
function SubThreadHeaderControls({
  thread,
  quote,
  onRename,
  onToggleClosed,
  pending,
}: {
  thread: SubThreadView;
  quote?: string | undefined;
  onRename: (title: string) => void;
  onToggleClosed: () => void;
  pending: boolean;
}) {
  const { t } = useLingui();
  // An unnamed thread shows the start of its first message, so it is always recognisable.
  const name = subThreadLabel(thread, quote) ?? t`Untitled thread`;
  const named = subThreadName(thread) ?? "";
  const [title, setTitle] = useState(name);
  useEffect(() => setTitle(name), [name]);
  const commit = () => {
    const next = title.trim();
    if (next && next !== named && next !== name) onRename(next);
    else setTitle(name);
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <Input
        aria-label={t`Thread title`}
        data-testid="sub-thread-title"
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

/**
 * Above a thread shown in place of the main chat: the way back, the thread's title and its
 * close or reopen button, and the message the thread started from.
 */
export function SubThreadBar({
  thread,
  quote,
  pending,
  onBack,
  onRename,
  onToggleClosed,
}: {
  thread: SubThreadView;
  /** Text of the main-chat message that started the thread. */
  quote?: string;
  pending: boolean;
  onBack: () => void;
  onRename: (title: string) => void;
  onToggleClosed: () => void;
}) {
  const { t } = useLingui();
  return (
    <div
      data-testid="sub-thread-bar"
      className={`relative z-[6] flex flex-col gap-2 border-b border-border pt-(--chat-top-clearance) pb-2 ${TRANSCRIPT_CONTENT_PADDING}`}
    >
      <div className="flex items-center gap-2">
        <Button variant="outline" data-testid="sub-thread-back" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden />
          {t`Main chat`}
        </Button>
        <SubThreadHeaderControls
          thread={thread}
          quote={quote}
          pending={pending}
          onRename={onRename}
          onToggleClosed={onToggleClosed}
        />
      </div>
      {quote ? (
        <blockquote
          data-testid="sub-thread-quote"
          dir="auto"
          className="line-clamp-3 whitespace-pre-wrap border-s-2 border-border ps-3 text-body-sm text-muted-foreground"
        >
          {quote}
        </blockquote>
      ) : null}
    </div>
  );
}
