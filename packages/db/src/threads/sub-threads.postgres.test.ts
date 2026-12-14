import { randomUUID } from "node:crypto";
import { ClientError } from "@rakazo/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureMemberThread } from "../bots/member-threads.js";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem, runAsTenant } from "../database/row-security.js";
import { createThreadMessage } from "./messages.js";
import {
  closeSubThread,
  createSubThread,
  getSubThread,
  listOpenSubThreadsForActor,
  listSubThreads,
  renameSubThread,
  reopenSubThread,
} from "./sub-threads.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

// Ada owns a Space shared with Bea. One bot is shared, one is private (a chat per member).
describePostgres("sub-threads (PostgreSQL)", () => {
  const suffix = randomUUID();
  const ada = `sub-ada-${suffix}`;
  const bea = `sub-bea-${suffix}`;
  const organization = `sub-org-${suffix}`;
  const space = `sub-space-${suffix}`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let sharedBot = "";
  let sharedMain = "";
  let privateBot = "";
  let adaPrivateMain = "";
  let beaPrivateMain = "";

  const as = <T>(userId: string, fn: () => Promise<T>) =>
    runAsTenant({ spaceId: space, userId }, fn);
  const actor = (userId: string) => ({ spaceId: space, userId });
  const code = async (promise: Promise<unknown>) =>
    promise.then(
      () => undefined,
      (error: unknown) => (error instanceof ClientError ? error.kind : String(error)),
    );

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
    const fixture = asSystem(prisma);
    const now = new Date();
    for (const id of [ada, bea]) {
      await fixture.user.create({
        data: { id, name: id.split("-")[1]!, email: `${id}@example.test`, emailVerified: false },
      });
    }
    await fixture.organization.create({
      data: { id: organization, name: "Sub", slug: organization, createdAt: now },
    });
    await fixture.space.create({ data: { id: space, organizationId: organization, name: "Sub" } });
    for (const [userId, role] of [
      [ada, "owner"],
      [bea, "member"],
    ] as const) {
      await fixture.member.create({
        data: { id: randomUUID(), organizationId: organization, userId, role, createdAt: now },
      });
      await fixture.spaceMember.create({
        data: {
          id: randomUUID(),
          organizationId: organization,
          spaceId: space,
          userId,
          role,
          createdAt: now,
        },
      });
    }
    const shared = await fixture.bot.create({
      data: {
        spaceId: space,
        userId: ada,
        name: "Shared",
        color: "blue",
        thread: { create: { spaceId: space, userId: ada } },
      },
      include: { thread: true },
    });
    sharedBot = shared.id;
    sharedMain = shared.thread!.id;
    const priv = await fixture.bot.create({
      data: {
        spaceId: space,
        userId: ada,
        name: "Private",
        color: "red",
        conversationMode: "private",
      },
    });
    privateBot = priv.id;
    adaPrivateMain = await ensureMemberThread(fixture, {
      spaceId: space,
      userId: ada,
      botId: privateBot,
    });
    beaPrivateMain = await ensureMemberThread(fixture, {
      spaceId: space,
      userId: bea,
      botId: privateBot,
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await asSystem(prisma).space.deleteMany({ where: { id: space } });
    await asSystem(prisma).organization.deleteMany({ where: { id: organization } });
    await asSystem(prisma).user.deleteMany({ where: { id: { in: [ada, bea] } } });
    await close();
  });

  it("branches from a message, and leaves the columns that find a bot's chat empty", async () => {
    const message = await as(ada, () =>
      createThreadMessage(prisma, {
        threadId: sharedMain,
        role: "user",
        blocks: [{ kind: "text", text: "start here" }],
        authorUserId: ada,
      }),
    );
    const created = await as(ada, () =>
      createSubThread(prisma, actor(ada), {
        parentThreadId: sharedMain,
        parentMessageId: message.id,
        title: "  Plan  ",
      }),
    );
    expect(created).toMatchObject({
      parentThreadId: sharedMain,
      parentMessageId: message.id,
      botId: sharedBot,
      title: "Plan",
      key: null,
      closedAt: null,
    });
    const row = await asSystem(prisma).thread.findUniqueOrThrow({ where: { id: created.id } });
    expect(row).toMatchObject({ botId: null, memberBotId: null, groupId: null });
    // The bot's own chat is still the main one.
    expect(
      (
        await asSystem(prisma).bot.findUniqueOrThrow({
          where: { id: sharedBot },
          include: { thread: true },
        })
      ).thread?.id,
    ).toBe(sharedMain);
  });

  // The owner checks (threads_owner_chk, threads_member_pair_chk) once demanded exactly one owner
  // column on every row, so the first sub-thread insert failed with a check violation.
  it("lets the owner checks accept a sub-thread and still reject an ownerless main chat", async () => {
    const fixture = asSystem(prisma);
    const base = { spaceId: space, userId: ada, createdAt: new Date() };
    const parentId = sharedMain;
    const sub = await fixture.thread.create({
      data: { ...base, id: randomUUID(), parentThreadId: parentId, key: `chk-${randomUUID()}` },
    });
    expect(sub.botId).toBeNull();
    // A main chat still needs exactly one owner column.
    await expect(fixture.thread.create({ data: { ...base, id: randomUUID() } })).rejects.toThrow();
    // A sub-thread may not carry an owner column of its own.
    await expect(
      fixture.thread.create({
        data: { ...base, id: randomUUID(), parentThreadId: parentId, helperBotId: sharedBot },
      }),
    ).rejects.toThrow();
  });

  it("refuses a sub-thread of a sub-thread, of another chat's message, or of a missing chat", async () => {
    const first = await as(ada, () =>
      createSubThread(prisma, actor(ada), { parentThreadId: sharedMain }),
    );
    expect(
      await code(as(ada, () => createSubThread(prisma, actor(ada), { parentThreadId: first.id }))),
    ).toBe("NOT_FOUND");
    const foreign = await as(ada, () =>
      createThreadMessage(prisma, {
        threadId: adaPrivateMain,
        role: "user",
        blocks: [{ kind: "text", text: "elsewhere" }],
        authorUserId: ada,
      }),
    );
    expect(
      await code(
        as(ada, () =>
          createSubThread(prisma, actor(ada), {
            parentThreadId: sharedMain,
            parentMessageId: foreign.id,
          }),
        ),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("keeps a key unique per chat, and lets each member use it in their own private chat", async () => {
    await as(ada, () =>
      createSubThread(prisma, actor(ada), { parentThreadId: sharedMain, key: "PROJ-1" }),
    );
    expect(
      await code(
        as(bea, () =>
          createSubThread(prisma, actor(bea), { parentThreadId: sharedMain, key: "PROJ-1" }),
        ),
      ),
    ).toBe("CONFLICT");
    await as(ada, () =>
      createSubThread(prisma, actor(ada), { parentThreadId: adaPrivateMain, key: "PROJ-1" }),
    );
    await as(bea, () =>
      createSubThread(prisma, actor(bea), { parentThreadId: beaPrivateMain, key: "PROJ-1" }),
    );
  });

  it("gives a private chat's sub-thread to its member alone", async () => {
    const mine = await as(ada, () =>
      createSubThread(prisma, actor(ada), { parentThreadId: adaPrivateMain, title: "Mine" }),
    );
    expect(
      await asSystem(prisma).thread.findUniqueOrThrow({ where: { id: mine.id } }),
    ).toMatchObject({ memberUserId: ada });
    expect(await code(as(bea, () => getSubThread(prisma, actor(bea), mine.id)))).toBe("NOT_FOUND");
    expect(
      await code(
        as(bea, () => createSubThread(prisma, actor(bea), { parentThreadId: adaPrivateMain })),
      ),
    ).toBe("NOT_FOUND");
    const listed = await as(bea, () =>
      listSubThreads(prisma, actor(bea), { parentThreadId: adaPrivateMain, state: "all" }),
    );
    expect(listed).toEqual([]);
    // A shared bot's sub-thread is the whole Space's.
    const shared = await as(ada, () =>
      createSubThread(prisma, actor(ada), { parentThreadId: sharedMain }),
    );
    expect((await as(bea, () => getSubThread(prisma, actor(bea), shared.id))).id).toBe(shared.id);
  });

  it("closes out of the default list, stays readable, and reopens when a message arrives", async () => {
    const thread = await as(ada, () =>
      createSubThread(prisma, actor(ada), { parentThreadId: sharedMain, key: "close-me" }),
    );
    const open = () =>
      as(ada, () =>
        listSubThreads(prisma, actor(ada), { parentThreadId: sharedMain, key: "close-me" }),
      );
    expect(await open()).toHaveLength(1);
    const closed = await as(ada, () => closeSubThread(prisma, actor(ada), thread.id));
    expect(closed.closedAt).toBeInstanceOf(Date);
    expect(await open()).toEqual([]);
    expect(
      await as(ada, () =>
        listSubThreads(prisma, actor(ada), { parentThreadId: sharedMain, state: "closed" }),
      ),
    ).toHaveLength(1);
    expect(
      (await as(ada, () => getSubThread(prisma, actor(ada), thread.id))).closedAt,
    ).not.toBeNull();
    expect(
      (await as(ada, () => renameSubThread(prisma, actor(ada), thread.id, "Renamed"))).title,
    ).toBe("Renamed");

    const reopened = await as(ada, () => reopenSubThread(prisma, actor(ada), thread.id));
    expect(reopened.closedAt).toBeNull();
    const events = await asSystem(prisma).event.findMany({
      where: { threadId: thread.id, type: "thread.meta" },
    });
    expect(events.map((event) => event.payload)).toEqual([{ reopened: true }]);

    // A second reopen is a no-op: no second event.
    await as(ada, () => reopenSubThread(prisma, actor(ada), thread.id));
    expect(
      await asSystem(prisma).event.count({ where: { threadId: thread.id, type: "thread.meta" } }),
    ).toBe(1);
  });

  it("lists only open threads for the sidebar, and a reopened thread returns to it", async () => {
    const created = await as(ada, () =>
      createSubThread(prisma, actor(ada), { parentThreadId: sharedMain, title: "sidebar" }),
    );
    const ids = async () =>
      (await as(ada, () => listOpenSubThreadsForActor(prisma, actor(ada)))).map((item) => item.id);
    expect(await ids()).toContain(created.id);
    await as(ada, () => closeSubThread(prisma, actor(ada), created.id));
    expect(await ids()).not.toContain(created.id);
    await as(ada, () => reopenSubThread(prisma, actor(ada), created.id));
    expect(await ids()).toContain(created.id);
  });

  it("deletes sub-threads with their chat", async () => {
    const bot = await asSystem(prisma).bot.create({
      data: {
        spaceId: space,
        userId: ada,
        name: "Doomed",
        color: "green",
        thread: { create: { spaceId: space, userId: ada } },
      },
      include: { thread: true },
    });
    const sub = await as(ada, () =>
      createSubThread(prisma, actor(ada), { parentThreadId: bot.thread!.id }),
    );
    await asSystem(prisma).bot.delete({ where: { id: bot.id } });
    expect(await asSystem(prisma).thread.findUnique({ where: { id: sub.id } })).toBeNull();
  });
});
