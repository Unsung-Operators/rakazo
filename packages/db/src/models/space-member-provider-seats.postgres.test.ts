import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createDb } from "../database/client.js";
import { asSystem, runAsTenant } from "../database/row-security.js";
import { findModelCredentialById } from "./model-credentials.js";
import {
  listSpaceMemberProviderSeats,
  spaceMemberProviderSeatOwnerDeparted,
} from "./space-member-provider-seats.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("space member provider seat metadata (PostgreSQL)", () => {
  it.each(["member", "guest"])(
    "lists eligible seats and revokes access for a %s owner",
    async (role) => {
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
      const departed = (userId: string, connectionId = first) =>
        runAsTenant({ spaceId, userId }, () =>
          spaceMemberProviderSeatOwnerDeparted(db.prisma, { spaceId, userId, connectionId }),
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
            role: userId === owner ? role : "member",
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
        const ownerSecret = randomUUID();
        await prisma.secret.create({
          data: {
            id: ownerSecret,
            userId: owner,
            kind: "model-credential",
            ciphertext: "fixture-ciphertext-never-a-live-token",
          },
        });
        await prisma.userModelCredential.createMany({
          data: [first, second, outsiderSeat].map((id) => ({
            id,
            userId: id === outsiderSeat ? outside : owner,
            provider: "openai-codex",
            label: "Work",
            secretId: id === first ? ownerSecret : randomUUID(),
          })),
        });

        expect(
          await runAsTenant({ spaceId, userId: viewer }, () =>
            db.prisma.userModelCredential.findMany({ where: { userId: owner } }),
          ),
        ).toEqual([]);
        expect(
          await runAsTenant({ spaceId, userId: owner }, () =>
            findModelCredentialById(db.prisma, { userId: owner }, first, "openai-codex"),
          ),
        ).toMatchObject({ id: first, secretId: ownerSecret });
        expect(
          await runAsTenant({ spaceId, userId: viewer }, () =>
            findModelCredentialById(db.prisma, { userId: owner }, first, "openai-codex"),
          ),
        ).toBeNull();
        expect(
          await runAsTenant({ spaceId, userId: owner }, () =>
            db.prisma.secret.findFirst({ where: { id: ownerSecret }, select: { id: true } }),
          ),
        ).toEqual({ id: ownerSecret });
        expect(
          await runAsTenant({ spaceId, userId: viewer }, () =>
            db.prisma.secret.findFirst({ where: { id: ownerSecret }, select: { id: true } }),
          ),
        ).toBeNull();
        expect((await list(viewer)).map(({ id }) => id).sort()).toEqual([first, second].sort());
        expect(await list(viewer, first)).toEqual([
          { id: first, provider: "openai-codex", label: "Work", ownerId: owner, ownerName: owner },
        ]);
        expect(await list(viewer, outsiderSeat)).toEqual([]);
        expect(await list(outside, first)).toEqual([]);
        expect(await departed(viewer)).toBe(false);
        expect(await departed(outside)).toBe(false);

        await prisma.spaceMember.deleteMany({ where: { spaceId, userId: viewer } });
        expect(await list(viewer, first)).toEqual([]);
        await prisma.spaceMember.create({
          data: { id: randomUUID(), spaceId, organizationId, userId: viewer, createdAt },
        });
        await prisma.spaceMember.deleteMany({ where: { spaceId, userId: owner } });
        expect(await list(viewer, first)).toEqual([]);
        expect(await departed(viewer)).toBe(true);
        expect(await departed(outside)).toBe(false);
        await prisma.space.update({ where: { id: spaceId }, data: { pausedAt: new Date() } });
        expect(await departed(viewer)).toBe(false);
        await prisma.space.update({
          where: { id: spaceId },
          data: { pausedAt: null, deletingAt: new Date() },
        });
        expect(await departed(viewer)).toBe(false);
        await prisma.space.update({ where: { id: spaceId }, data: { deletingAt: null } });
        expect(await departed(viewer)).toBe(true);
        await prisma.userModelCredential.deleteMany({ where: { id: first } });
        expect(await departed(viewer)).toBe(false);
        expect(await departed(viewer, second)).toBe(true);
        await prisma.spaceMember.deleteMany({ where: { spaceId, userId: viewer } });
        expect(await departed(viewer, second)).toBe(false);
      } finally {
        try {
          await prisma.organization.deleteMany({ where: { id: organizationId } });
          await prisma.user.deleteMany({ where: { id: { in: [viewer, owner, outside] } } });
        } finally {
          await db.prisma.$disconnect();
          await db.pool.end();
        }
      }
    },
  );
});
