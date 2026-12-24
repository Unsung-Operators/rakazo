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
    models: [{ id: modelId, label: "Sol 6.2" }],
  }));
  let selected: string | null = null;
  await page.route("**/rpc/bots/listProviderSeats", (route) =>
    route.fulfill({
      json: {
        json: {
          selectedConnectionId: selected,
          selectedModelId: selected ? modelId : null,
          selectedSeatStatus: selected ? "available" : "none",
          seats,
        },
      },
    }),
  );
  await page.route("**/rpc/bots/setProviderSeat", async (route) => {
    const { json } = route.request().postDataJSON();
    expect(json).toMatchObject({ picker: true, action: "select", modelId });
    selected = json.connectionId;
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const settings = page.getByTestId("bot-settings");
  const menu = settings.locator('button[id$="-model"]');
  await openBotSettings(page);
  await expect(menu).toHaveCount(1);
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
  await page.reload();
  await openBotSettings(page);
  await expect(menu).toContainText("Research ChatGPT");
  await menu.click();
  await own.click();
  await expect(menu).toContainText("My ChatGPT");
  expect(selected).toBe("my-connection");
});
