import { afterEach, describe, expect, it, vi } from "vitest";
import { LEGACY_HISTORY_WINDOW_SIZE } from "../../runtime/context/history-compaction.js";
import { historyPlan } from "./history-plan.js";

const chat = { trigger: "user" };
const alongside = { trigger: "routine", routine: { inChat: false } };
const inChat = { trigger: "routine", routine: { inChat: true } };

describe("historyPlan with history controls switched off", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("replays as built in whatever the bot and routine stored", () => {
    const stored = { replay: "none", recentMessages: 4 };
    const on = historyPlan(chat, stored);
    expect(on.reach).toBe("none");
    vi.stubEnv("RAKAZO_FEATURE_HISTORY_CONTROLS", "false");
    expect(historyPlan(chat, stored)).toEqual(historyPlan(chat, null));
    expect(historyPlan(alongside, null)).toMatchObject({ reach: "recent", controls: null });
    expect(
      historyPlan(
        { trigger: "routine", routine: { inChat: false, historyControls: stored } },
        null,
      ),
    ).toEqual(historyPlan(alongside, null));
  });
});

describe("historyPlan", () => {
  it("is the built-in replay when nothing is set", () => {
    expect(historyPlan(chat, null)).toMatchObject({
      reach: "all",
      loadLimit: LEGACY_HISTORY_WINDOW_SIZE,
      recentExchanges: 8,
      earlierTokens: undefined,
      summary: true,
      controls: null,
    });
    expect(historyPlan(alongside, null)).toMatchObject({
      reach: "recent",
      loadLimit: 10,
      ownerMessages: 10,
      earlierResults: 2,
    });
    expect(historyPlan(inChat, null)).toMatchObject({ reach: "all", ownerMessages: 0 });
    expect(historyPlan({ trigger: "created" }, null).reach).toBe("none");
    expect(historyPlan(alongside, {}, true)).toMatchObject({ reach: "none", loadLimit: 0 });
  });

  it("ignores stored controls that no longer parse", () => {
    expect(historyPlan(chat, { replay: "everything" }).controls).toBeNull();
  });

  it("replays nothing for `none` but still loads the run's own turn", () => {
    const plan = historyPlan(chat, { replay: "none" });
    expect(plan.reach).toBe("none");
    expect(plan.loadLimit).toBe(LEGACY_HISTORY_WINDOW_SIZE);
  });

  it("bounds a chat run to its latest exchanges and no older history", () => {
    expect(historyPlan(chat, { replay: "recent", recentMessages: 3 })).toMatchObject({
      reach: "all",
      loadLimit: 6,
      recentExchanges: 3,
      earlierTokens: 0,
    });
  });

  it("sets the exchanges, earlier tokens and summary of a full chat replay", () => {
    expect(
      historyPlan(chat, { recentMessages: 2, earlierTokens: 0, summary: "off" }),
    ).toMatchObject({
      reach: "all",
      recentExchanges: 2,
      earlierTokens: 0,
      summary: false,
    });
  });

  it("sets what a routine alongside its chat reads, including no earlier results", () => {
    expect(historyPlan(alongside, { recentMessages: 4, earlierRoutineResults: 0 })).toMatchObject({
      reach: "recent",
      loadLimit: 4,
      ownerMessages: 4,
      earlierResults: 0,
    });
  });

  it("lets a routine's controls replace its bot's field by field", () => {
    const run = {
      trigger: "routine",
      routine: { inChat: false, historyControls: { replay: "none" } },
    };
    expect(historyPlan(run, { replay: "full", summary: "off" })).toMatchObject({
      reach: "none",
      summary: false,
    });
    // A bot's controls do not reach a routine's own replay amounts it never set.
    expect(historyPlan(alongside, { earlierRoutineResults: 5 }).earlierResults).toBe(5);
  });

  it("lets a routine alongside its chat read all of it, as in-chat routines do", () => {
    expect(historyPlan(alongside, { replay: "full" })).toMatchObject({
      reach: "all",
      loadLimit: LEGACY_HISTORY_WINDOW_SIZE,
      ownerMessages: 0,
    });
  });

  it("reads no earlier routine results for a routine that runs in its own threads", () => {
    const own = (threadMode: string, historyControls?: unknown) => ({
      trigger: "routine",
      routine: { inChat: false, threadMode, historyControls },
    });
    expect(historyPlan(own("main"), null).earlierResults).toBe(2);
    expect(historyPlan(own("new"), null).earlierResults).toBe(0);
    expect(historyPlan(own("keyed"), null).earlierResults).toBe(0);
    // An explicit control still wins.
    expect(historyPlan(own("new", { earlierRoutineResults: 3 }), null).earlierResults).toBe(3);
  });
});
