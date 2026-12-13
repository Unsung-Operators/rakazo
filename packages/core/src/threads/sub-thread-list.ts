import type { SubThreadView } from "@rakazo/contracts";

/** Newest first: a thread has no activity time yet, so creation order stands in for it. */
function newestFirst(a: SubThreadView, b: SubThreadView): number {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt);
}

/** Splits a bot's threads into open ones, shown first, and closed ones, shown collapsed. */
export function splitSubThreads(threads: readonly SubThreadView[]): {
  open: SubThreadView[];
  closed: SubThreadView[];
} {
  const open = threads.filter((thread) => thread.closedAt === null).sort(newestFirst);
  const closed = threads.filter((thread) => thread.closedAt !== null).sort(newestFirst);
  return { open, closed };
}

/** What to call a thread: its title, else its key, else null so the caller can use a fallback. */
export function subThreadName(thread: Pick<SubThreadView, "title" | "key">): string | null {
  return thread.title?.trim() || thread.key?.trim() || null;
}

/**
 * The thread each main-chat message started, for the "thread started" marker. A message that
 * started several shows the newest one. Threads with no parent message (made from the menu, a
 * webhook or a routine) belong to no message.
 */
export function threadsByParentMessage(
  threads: readonly SubThreadView[],
): Map<string, SubThreadView> {
  const byMessage = new Map<string, SubThreadView>();
  for (const thread of [...threads].sort(newestFirst).reverse()) {
    if (thread.parentMessageId) byMessage.set(thread.parentMessageId, thread);
  }
  return byMessage;
}

const LABEL_LENGTH = 60;

/**
 * What a thread shows as its title: its name, else the start of the message it started from,
 * else null so the caller can use a fallback. Keeps an unnamed thread recognisable.
 */
export function subThreadLabel(
  thread: Pick<SubThreadView, "title" | "key">,
  startText?: string | null,
): string | null {
  const name = subThreadName(thread);
  if (name) return name;
  const line = startText?.trim().split(/\r?\n/, 1)[0]?.trim();
  if (!line) return null;
  return line.length > LABEL_LENGTH ? `${line.slice(0, LABEL_LENGTH - 1).trimEnd()}…` : line;
}
