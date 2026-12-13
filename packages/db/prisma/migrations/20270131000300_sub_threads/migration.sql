-- Sub-threads: a bot's chat can branch into threads that keep their own history and summary.
-- Existing rows are main chats, so nothing is backfilled. A sub-thread copies its parent's
-- spaceId and memberUserId (the row security policies key on them) and leaves botId, memberBotId
-- and groupId null, so every query that finds a bot's chat by those columns still skips it.
ALTER TABLE "threads"
  ADD COLUMN "parentThreadId" TEXT,
  ADD COLUMN "parentMessageId" TEXT,
  ADD COLUMN "key" TEXT,
  ADD COLUMN "title" TEXT,
  ADD COLUMN "closedAt" TIMESTAMP(3);

ALTER TABLE "threads"
  ADD CONSTRAINT "threads_parentThreadId_fkey"
    FOREIGN KEY ("parentThreadId") REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "threads_parentMessageId_fkey"
    FOREIGN KEY ("parentMessageId") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "threads_sub_thread_fields_check"
    CHECK ("parentThreadId" IS NOT NULL
      OR ("parentMessageId" IS NULL AND "key" IS NULL AND "title" IS NULL AND "closedAt" IS NULL)),
  ADD CONSTRAINT "threads_sub_thread_owner_check"
    CHECK ("parentThreadId" IS NULL
      OR ("botId" IS NULL AND "memberBotId" IS NULL AND "groupId" IS NULL
        AND "externalConversationId" IS NULL));

CREATE INDEX "threads_parentThreadId_idx" ON "threads"("parentThreadId");

-- Prisma cannot declare a partial index: a key names one sub-thread per parent chat.
CREATE UNIQUE INDEX "threads_parent_key_key" ON "threads"("parentThreadId", "key")
  WHERE "key" IS NOT NULL;

-- The owner checks describe main chats only: exactly one owner column, and a member only on a
-- member's bot chat. A sub-thread has no owner column of its own and carries its parent's member.
-- NOT VALID commits without a scan; each is validated in its own later migration.
ALTER TABLE "threads" DROP CONSTRAINT "threads_owner_chk";
ALTER TABLE "threads" ADD CONSTRAINT "threads_owner_chk" CHECK (
  CASE WHEN "parentThreadId" IS NULL
    THEN num_nonnulls("botId", "groupId", "externalConversationId", "helperBotId", "memberBotId") = 1
    ELSE num_nonnulls("botId", "groupId", "externalConversationId", "helperBotId", "memberBotId") = 0
  END
) NOT VALID;
ALTER TABLE "threads" DROP CONSTRAINT "threads_member_pair_chk";
ALTER TABLE "threads" ADD CONSTRAINT "threads_member_pair_chk" CHECK (
  "parentThreadId" IS NOT NULL
  OR (
    ("memberBotId" IS NULL OR "memberUserId" IS NOT NULL)
    AND ("memberUserId" IS NULL OR "memberBotId" IS NOT NULL OR "helperBotId" IS NOT NULL)
  )
) NOT VALID;
