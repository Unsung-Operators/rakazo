import { useLingui } from "@lingui/react/macro";
import type { SubThreadView } from "@rakazo/contracts";
import { subThreadLabel, subThreadName } from "@rakazo/core";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
} from "@rakazo/ui-web";
import { ArrowLeft, Ellipsis, Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TRANSCRIPT_CONTENT_PADDING } from "../../../lib/chat/transcript-layout";

/**
 * The thread's name as plain text with a pencil that swaps it for an input (Enter or blur saves,
 * Escape cancels), and an ellipsis menu for the thread's other actions.
 */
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
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(name);
  const cancelled = useRef(false);
  useEffect(() => {
    if (!editing) setTitle(name);
  }, [name, editing]);
  const finish = () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const next = title.trim();
    if (next && next !== named && next !== name) onRename(next);
    else setTitle(name);
    setEditing(false);
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      {editing ? (
        <Input
          autoFocus
          aria-label={t`Thread title`}
          data-testid="sub-thread-title"
          className="min-w-0 flex-1"
          value={title}
          disabled={pending}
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
        <>
          <span
            data-testid="sub-thread-title"
            title={name}
            className="min-w-0 flex-1 truncate text-body font-medium"
          >
            {name}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Rename thread`}
            data-testid="sub-thread-rename"
            disabled={pending}
            onClick={() => {
              cancelled.current = false;
              setEditing(true);
            }}
          >
            <Pencil size={14} aria-hidden />
          </Button>
        </>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t`Thread actions`}
          data-testid="sub-thread-actions"
          render={<Button variant="ghost" size="icon-sm" />}
        >
          <Ellipsis size={16} aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={pending} onClick={onToggleClosed}>
            {thread.closedAt ? t`Reopen` : t`Close thread`}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t`Main chat`}
          data-testid="sub-thread-back"
          onClick={onBack}
        >
          <ArrowLeft size={16} aria-hidden />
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
