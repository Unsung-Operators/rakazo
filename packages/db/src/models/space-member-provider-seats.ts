import type { PrismaClient } from "../database/client.js";
import { runAsSystem, runAsTenant } from "../database/row-security.js";

/**
 * Metadata only, for the shared-seat picker and exact-seat authorization. Keep both
 * membership checks in the same query; an organization membership alone is not enough.
 * This is not permission to manage the credential or to bypass endpoint consent.
 */
export async function listSpaceMemberProviderSeats(
  prisma: Pick<PrismaClient, "spaceMember">,
  input: { spaceId: string; userId: string; connectionId?: string },
) {
  const rows = await runAsSystem(
    "list metadata for provider credentials of live Space members",
    () =>
      prisma.spaceMember.findMany({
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
      }),
  );
  return rows.flatMap(({ userId, member: { user } }) =>
    user.modelCredentials.map((connection) => ({
      ...connection,
      ownerId: userId,
      ownerName: user.name,
    })),
  );
}

/** Return only whether a still-existing exact seat's owner left this live Space. */
export async function spaceMemberProviderSeatOwnerDeparted(
  prisma: Pick<PrismaClient, "spaceMember" | "userModelCredential">,
  input: { spaceId: string; userId: string; connectionId: string },
): Promise<boolean> {
  const requester = await runAsTenant({ spaceId: input.spaceId, userId: input.userId }, () =>
    prisma.spaceMember.findFirst({
      where: {
        spaceId: input.spaceId,
        userId: input.userId,
        space: {
          deletingAt: null,
          pausedAt: null,
          memberships: { some: { userId: input.userId } },
        },
      },
      select: { id: true },
    }),
  );
  if (!requester) return false;

  return runAsSystem(
    "check whether an exact provider-seat owner departed a live Space",
    async () => {
      const credential = await prisma.userModelCredential.findFirst({
        where: { id: input.connectionId },
        select: { userId: true },
      });
      if (!credential || credential.userId === input.userId) return false;
      const ownerMembership = await prisma.spaceMember.findFirst({
        where: {
          spaceId: input.spaceId,
          userId: credential.userId,
          space: {
            deletingAt: null,
            pausedAt: null,
            memberships: { some: { userId: input.userId } },
          },
        },
        select: { id: true },
      });
      return !ownerMembership;
    },
  );
}
