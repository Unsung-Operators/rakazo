/**
 * What a chat screen shows: a group chat, a bot's main chat, or one of the bot's sub-threads.
 * A main chat is a target without `subThreadId`, so code keyed on the target behaves as it did
 * keyed on the bot.
 */
export type ChatTarget = { botId?: string; groupId?: string; subThreadId?: string };

/** One stable string per chat, for read queues, drafts, unsent sends and scroll positions. */
export function chatKey({ botId, groupId, subThreadId }: ChatTarget): string | undefined {
  if (groupId) return groupId;
  return botId && subThreadId ? `${botId}/${subThreadId}` : botId;
}

/** The RPC input that addresses this chat. */
export function chatRpcTarget({ botId, groupId, subThreadId }: ChatTarget) {
  if (groupId) return { groupId };
  return subThreadId ? { botId: botId!, subThreadId } : { botId: botId! };
}

/** Everything that differs between a main chat and a thread lives here, not in scattered checks. */
export function chatCapabilities({ subThreadId }: ChatTarget) {
  const inThread = Boolean(subThreadId);
  return {
    canCall: !inThread,
    canOpenThreads: !inThread,
    canAttach: !inThread,
    /** The thread's messages are not kept in the saved copy of the bot's main chat. */
    canSaveOffline: !inThread,
    showMainChatBar: inThread,
  };
}

/**
 * Route params of the chat screen for a bot's main chat (no `subThreadId`) or one of its
 * threads. The thread selector and the "← Main chat" bar switch between them with these.
 */
export function chatScreenParams(botId: string, name?: string, subThreadId?: string) {
  return {
    botId,
    ...(name ? { name } : {}),
    ...(subThreadId ? { subThreadId } : {}),
  };
}
