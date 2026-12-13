import { expect, test } from "@playwright/test";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
} from "../helpers/helpers";

type ThreadRead = { messages: { role: string }[]; run?: { status: string } | null };

test("reply in thread starts a thread and the run answers inside it", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `reply-thread-${stamp}@rakazo.test`, "password12", "Reply Thread");
  await completeOnboarding(page);
  const botId = activeBotId(page);
  const transcript = page.getByTestId("transcript");

  const parentText = `thread-parent-${stamp}`;
  const composer = page.getByRole("combobox", { name: /^Message/ });
  await composer.fill(parentText);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const parentRow = transcript.locator("[data-message-id]").filter({ hasText: parentText }).first();
  await expect(parentRow).toBeVisible({ timeout: 20_000 });
  const mainBotBubbles = await transcript.getByTestId("message-bot-bubble").count();

  await parentRow.hover();
  await parentRow.getByTestId("message-hover-rail").getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Reply in thread" }).click();

  const dialog = page.getByTestId("sub-thread-dialog");
  await expect(dialog).toBeVisible();
  // The thread quotes the message it started from.
  await expect(dialog.getByTestId("sub-thread-quote")).toContainText(parentText);

  const inThread = `in-thread-${stamp}`;
  await dialog.getByRole("textbox", { name: "Message in this thread" }).fill(inThread);
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog.getByTestId("sub-thread-message").filter({ hasText: inThread })).toBeVisible({
    timeout: 20_000,
  });
  // The run answers in the thread.
  await expect(
    dialog.locator('[data-testid="sub-thread-message"][data-role="bot"]'),
  ).not.toHaveCount(0, { timeout: 45_000 });
  await captureScreenshot(page, testInfo, "reply-in-thread-dialog");

  // The thread's reply never lands in the main chat; the parent now carries the marker.
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(parentRow.getByTestId("sub-thread-marker")).toBeVisible();
  await expect(transcript.getByText(inThread)).toHaveCount(0);
  await expect(transcript.getByTestId("message-bot-bubble")).toHaveCount(mainBotBubbles);

  const threads = await rpc<{ threadId: string }[]>(page, "subThreads/list", {
    botId,
    state: "all",
  });
  expect(threads).toHaveLength(1);
  const read = await rpc<ThreadRead>(page, "threads/get", {
    botId,
    subThreadId: threads[0]?.threadId,
  });
  expect(read.messages.some((message) => message.role === "bot")).toBe(true);
});
