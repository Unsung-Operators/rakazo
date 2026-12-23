import type { PrismaClient } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";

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
  prisma: Pick<PrismaClient, "$queryRaw">,
  input: { spaceId: string; userId: string; connectionId: string },
): Promise<boolean> {
  // Check positive requester membership and owner absence in one snapshot. A revoked
  // requester or paused Space must not look like a departed owner and enable fallback.
  const [result] = await runAsSystem(
    "check whether an exact provider-seat owner departed a live Space",
    () =>
      prisma.$queryRaw<Array<{ departed: boolean }>>`
        SELECT EXISTS (
          SELECT 1
          FROM user_model_credentials credential
          JOIN spaces space ON space.id = ${input.spaceId}
          JOIN space_members requester ON requester."spaceId" = space.id
            AND requester."userId" = ${input.userId}
          WHERE credential.id = ${input.connectionId}
            AND credential."userId" <> requester."userId"
            AND space."deletingAt" IS NULL
            AND space."pausedAt" IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM space_members owner
              WHERE owner."spaceId" = space.id AND owner."userId" = credential."userId"
            )
        ) AS departed
      `,
  );
  return result?.departed === true;
}
