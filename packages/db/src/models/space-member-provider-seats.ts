import type { PrismaClient } from "../database/client.js";

/**
 * Metadata only, for the shared-seat picker and exact-seat authorization. Keep both
 * membership checks in the same query; an organization membership alone is not enough.
 * This is not permission to manage the credential or to bypass endpoint consent.
 */
export async function listSpaceMemberProviderSeats(
  prisma: Pick<PrismaClient, "spaceMember">,
  input: { spaceId: string; userId: string; connectionId?: string },
) {
  const rows = await prisma.spaceMember.findMany({
    where: {
      spaceId: input.spaceId,
      space: {
        deletingAt: null,
        pausedAt: null,
        memberships: { some: { userId: input.userId } },
      },
    },
    select: {
      userId: true,
      member: {
        select: {
          user: {
            select: {
              name: true,
              modelCredentials: {
                where: input.connectionId ? { id: input.connectionId } : undefined,
                select: { id: true, provider: true, label: true },
                orderBy: [{ label: "asc" }, { id: "asc" }],
              },
            },
          },
        },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.flatMap(({ userId, member: { user } }) =>
    user.modelCredentials.map((connection) => ({
      ...connection,
      ownerId: userId,
      ownerName: user.name,
    })),
  );
}
