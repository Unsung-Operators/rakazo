import * as z from "zod";

export const HISTORY_RECENT_MESSAGES_MAX = 50;
export const HISTORY_EARLIER_TOKENS_MAX = 65_536;
export const HISTORY_EARLIER_RESULTS_MAX = 10;

/**
 * How much earlier chat a run replays. Every field is optional: one left out keeps the built-in
 * amount for that kind of run. A routine's controls replace its bot's, field by field.
 */
export const HistoryControlsSchema = z
  .object({
    /** `full` replays the chat, `recent` only its latest messages, `none` nothing before the prompt. */
    replay: z.enum(["full", "recent", "none"]).optional(),
    /** Latest messages kept whole. */
    recentMessages: z.number().int().min(0).max(HISTORY_RECENT_MESSAGES_MAX).optional(),
    /** Tokens of older history kept whole beside them; 0 keeps none. */
    earlierTokens: z.number().int().min(0).max(HISTORY_EARLIER_TOKENS_MAX).optional(),
    /** Whether the chat's compacted summary is replayed. */
    summary: z.enum(["on", "off"]).optional(),
    /** Replies of a routine's own earlier runs it reads, to tell what is new. */
    earlierRoutineResults: z.number().int().min(0).max(HISTORY_EARLIER_RESULTS_MAX).optional(),
  })
  .strict();
export type HistoryControls = z.infer<typeof HistoryControlsSchema>;

/** The stored value of a setting that may hold none: no controls at all is stored as null. */
export function normalizeHistoryControls(controls: HistoryControls | null | undefined) {
  if (!controls) return null;
  const set = Object.fromEntries(Object.entries(controls).filter(([, v]) => v !== undefined));
  return Object.keys(set).length > 0 ? (set as HistoryControls) : null;
}

/** A routine's controls over its bot's, field by field. */
export function effectiveHistoryControls(
  bot: HistoryControls | null | undefined,
  routine?: HistoryControls | null,
): HistoryControls {
  return { ...bot, ...routine };
}
