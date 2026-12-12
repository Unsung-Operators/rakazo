import type { HistoryControls } from "@rakazo/contracts";
import {
  HISTORY_EARLIER_RESULTS_MAX,
  HISTORY_EARLIER_TOKENS_MAX,
  HISTORY_RECENT_MESSAGES_MAX,
} from "@rakazo/contracts";

/**
 * The `historyControls` argument of the tools that set how much earlier chat a run reads. The
 * fields are named in the description and checked on save, which keeps the tool list short.
 */
export function historyControlsSpec(description: string) {
  return { type: "object", description } as const;
}

/** A card's one-line reading of a change to a bot's history controls. */
export function describeHistoryControls(controls: HistoryControls | null | undefined): string {
  const entries = Object.entries(controls ?? {});
  return entries.length ? entries.map(([key, value]) => `${key} ${value}`).join(", ") : "built-in";
}
