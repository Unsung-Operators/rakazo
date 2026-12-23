import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createDb } from "../database/client.js";
import { asSystem, runAsTenant } from "../database/row-security.js";
import { listSpaceMemberProviderSeats } from "./space-member-provider-seats.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("space member provider seat metadata (PostgreSQL)", () => {
  it("keeps duplicate labels distinct and revokes access when either membership is lost", async () => {
    const db = createDb(databaseUrl!);
    const prisma = asSystem(db.prisma);
    const organizationId = randomUUID();
    const spaceId = randomUUID();
    const viewer = randomUUID();
    const owner = randomUUID();
    const outside = randomUUID();
    const first = randomUUID();
    const second = randomUUID();
    const outsiderSeat = randomUUID();
    const createdAt = new Date();
    const list = (userId: string, connectionId?: string) =>
      runAsTenant({ spaceId, userId }, () =>
        listSpaceMemberProviderSeats(db.prisma, { spaceId, userId, connectionId }),
      );
    try {
      await prisma.user.createMany({
        data: [viewer, owner, outside].map((id) => ({
          id,
          name: id,
          email: `${id}@rakazo.test`,
          emailVerified: false,
        })),
      });
      await prisma.organization.create({
        data: { id: organizationId, name: "Seats", slug: organizationId, createdAt },
      });
      await prisma.member.createMany({
        data: [viewer, owner, outside].map((userId) => ({
          id: randomUUID(),
          organizationId,
          userId,
          role: "member",
          createdAt,
        })),
      });
      await prisma.space.create({
        data: { id: spaceId, organizationId, name: "Seats", createdByUserId: viewer },
      });
      await prisma.spaceMember.createMany({
        data: [viewer, owner].map((userId) => ({
          id: randomUUID(),
          spaceId,
          organizationId,
          userId,
          createdAt,
        })),
      });
      await prisma.userModelCredential.createMany({
        data: [first, second, outsiderSeat].map((id) => ({
          id,
          userId: id === outsiderSeat ? outside : owner,
          provider: "openai-codex",
          label: "Work",
          secretId: randomUUID(),
        })),
      });

      expect((await list(viewer)).map(({ id }) => id).sort()).toEqual([first, second].sort());
      expect(await list(viewer, first)).toEqual([
        { id: first, provider: "openai-codex", label: "Work", ownerId: owner, ownerName: owner },
      ]);
      expect(await list(viewer, outsiderSeat)).toEqual([]);
      expect(await list(outside, first)).toEqual([]);

      await prisma.spaceMember.deleteMany({ where: { spaceId, userId: viewer } });
      expect(await list(viewer, first)).toEqual([]);
      await prisma.spaceMember.create({
        data: { id: randomUUID(), spaceId, organizationId, userId: viewer, createdAt },
      });
      await prisma.spaceMember.deleteMany({ where: { spaceId, userId: owner } });
      expect(await list(viewer, first)).toEqual([]);
    } finally {
      try {
        await prisma.organization.deleteMany({ where: { id: organizationId } });
        await prisma.user.deleteMany({ where: { id: { in: [viewer, owner, outside] } } });
      } finally {
        await db.prisma.$disconnect();
        await db.pool.end();
      }
    }
  });
});
