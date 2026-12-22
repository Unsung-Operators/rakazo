import { AI_CONSENT_REQUIRED, AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { afterEach, expect, it, vi } from "vitest";

import { aiRecipient } from "../../models/ai-consent.js";
import { serializeModelSecret } from "../../models/model-secret.js";
import {
  PINNED_PROVIDER_NOT_CONNECTED,
  UnavailableModelForAuthError,
} from "../../models/model-selection.js";
import { findSelectableSpaceMemberProviderSeat } from "../../models/space-member-provider-seats.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { isDepartedSeatFallbackEligible, resolveSharedSeatRunModel } from "./run-model.js";

type SeatQuery = {
  where?: { spaceId?: string };
  select?: {
    member?: {
      select?: {
        user?: {
          select?: { modelCredentials?: { where?: { id?: string } } };
        };
      };
    };
  };
};

function queriedConnectionId(query: SeatQuery | undefined) {
  return query?.select?.member?.select?.user?.select?.modelCredentials?.where?.id;
}

const recipient = { userId: "routine-runner", spaceId: "space" };
const pinnedId = "seat-pinned";
const alternateId = "seat-alternate";
const modelId = "fixture-model";
const provider = "openai-compatible";
const pinnedOwner = "seat-owner";
const alternateOwner = "alternate-owner";
const endpoint = "https://pinned.example.test/v1";
const alternateEndpoint = "https://alternate.example.test/v1";

function fixture() {
  vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
  vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "");
  const connections = [
    { id: pinnedId, userId: pinnedOwner, provider, label: "Pinned", secretId: "pinned-secret" },
    {
      id: alternateId,
      userId: alternateOwner,
      provider,
      label: "Alternate",
      secretId: "alternate-secret",
    },
  ];
  const activeOwners = new Set([pinnedOwner, alternateOwner]);
  const activeConnections = new Set([pinnedId, alternateId]);
  const members = vi.fn(async (query?: SeatQuery) => {
    const connectionId = queriedConnectionId(query);
    return [pinnedOwner, alternateOwner]
      .filter((ownerId) => activeOwners.has(ownerId))
      .map((ownerId) => ({
        userId: ownerId,
        member: {
          user: {
            name: ownerId === pinnedOwner ? "Pinned owner" : "Alternate owner",
            modelCredentials: connections
              .filter(
                (connection) =>
                  connection.userId === ownerId &&
                  activeConnections.has(connection.id) &&
                  (!connectionId || connection.id === connectionId),
              )
              .map(({ id, provider, label }) => ({ id, provider, label })),
          },
        },
      }));
  });

  const credentialLookup = vi.fn(async ({ where }: { where: { id: string; userId: string } }) => {
    const connection = connections.find(
      (candidate) =>
        candidate.id === where.id &&
        candidate.userId === where.userId &&
        activeConnections.has(candidate.id),
    );
    return connection ? { ...connection, userPreferences: [] } : null;
  });
  const secretsById = new Map([
    [
      "pinned-secret",
      serializeModelSecret({
        kind: "openai_compatible" as const,
        baseUrl: endpoint,
        apiKey: "fixture-pinned-key",
        enabledModelIds: [modelId],
      }),
    ],
    [
      "alternate-secret",
      serializeModelSecret({
        kind: "openai_compatible" as const,
        baseUrl: alternateEndpoint,
        apiKey: "fixture-alternate-key",
        enabledModelIds: [modelId],
      }),
    ],
  ]);
  const secret = vi.fn(async ({ where }: { where: { id: string } }) => {
    const ciphertext = secretsById.get(where.id);
    return ciphertext ? { id: where.id, ciphertext } : null;
  });
  const approvals = new Set<string>();
  const consent = vi.fn(async ({ where }: { where: { userId: string; recipientKey: string } }) =>
    approvals.has(`${where.userId}:${where.recipientKey}`)
      ? { recipientKey: where.recipientKey }
      : null,
  );
  const decline = vi.fn(async () => null);
  const load = vi.fn(async (ciphertext: string) => ciphertext);
  const deps = {
    billingEnabled: false,
    deploymentModelKey: "fixture-unrelated-deployment-key",
    prisma: {
      spaceMember: { findMany: members },
      userModelCredential: { findFirst: credentialLookup },
      secret: { findFirst: secret },
      aiDataConsent: { findFirst: consent },
      aiDataDecline: { findFirst: decline },
    },
    secretStore: { load },
  } as unknown as ExecutorDeps;
  return {
    deps,
    activeOwners,
    activeConnections,
    members,
    credentialLookup,
    secret,
    load,
    consent,
    approvals,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.each([
  { change: "the pinned seat owner's Space departure", kind: "departure", dispatch: "queued" },
  { change: "revocation of the pinned connection", kind: "revocation", dispatch: "queued" },
  { change: "the pinned seat owner's Space departure", kind: "departure", dispatch: "resumed" },
  { change: "revocation of the pinned connection", kind: "revocation", dispatch: "resumed" },
])(
  "revalidates the pinned seat at $dispatch dispatch after $change and never substitutes another seat",
  async ({ kind, dispatch }) => {
    const state = fixture();
    const pin = { connectionId: pinnedId, modelId };
    const destination = aiRecipient({ provider, baseUrl: endpoint, use: "model" })!;

    if (dispatch === "queued") {
      // A persisted pin is still checked when the queued turn finally reaches dispatch.
      await expect(
        findSelectableSpaceMemberProviderSeat(state.deps.prisma, recipient, pin.connectionId),
      ).resolves.toMatchObject({ id: pinnedId, ownerId: pinnedOwner });
    } else {
      // Resume an already-approved run; the saved endpoint key is not a new seat-selection hint.
      state.approvals.add(`${recipient.userId}:${destination.key}`);
      const firstDispatch = await resolveSharedSeatRunModel(state.deps, recipient, pin);
      expect(firstDispatch.recipientKey).toBe(destination.key);
    }

    if (kind === "departure") state.activeOwners.delete(pinnedOwner);
    else state.activeConnections.delete(pinnedId);

    const callsBeforeDispatch = {
      credential: state.credentialLookup.mock.calls.length,
      secret: state.secret.mock.calls.length,
      load: state.load.mock.calls.length,
      consent: state.consent.mock.calls.length,
    };
    const dispatchPin = dispatch === "resumed" ? { ...pin, recipientKey: destination.key } : pin;
    await expect(resolveSharedSeatRunModel(state.deps, recipient, dispatchPin)).rejects.toThrow(
      PINNED_PROVIDER_NOT_CONNECTED,
    );

    expect(
      state.members.mock.calls.every(([query]) => queriedConnectionId(query) === pinnedId),
    ).toBe(true);
    expect(state.credentialLookup).toHaveBeenCalledTimes(callsBeforeDispatch.credential);
    expect(state.secret).toHaveBeenCalledTimes(callsBeforeDispatch.secret);
    expect(state.load).toHaveBeenCalledTimes(callsBeforeDispatch.load);
    expect(state.consent).toHaveBeenCalledTimes(callsBeforeDispatch.consent);
  },
);

it("uses a routine runner's approval for its exact pinned seat and carries it into resume", async () => {
  const state = fixture();
  const destination = aiRecipient({ provider, baseUrl: endpoint, use: "model" })!;
  const pin = { connectionId: pinnedId, modelId };

  // The seat owner's approval is not the routine runner's permission to use the endpoint.
  state.approvals.add(`${pinnedOwner}:${destination.key}`);
  await expect(resolveSharedSeatRunModel(state.deps, recipient, pin)).rejects.toThrow(
    AI_CONSENT_REQUIRED,
  );
  expect(state.consent).toHaveBeenCalledWith({
    where: {
      ...recipient,
      version: AI_DISCLOSURE_VERSION,
      recipientKey: destination.key,
    },
    select: { recipientKey: true },
  });

  state.approvals.add(`${recipient.userId}:${destination.key}`);
  const dispatched = await resolveSharedSeatRunModel(state.deps, recipient, pin);
  expect(dispatched.seat).toMatchObject({ id: pinnedId, ownerId: pinnedOwner });
  expect(dispatched.recipientKey).toBe(destination.key);
  expect(state.credentialLookup).toHaveBeenLastCalledWith({
    where: { id: pinnedId, userId: pinnedOwner, provider },
    include: { userPreferences: { where: { userId: pinnedOwner } } },
  });
  expect(state.secret).toHaveBeenLastCalledWith({
    where: { id: "pinned-secret", userId: pinnedOwner, spaceId: null },
  });
  expect(state.load).toHaveBeenLastCalledWith(expect.any(String), "pinned-secret");

  // A resumed attempt keeps the saved endpoint approval and the same credential pin, even though
  // another eligible seat exists in the Space.
  const resumed = await resolveSharedSeatRunModel(state.deps, recipient, {
    ...pin,
    recipientKey: dispatched.recipientKey,
  });
  expect(resumed.seat).toMatchObject({ id: pinnedId, ownerId: pinnedOwner });
  expect(resumed.recipientKey).toBe(dispatched.recipientKey);
  expect(
    state.members.mock.calls.slice(-2).every(([query]) => queriedConnectionId(query) === pinnedId),
  ).toBe(true);
  expect(state.credentialLookup).toHaveBeenLastCalledWith({
    where: { id: pinnedId, userId: pinnedOwner, provider },
    include: { userPreferences: { where: { userId: pinnedOwner } } },
  });
});

it("allows departure fallback only for an unavailable pinned seat, never consent denial", () => {
  expect(
    isDepartedSeatFallbackEligible(new UnavailableModelForAuthError(PINNED_PROVIDER_NOT_CONNECTED)),
  ).toBe(true);
  expect(
    isDepartedSeatFallbackEligible(new UnavailableModelForAuthError(AI_CONSENT_REQUIRED)),
  ).toBe(false);
  expect(isDepartedSeatFallbackEligible(new Error(PINNED_PROVIDER_NOT_CONNECTED))).toBe(false);
});
