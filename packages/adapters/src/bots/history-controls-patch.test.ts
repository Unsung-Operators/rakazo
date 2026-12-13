import { Prisma } from "@rakazo/db";
import { describe, expect, it } from "vitest";
import { botSettingsData, parseBotSettingsPatch } from "./update-bot-patch.js";

const bot = { id: "b1", disabledBuiltinTools: [] };

describe("update_bot history controls", () => {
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
