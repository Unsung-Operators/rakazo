import { SUB_THREAD_KEY_MAX_LENGTH, SUB_THREAD_TITLE_MAX_LENGTH } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";

/**
 * Where a webhook delivery asks to run, from its payload's top level or its headers. A key is a
 * name the sender picks (a Jira issue key, say) so it never stores a Rakazo id; an id names a
 * thread that already exists. Either one overrides the routines' thread modes for that delivery.
 */
export type WebhookThreadDirective = {
  key?: string;
  id?: string;
  title?: string;
  close?: boolean;
};

/** A directive the sender got wrong: answered with `status`, and nothing runs. */
export class WebhookThreadError extends Error {
  override readonly name = "WebhookThreadError";
  constructor(
    readonly status: 400 | 404,
    message: string,
  ) {
    super(message);
  }
}

const FIELDS = {
  key: ["rakazo_thread_key", "rakazo-thread-key"],
  id: ["rakazo_thread_id", "rakazo-thread-id"],
  title: ["rakazo_thread_title", "rakazo-thread-title"],
  close: ["rakazo_thread_close", "rakazo-thread-close"],
} as const;

function field(
  name: keyof typeof FIELDS,
  payload: Record<string, unknown>,
  header: (name: string) => string | undefined,
): unknown {
  const [inPayload, inHeader] = FIELDS[name];
  // The payload wins over a header, so a proxy's header never overrides what the sender wrote.
  return payload[inPayload] !== undefined ? payload[inPayload] : header(inHeader);
}

function text(value: unknown, label: string, max: number): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new WebhookThreadError(400, `${label} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new WebhookThreadError(400, `${label} is too long`);
  return trimmed || undefined;
}

/** Reads and checks the thread fields; none of them set means the delivery routes as it always did. */
export function parseWebhookThreadDirective(
  payload: Record<string, unknown>,
  header: (name: string) => string | undefined,
): WebhookThreadDirective | null {
  const key = text(field("key", payload, header), "rakazo_thread_key", SUB_THREAD_KEY_MAX_LENGTH);
  const id = text(field("id", payload, header), "rakazo_thread_id", 100);
  const title = text(
    field("title", payload, header),
    "rakazo_thread_title",
    SUB_THREAD_TITLE_MAX_LENGTH,
  );
  const rawClose = field("close", payload, header);
  if (
    rawClose !== undefined &&
    typeof rawClose !== "boolean" &&
    rawClose !== "true" &&
    rawClose !== "false"
  )
    throw new WebhookThreadError(400, "rakazo_thread_close must be true or false");
  const close = rawClose === true || rawClose === "true";
  if (key && id)
    throw new WebhookThreadError(400, "Send rakazo_thread_key or rakazo_thread_id, not both");
  if (!key && !id) {
    // A title or close with nothing to name a thread would act on no thread; say so rather than guess.
    if (title || close)
      throw new WebhookThreadError(
        400,
        "rakazo_thread_title and rakazo_thread_close need rakazo_thread_key or rakazo_thread_id",
      );
    return null;
  }
  return { ...(key ? { key } : {}), ...(id ? { id } : {}), ...(title ? { title } : {}), close };
}

/**
 * An id must name the owner's chat or a thread under it. Any other id, another bot's or another
 * Space's included, is answered as not found, so ids are not probed through a webhook.
 */
export async function assertDirectedThread(
  prisma: Pick<PrismaClient, "thread">,
  input: { spaceId: string; ownerThreadId: string; threadId: string },
): Promise<void> {
  const found = await prisma.thread.findFirst({
    where: {
      id: input.threadId,
      spaceId: input.spaceId,
      OR: [{ id: input.ownerThreadId }, { parentThreadId: input.ownerThreadId }],
    },
    select: { id: true },
  });
  if (!found) throw new WebhookThreadError(404, "Thread not found");
}
