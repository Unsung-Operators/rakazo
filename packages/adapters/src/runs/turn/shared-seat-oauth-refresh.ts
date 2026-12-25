import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { AI_CONSENT_REQUIRED, AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { findModelCredentialById, runAsTenant } from "@rakazo/db";
import { refreshStoredModelCredential } from "../../models/model-credential-refresh.js";
import type { StoredModelSecret } from "../../models/model-secret.js";
import { parseModelSecret } from "../../models/model-secret.js";
import { UnavailableModelForAuthError } from "../../models/model-selection.js";
import {
  findSelectableSpaceMemberProviderSeat,
  seatModelRecipient,
} from "../../models/space-member-provider-seats.js";
import {
  CHATGPT_OAUTH_PROVIDER,
  oauthCredentialAccountId,
} from "../../runtime/pi/models/pi-oauth.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";

type RuntimeOAuth = NonNullable<AgentRunRequest["model"]["oauth"]>;

type Scope = { spaceId: string; userId: string };
type Seat = { id: string; ownerId: string; provider: string };

export async function authorizeSharedSeatSecret(
  prisma: PrismaClient,
  recipient: Scope,
  seat: Seat,
  pinnedRecipient: string | null | undefined,
  secret: StoredModelSecret,
  unavailable: () => Error,
) {
  const destination = seatModelRecipient(seat.provider, secret);
  if (!destination || (pinnedRecipient && pinnedRecipient !== destination.key)) throw unavailable();
  // Recheck live membership before consent, authentication, or catalog I/O.
  const live = await findSelectableSpaceMemberProviderSeat(prisma, recipient, seat.id);
  if (live?.ownerId !== seat.ownerId || live.provider !== seat.provider) throw unavailable();
  const where = {
    userId: recipient.userId,
    spaceId: recipient.spaceId,
    version: AI_DISCLOSURE_VERSION,
    recipientKey: destination.key,
  };
  const consentGranted = await runAsTenant(recipient, async () => {
    const [consent, decline] = await Promise.all([
      prisma.aiDataConsent.findFirst({ where, select: { recipientKey: true } }),
      prisma.aiDataDecline.findFirst({ where, select: { recipientKey: true } }),
    ]);
    return Boolean(consent && !decline);
  });
  if (!consentGranted) throw new UnavailableModelForAuthError(AI_CONSENT_REQUIRED);
  return destination.key;
}

export function bindSharedSeatOAuthRefresh({
  deps,
  owner,
  seat,
  credential,
  resolved,
  expectedRecipient,
  authorizeStoredSecret,
  unavailable,
}: {
  deps: Pick<ExecutorDeps, "prisma" | "secretStore">;
  owner: Scope;
  seat: Seat;
  credential: { id: string; secretId: string };
  resolved: {
    oauth?: RuntimeOAuth["credential"];
    refreshOAuth?: RuntimeOAuth["refresh"];
    persistOAuth?: RuntimeOAuth["persist"];
    retireOAuth?: RuntimeOAuth["retire"];
  };
  expectedRecipient: string;
  authorizeStoredSecret: (secret: StoredModelSecret) => Promise<void>;
  unavailable: () => Error;
}) {
  // Pi invokes these later, in the run requester's async context, not the owner's.
  // Reauthorize the exact shared connection before entering its owner's write path.
  if (resolved.oauth) {
    const account = oauthCredentialAccountId({ ...resolved.oauth, type: "oauth" });
    const validateRefreshSource = (secret: StoredModelSecret) => {
      if (
        seatModelRecipient(seat.provider, secret)?.key !== expectedRecipient ||
        secret.kind !== "oauth" ||
        secret.reconnectRequired ||
        (seat.provider === CHATGPT_OAUTH_PROVIDER &&
          (!account || oauthCredentialAccountId(secret.credential) !== account))
      )
        throw unavailable();
    };
    const refresh = refreshStoredModelCredential(
      deps.prisma,
      deps.secretStore,
      owner,
      credential,
      seat.provider,
      { validateRefreshSource },
    );
    resolved.refreshOAuth = (held, rotate) =>
      runAsTenant(owner, async () => {
        const current = await findModelCredentialById(deps.prisma, owner, seat.id, seat.provider);
        if (current?.secretId !== credential.secretId || current.provider !== seat.provider)
          throw unavailable();
        const row = await deps.prisma.secret.findFirst({
          where: { id: credential.secretId, userId: owner.userId, spaceId: null },
        });
        if (!row) throw unavailable();
        const secret = parseModelSecret(await deps.secretStore.load(row.ciphertext, row.id));
        validateRefreshSource(secret);
        await authorizeStoredSecret(secret);
        return refresh(held, rotate);
      });
    // The coordinated refresh owns persistence and retirement. Do not expose
    // independent writers for the coworker's credential to the runtime.
    resolved.persistOAuth = undefined;
    resolved.retireOAuth = undefined;
  }
}
