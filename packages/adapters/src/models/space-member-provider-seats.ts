import type { PrismaClient } from "@rakazo/db";
import { listSpaceMemberProviderSeats } from "@rakazo/db";
import { connectablePersonalCli } from "../cli-models/personal-cli-connections.js";
import { serverFeatureEnabled } from "../features.js";
import { modelProviderAllowed, modelProviderAllowlist } from "./model-provider-allowlist.js";

const seatSources = {
  list: listSpaceMemberProviderSeats,
  isPersonalCli: (provider: string) => Boolean(connectablePersonalCli(provider)),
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
