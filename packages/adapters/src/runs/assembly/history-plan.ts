import type { HistoryControls } from "@rakazo/contracts";
import { effectiveHistoryControls, HistoryControlsSchema } from "@rakazo/contracts";
import { serverFeatureEnabled } from "../../features.js";
import { LEGACY_HISTORY_WINDOW_SIZE } from "../../runtime/context/history-compaction.js";
import type { HistoryReach } from "./run-instructions.prompt.js";

/** Messages a routine running alongside its chat reads: the chat's latest, as people saw them. */
const ROUTINE_RECENT_MESSAGES = 10;
/** Replies of the routine's own earlier runs it also reads, so it can tell what is new. */
const ROUTINE_EARLIER_RESULTS = 2;
/** Exchanges a chat run always replays whole. */
const CHAT_RECENT_EXCHANGES = 8;

/** A stored controls value; one that no longer parses changes nothing. */
function storedControls(value: unknown): HistoryControls | null {
  const parsed = HistoryControlsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * How much of its chat a run reads. A routine that runs in its chat reads all of it; one that runs
 * alongside reads its latest messages and its own earlier results. A creation intro and a check-in
 * read none.
 */
function runHistoryReach(run: {
  trigger: string;
  routine?: { inChat: boolean } | null;
}): HistoryReach {
  if (run.trigger === "created") return "none";
  if (run.trigger !== "routine") return "all";
  if (!run.routine) return "none";
  return run.routine.inChat ? "all" : "recent";
}

type HistoryPlan = {
  reach: HistoryReach;
  /** Messages read from the chat, before the routine's own owner messages and results. */
  loadLimit: number;
  ownerMessages: number;
  earlierResults: number;
  /** Whether the chat's compacted summary is replayed. */
  summary: boolean;
  /** Exchanges replayed whole whatever the token budget. */
  recentExchanges: number;
  /** Tokens of older history kept whole; undefined keeps the built-in amount. */
  earlierTokens: number | undefined;
  /** The controls that applied, null when none were set. */
  controls: HistoryControls | null;
};

/**
 * What a run replays: its trigger's built-in amounts, changed field by field by the bot's history
 * controls and then its routine's. With no controls set the plan is the built-in one.
 */
export function historyPlan(
  run: {
    trigger: string;
    routine?: { inChat: boolean; historyControls?: unknown; threadMode?: string } | null;
  },
  botControls: unknown,
  ownerComputerRoutine = false,
): HistoryPlan {
  // A deployment with history controls switched off replays every run as it was built in.
  const controlsOn = serverFeatureEnabled("history_controls");
  const set = effectiveHistoryControls(
    controlsOn ? storedControls(botControls) : null,
    controlsOn && run.trigger === "routine" ? storedControls(run.routine?.historyControls) : null,
  );
  const controls = Object.keys(set).length > 0 ? set : null;
  let reach = runHistoryReach(run);
  const routine = run.trigger === "routine";
  if (set.replay === "none") reach = "none";
  else if (reach !== "none" && set.replay === "recent") reach = routine ? "recent" : "all";
  else if (reach === "recent" && set.replay === "full") reach = "all";
  if (ownerComputerRoutine) reach = "none";
  const bounded = reach === "recent";
  // A chat run bounded to its latest exchanges reads no more than they cover.
  const chatRecent = !routine && set.replay === "recent";
  const recentExchanges = routine
    ? CHAT_RECENT_EXCHANGES
    : (set.recentMessages ?? CHAT_RECENT_EXCHANGES);
  return {
    reach,
    // A run that replays nothing still loads its window: the run reads its own turn from it.
    loadLimit: ownerComputerRoutine
      ? 0
      : reach === "none"
        ? LEGACY_HISTORY_WINDOW_SIZE
        : bounded
          ? (set.recentMessages ?? ROUTINE_RECENT_MESSAGES)
          : chatRecent
            ? recentExchanges * 2
            : LEGACY_HISTORY_WINDOW_SIZE,
    ownerMessages: bounded ? (set.recentMessages ?? ROUTINE_RECENT_MESSAGES) : 0,
    // A routine in its own threads has no earlier results to tell from: its thread is its own.
    earlierResults: bounded
      ? (set.earlierRoutineResults ??
        (run.routine?.threadMode && run.routine.threadMode !== "main"
          ? 0
          : ROUTINE_EARLIER_RESULTS))
      : 0,
    summary: set.summary !== "off",
    recentExchanges,
    earlierTokens: chatRecent ? 0 : set.earlierTokens,
    controls,
  };
}
