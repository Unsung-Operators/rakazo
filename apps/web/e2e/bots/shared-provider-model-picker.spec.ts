import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, openBotSettings, signup } from "../helpers/helpers";

test("one Model menu distinguishes the same model on two Space connections", async ({
  page,
}, testInfo) => {
  await signup(page, `space-model-${Date.now()}@rakazo.test`, "password12", "JD");
  await completeOnboarding(page);
  const modelId = "gpt-6.2-sol";
  const seats = [
    { id: "my-connection", label: "My ChatGPT", ownerId: "jd", ownerName: "JD" },
    { id: "their-connection", label: "Research ChatGPT", ownerId: "sam", ownerName: "Sam" },
  ].map((seat) => ({
    ...seat,
    provider: "openai-codex",
    destination: "ChatGPT",
    models: [
      {
        id: modelId,
        label: "Sol 6.2",
        thinkingLevels: seat.ownerId === "sam" ? ["off", "high"] : [],
      },
    ],
  }));
  let selected: string | null = null;
  let lookups = 0;
  let effort: string | null = null;
  await page.route("**/rpc/bots/listProviderSeats", async (route) => {
    lookups++;
    // Hold the first HTTP request open until the client's deadline aborts it.
    if (lookups === 1) return;
    if (lookups === 2) return route.abort("failed");
    await route.fulfill({
      json: {
        json: {
          selectedConnectionId: selected,
          selectedModelId: selected ? modelId : null,
          selectedThinkingLevel: effort,
          selectedSeatStatus: selected ? "available" : "none",
          seats,
        },
      },
    });
  });
  await page.route("**/rpc/bots/setProviderSeat", async (route) => {
    const { json } = route.request().postDataJSON();
    expect(json).toMatchObject({ picker: true, modelId });
    if (json.action === "setThinking") {
      expect(json).toMatchObject({ connectionId: "their-connection", thinkingLevel: "high" });
      expect(selected).toBe(json.connectionId);
      effort = json.thinkingLevel;
    } else {
      expect(json.action).toBe("select");
      selected = json.connectionId;
      effort = null;
    }
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const settings = page.getByTestId("bot-settings");
  const menu = settings.locator('button[id$="-model"]');
  await openBotSettings(page);
  const thinking = settings.getByText("Thinking", { exact: true });
  await expect(menu).toHaveCount(1);
  await expect(thinking).toBeVisible();
  await expect(settings.locator('button[id$="-thinking"]')).toHaveCount(0);
  await expect(menu).toContainText("Checking provider connections");
  await expect(menu).toBeDisabled();
  await expect(menu).toContainText("Provider connections unavailable", { timeout: 12_000 });
  await expect(menu).toBeDisabled();
  const retry = settings.getByRole("button", { name: "Retry loading provider connections" });
  await retry.click();
  await expect.poll(() => lookups).toBe(2);
  await expect(menu).toContainText("Provider connections unavailable");
  await expect(menu).toBeDisabled();
  expect(selected).toBeNull();
  await expect(thinking).toBeVisible();
  await expect(settings.locator('button[id$="-thinking"]')).toHaveCount(0);
  await retry.click();
  await expect(menu).toBeEnabled();
  await expect(settings.getByText("Model ID", { exact: true })).toHaveCount(0);
  await menu.click();
  const own = page.getByRole("option", { name: /Sol 6\.2.*My ChatGPT/ });
  const other = page.getByRole("option", { name: /Sol 6\.2.*Research ChatGPT/ });
  await expect(own).toBeVisible();
  await expect(other).toBeVisible();
  await captureScreenshot(page, testInfo, "space-model-picker-by-connection");
  await other.click();
  await expect(menu).toContainText("Research ChatGPT");
  expect(selected).toBe("their-connection");
  await expect(thinking).toBeVisible();
  const thinkingPicker = settings.locator('button[id$="-thinking"]');
  await expect(thinkingPicker).toContainText("Connection default");
  await thinkingPicker.click();
  await page.getByRole("option", { name: "High", exact: true }).click();
  await expect(thinkingPicker).toContainText("High");
  await page.reload();
  await openBotSettings(page);
  await expect(menu).toContainText("Research ChatGPT");
  await expect(thinkingPicker).toContainText("High");
  await menu.click();
  await own.click();
  await expect(menu).toContainText("My ChatGPT");
  expect(selected).toBe("my-connection");
  expect(effort).toBeNull();
  await expect(thinkingPicker).toHaveCount(0);
});
