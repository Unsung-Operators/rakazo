import { Prisma } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { botSettingsData, parseBotSettingsPatch } from "./update-bot-patch.js";

const bot = { id: "b1", disabledBuiltinTools: [] };

describe("update_bot history controls", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuses controls when this server has them switched off, and still takes other settings", () => {
    vi.stubEnv("RAKAZO_FEATURE_HISTORY_CONTROLS", "false");
    expect(parseBotSettingsPatch({ historyControls: { recentMessages: 4 } }, bot)).toEqual({
      error: "History controls are turned off on this server.",
    });
    expect(parseBotSettingsPatch({ replyMode: "chat" }, bot)).toHaveProperty("patch");
  });

  it("accepts controls and stores them without unset fields", () => {
    const parsed = parseBotSettingsPatch(
      { historyControls: { replay: "recent", recentMessages: 4 } },
      bot,
    );
    expect(parsed).toEqual({
      patch: { historyControls: { replay: "recent", recentMessages: 4 } },
    });
  });

  it("refuses values outside the allowed range and unknown fields", () => {
    expect(parseBotSettingsPatch({ historyControls: { recentMessages: 51 } }, bot)).toHaveProperty(
      "error",
    );
    expect(parseBotSettingsPatch({ historyControls: { replay: "all" } }, bot)).toHaveProperty(
      "error",
    );
    expect(parseBotSettingsPatch({ historyControls: { unknown: 1 } }, bot)).toHaveProperty("error");
  });

  it("clears the stored controls when none are set", () => {
    const parsed = parseBotSettingsPatch({ historyControls: {} }, bot);
    if ("error" in parsed) throw new Error(parsed.error);
    expect(botSettingsData(parsed.patch).historyControls).toBe(Prisma.DbNull);
  });
});
