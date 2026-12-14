import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useEffect, useRef, useState } from "react";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { chatCapabilities } from "./chat-target";

/**
 * Which thread of the open bot, if any, is shown in place of its main chat. Any other chat
 * leaves it. Also keeps the thread's own read position, apart from the bot's unread badge.
 */
export function useOpenSubThread({
  rpc,
  active,
  inGroup,
  groupId,
  snapshot,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  active: Bot | undefined;
  inGroup: boolean;
  groupId: string | undefined;
  snapshot: ThreadSnapshot | null;
}) {
  const [open, setOpen] = useState<{ botId: string; threadId: string }>();
  const subThreadId = !inGroup && active && open?.botId === active.id ? open.threadId : undefined;
  const activeSubThreadId = useRef<string | undefined>(undefined);
  activeSubThreadId.current = subThreadId;
  const openSubThread = (threadId: string | undefined) =>
    setOpen(active && threadId ? { botId: active.id, threadId } : undefined);
  /** Points the chat at a thread of any bot; the caller opens that bot's chat. */
  const openThreadOf = (botId: string, threadId: string | undefined) =>
    setOpen(threadId ? { botId, threadId } : undefined);
  const markThreadMessageUnread = (message: { id: string }) => {
    if (!active || !subThreadId) return;
    void bestEffort(
      "mark thread unread",
      rpc.threads.markUnread({ botId: active.id, subThreadId, messageId: message.id }),
    );
  };
  const cursor = snapshot?.threadId === subThreadId ? snapshot?.cursor : undefined;
  useEffect(() => {
    if (!active || !subThreadId || cursor === undefined) return;
    if (document.visibilityState !== "visible") return;
    void bestEffort("mark thread read", rpc.threads.markRead({ botId: active.id, subThreadId }));
  }, [active?.id, subThreadId, cursor]);
  const capabilities = chatCapabilities({ botId: active?.id ?? "", subThreadId });
  /** What pins, threads and other per-chat reads address. */
  const pinTarget = groupId
    ? { groupId }
    : active
      ? { botId: active.id, ...(subThreadId ? { subThreadId } : {}) }
      : undefined;
  return {
    pinTarget,
    capabilities,
    subThreadId,
    activeSubThreadId,
    openSubThread,
    openThreadOf,
    markThreadMessageUnread,
  };
}
