import type { SubThreadView } from "@rakazo/contracts";
import { subThreadName } from "./sub-thread-list.js";

/**
 * The order of a bot's open threads in every thread list: running and queued threads first,
 * then the rest, each group alphabetical by name (case-insensitive, locale-aware). Untitled
 * threads come last in their group, oldest first. Ties keep their given order. Closed threads
 * are left out.
 */
export function orderOpenSubThreads(threads: readonly SubThreadView[]): SubThreadView[] {
  const collator = new Intl.Collator(undefined, { sensitivity: "accent", numeric: true });
  const keyed = threads
    .filter((thread) => thread.closedAt === null)
    .map((thread, index) => ({
      thread,
      index,
      active: Boolean(thread.runState),
      name: subThreadName(thread),
    }));
  keyed.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (a.name === null || b.name === null) {
      if (a.name !== b.name) return a.name === null ? 1 : -1;
      const byCreated = Date.parse(a.thread.createdAt) - Date.parse(b.thread.createdAt);
      return byCreated || a.index - b.index;
    }
    return collator.compare(a.name, b.name) || a.index - b.index;
  });
  return keyed.map((item) => item.thread);
}
