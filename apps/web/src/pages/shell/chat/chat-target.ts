/**
 * What a chat view is showing: a bot's main chat, or one of its sub-threads. A main chat is a
 * target without a `subThreadId`, so code keyed on the target behaves as it did keyed on the bot.
 */
export type ChatTarget = { botId: string; subThreadId?: string | undefined };

/** One stable string per target, for cache keys and "is this still the same chat" checks. */
export function targetKey(target: ChatTarget): string {
  return target.subThreadId ? `${target.botId}/${target.subThreadId}` : target.botId;
}

export function sameTarget(a: ChatTarget | undefined, b: ChatTarget | undefined): boolean {
  if (!a || !b) return a === b;
  return targetKey(a) === targetKey(b);
}

/** The RPC input that addresses this target. */
export function targetInput(target: ChatTarget): { botId: string; subThreadId?: string } {
  return target.subThreadId
    ? { botId: target.botId, subThreadId: target.subThreadId }
    : { botId: target.botId };
}

/** Everything that differs between a main chat and a thread lives here, not in scattered checks. */
type ChatCapabilities = {
  canClear: boolean;
  canCall: boolean;
  canOpenThreads: boolean;
  /** Files are uploaded against the bot's main chat; a thread cannot take them yet. */
  canAttach: boolean;
  showMainChatBar: boolean;
};

export function chatCapabilities(target: ChatTarget): ChatCapabilities {
  const inThread = Boolean(target.subThreadId);
  return {
    canClear: !inThread,
    canCall: !inThread,
    canOpenThreads: !inThread,
    canAttach: !inThread,
    showMainChatBar: inThread,
  };
}
