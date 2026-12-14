import { describe, expect, it } from "vitest";
import { selectBuiltinToolsForRun } from "../runs/tools/run-tool-selection.js";
import { closeThreadFromTool, closeThreadTool } from "./thread-tools.js";

const MAIN = "main";
const OTHER_MAIN = "other-main";

type Row = { id: string; spaceId: string; parentThreadId: string | null; closedAt: Date | null };

const botOf = (id: string | null) => (id === OTHER_MAIN ? "other-bot" : "b");
const withParent = (row?: Row) =>
  row
    ? {
        ...row,
        parentThread: row.parentThreadId
          ? { botId: botOf(row.parentThreadId), memberBotId: null }
          : null,
      }
    : null;

/** The slice of the thread table closeSubThread and close_thread read and write. */
function fakePrisma(rows: Row[]) {
  const find = ({ where }: { where: { id: string; spaceId: string } }) =>
    withParent(rows.find((r) => r.id === where.id && r.spaceId === where.spaceId));
  return {
    thread: {
      findFirst: async (args: { where: { id: string; spaceId: string } }) => find(args),
      update: async ({ where, data }: { where: { id: string }; data: { closedAt: Date } }) => {
        const row = rows.find((r) => r.id === where.id) as Row;
        row.closedAt = data.closedAt;
        return withParent(row);
      },
    },
  };
}

function setup(env: Record<string, string> = {}) {
  const rows: Row[] = [
    { id: MAIN, spaceId: "s", parentThreadId: null, closedAt: null },
    { id: "t1", spaceId: "s", parentThreadId: MAIN, closedAt: null },
    { id: "t2", spaceId: "s", parentThreadId: MAIN, closedAt: null },
    { id: "closed", spaceId: "s", parentThreadId: MAIN, closedAt: new Date() },
    { id: OTHER_MAIN, spaceId: "s", parentThreadId: null, closedAt: null },
    { id: "foreign", spaceId: "s", parentThreadId: OTHER_MAIN, closedAt: null },
  ];
  const ctx = (threadId: string, parent: string | null) => ({
    prisma: fakePrisma(rows) as never,
    spaceId: "s",
    userId: "u",
    botId: "b",
    thread: { id: threadId, parentThreadId: parent },
    env,
  });
  return { rows, ctx };
}

const closedAt = (rows: Row[], id: string) => rows.find((r) => r.id === id)?.closedAt;

describe("close_thread", () => {
  it("closes the current sub-thread with no arguments", async () => {
    const { rows, ctx } = setup();
    expect(await closeThreadFromTool(ctx("t1", MAIN), {})).toEqual({
      closed: true,
      threadId: "t1",
    });
    expect(closedAt(rows, "t1")).toBeInstanceOf(Date);
    expect(closedAt(rows, "t2")).toBeNull();
  });

  it("closes another sub-thread of the same chat by id", async () => {
    const { rows, ctx } = setup();
    expect(await closeThreadFromTool(ctx("t1", MAIN), { threadId: "t2" })).toEqual({
      closed: true,
      threadId: "t2",
    });
    expect(closedAt(rows, "t2")).toBeInstanceOf(Date);
    expect(closedAt(rows, "t1")).toBeNull();
  });

  it("closes a sub-thread by id from the main chat", async () => {
    const { rows, ctx } = setup();
    expect(await closeThreadFromTool(ctx(MAIN, null), { threadId: "t1" })).toEqual({
      closed: true,
      threadId: "t1",
    });
    expect(closedAt(rows, "t1")).toBeInstanceOf(Date);
  });

  it("refuses the main chat", async () => {
    const { rows, ctx } = setup();
    expect(await closeThreadFromTool(ctx(MAIN, null), {})).toMatchObject({
      error: expect.stringContaining("main chat"),
    });
    expect(await closeThreadFromTool(ctx("t1", MAIN), { threadId: MAIN })).toMatchObject({
      error: expect.stringContaining("main chat"),
    });
    expect(closedAt(rows, MAIN)).toBeNull();
  });

  it("refuses a thread of another chat or bot", async () => {
    const { rows, ctx } = setup();
    expect(await closeThreadFromTool(ctx("t1", MAIN), { threadId: "foreign" })).toMatchObject({
      error: expect.stringContaining("different chat"),
    });
    expect(closedAt(rows, "foreign")).toBeNull();
  });

  it("refuses an unknown or already closed thread", async () => {
    const { ctx } = setup();
    expect(await closeThreadFromTool(ctx("t1", MAIN), { threadId: "nope" })).toEqual({
      error: "Thread not found.",
    });
    expect(await closeThreadFromTool(ctx("t1", MAIN), { threadId: "closed" })).toEqual({
      error: "That thread is already closed.",
    });
  });

  it("rejects every call when its flag is off", async () => {
    const { rows, ctx } = setup({ RAKAZO_FEATURE_THREAD_CLOSE_TOOL: "0" });
    expect(await closeThreadFromTool(ctx("t1", MAIN), {})).toMatchObject({
      error: expect.stringContaining("turned off"),
    });
    expect(closedAt(rows, "t1")).toBeNull();
  });

  it("rejects every call when sub-threads are off", async () => {
    const { rows, ctx } = setup({ RAKAZO_FEATURE_SUB_THREADS: "false" });
    expect(await closeThreadFromTool(ctx("t1", MAIN), {})).toMatchObject({
      error: expect.stringContaining("turned off"),
    });
    expect(closedAt(rows, "t1")).toBeNull();
  });
});

describe("close_thread offering", () => {
  const options = {
    graphicalToolsAllowed: false,
    groupId: null,
    trigger: "user",
    semanticMemoryEnabled: false,
    messagingChannelRun: false,
  };
  const names = (closeThreadEnabled?: boolean) =>
    selectBuiltinToolsForRun({ ...options, closeThreadEnabled }).map((t) => t.name);

  it("is offered only when enabled", () => {
    expect(names(true)).toContain(closeThreadTool.name);
    expect(names(false)).not.toContain(closeThreadTool.name);
    expect(names(undefined)).not.toContain(closeThreadTool.name);
  });
});
