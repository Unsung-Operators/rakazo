import { useSyncExternalStore } from "react";

/** Whose closed threads the dialog shows, if it is open. */
type ClosedThreadsTarget = { botId: string; botName: string; spaceId: string } | null;

let target: ClosedThreadsTarget = null;
const listeners = new Set<() => void>();

function set(next: ClosedThreadsTarget) {
  target = next;
  for (const listener of listeners) listener();
}

/** Opens a bot's Closed threads view; the sidebar roster renders it. */
export function openClosedThreads(next: NonNullable<ClosedThreadsTarget>) {
  set(next);
}

export function closeClosedThreads() {
  set(null);
}

export function useClosedThreadsTarget(): ClosedThreadsTarget {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => target,
  );
}
