import type { SecretStore } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { findModelCredentialById, listSpaceMemberProviderSeats } from "@rakazo/db";
import { serverFeatureEnabled } from "../features.js";
import { aiRecipient } from "./ai-consent.js";
import { modelProviderAllowed, modelProviderAllowlist } from "./model-provider-allowlist.js";
import { modelProviderDefinition } from "./model-provider-registry.js";
import type { StoredModelSecret } from "./model-secret.js";
import { parseModelSecret } from "./model-secret.js";

const seatSources = {
  list: (...args: Parameters<typeof listSpaceMemberProviderSeats>) =>
    listSpaceMemberProviderSeats(...args),
  isPersonalCli: (provider: string) => Boolean(modelProviderDefinition(provider)?.cliConnection),
};

type SeatScope = { spaceId: string; userId: string };

/** No credential-management or secret access is granted by this listing. */
export async function selectableSpaceMemberProviderSeats(
  prisma: Pick<PrismaClient, "spaceMember">,
  scope: SeatScope,
  connectionId?: string,
  sources = seatSources,
) {
  if (!serverFeatureEnabled("space_member_providers")) return [];
  const allowlist = modelProviderAllowlist();
  return (await sources.list(prisma, { ...scope, connectionId })).filter(
    ({ provider }) => !sources.isPersonalCli(provider) && modelProviderAllowed(allowlist, provider),
  );
}

/** Requery on each use, including resume. An absent pin never selects another seat. */
export async function findSelectableSpaceMemberProviderSeat(
  prisma: Pick<PrismaClient, "spaceMember">,
  scope: SeatScope,
  connectionId: string,
  sources = seatSources,
) {
  if (!connectionId) return null;
  const seats = await selectableSpaceMemberProviderSeats(prisma, scope, connectionId, sources);
  return seats.find(({ id }) => id === connectionId) ?? null;
}

/** A missing seat is eligible for fresh-turn fallback only when its connection still exists
 * and its owner (not the requesting member) has left this live Space. Revocation, policy/allowlist
 * rejection, and endpoint/consent failures are not departure and must never trigger fallback.
 */
export async function sharedSeatOwnerDeparted(
  prisma: Pick<PrismaClient, "spaceMember" | "userModelCredential">,
  scope: SeatScope,
  connectionId: string,
) {
  if (!serverFeatureEnabled("space_member_providers") || !connectionId) return false;
  const credential = await prisma.userModelCredential.findFirst({
    where: { id: connectionId },
    select: { userId: true },
  });
  if (!credential || credential.userId === scope.userId) return false;
  const [requesterMembership, ownerMembership] = await Promise.all([
    prisma.spaceMember.findFirst({
      where: {
        spaceId: scope.spaceId,
        userId: scope.userId,
        space: {
          deletingAt: null,
          pausedAt: null,
          memberships: { some: { userId: scope.userId } },
        },
      },
      select: { id: true },
    }),
    prisma.spaceMember.findFirst({
      where: {
        spaceId: scope.spaceId,
        userId: credential.userId,
        space: {
          deletingAt: null,
          pausedAt: null,
          memberships: { some: { userId: scope.userId } },
        },
      },
      select: { id: true },
    }),
  ]);
  return Boolean(requesterMembership && !ownerMembership);
}

/** Disclose the same endpoint parsed by runtime, never a provider-only alias for a custom server. */
export function seatModelRecipient(provider: string, secret: StoredModelSecret) {
  if (secret.kind === "cli") return null;
  const baseUrl = secret.kind === "openai_compatible" ? secret.baseUrl : undefined;
  if (baseUrl ? !URL.canParse(baseUrl) : provider === "openai-compatible") return null;
  return aiRecipient({ provider, baseUrl, use: "model" });
}

export async function sharedSeatRecipient(
  deps: { prisma: PrismaClient; secretStore: Pick<SecretStore, "load"> },
  scope: SeatScope,
  connectionId: string,
) {
  const seat = await findSelectableSpaceMemberProviderSeat(deps.prisma, scope, connectionId);
  if (!seat) return null;
  const owner = { ...scope, userId: seat.ownerId };
  const credential = await findModelCredentialById(deps.prisma, owner, seat.id, seat.provider);
  if (!credential || credential.provider !== seat.provider) return null;
  const row = await deps.prisma.secret.findFirst({
    where: { id: credential.secretId, userId: owner.userId, spaceId: null },
    select: { ciphertext: true },
  });
  if (!row) return null;
  try {
    return seatModelRecipient(
      seat.provider,
      parseModelSecret(await deps.secretStore.load(row.ciphertext, credential.secretId)),
    );
  } catch {
    return null;
  }
}
