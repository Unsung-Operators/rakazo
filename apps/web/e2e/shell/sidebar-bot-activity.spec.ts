import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

test("shows overlapping runs on an unopened bot across reload and cancellation", async ({
  page,
}, testInfo) => {
  await signup(
    page,
    `sidebar-activity-${Date.now()}@rakazo.test`,
    "password12",
    "Sidebar Activity",
  );
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const { id: botId } = await rpc<{ id: string }>(page, "bots/create", {
    name: "Background Bot",
    description: "",
    instructions: "",
    notifyOnFinish: false,
  });
  const first = await rpc<{ threadId: string }>(page, "subThreads/create", { botId });
  const second = await rpc<{ threadId: string }>(page, "subThreads/create", { botId });
  const row = page.locator(`[data-roster-bot-id="${botId}"]`);
  const activity = row.locator("[data-sidebar-working]");
  await expect(row).toBeVisible();
  await expect(activity).toHaveCount(0);
  const chat = page.url();
  const start = (subThreadId: string) =>
    rpc(page, "threads/send", { botId, subThreadId, text: "keep working until I stop you" });
  const stop = (subThreadId: string) => rpc(page, "threads/stop", { botId, subThreadId });
  try {
    await start(first.threadId);
    await start(second.threadId);
    await expect(activity).toHaveText("Working…", { timeout: 30_000 });
    await page.reload();
    await expect(activity).toBeVisible();
    await stop(first.threadId);
    await page.reload();
    await expect(activity).toBeVisible();
    await expect(page).toHaveURL(chat);
    await captureScreenshot(page, testInfo, "sidebar-working-inactive-chat");
    await stop(second.threadId);
    await expect(activity).toHaveCount(0, { timeout: 30_000 });
  } finally {
    await Promise.allSettled([stop(first.threadId), stop(second.threadId)]);
  }
});
