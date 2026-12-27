import { AI_CONSENT_REQUIRED, AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { currentDbContext, runAsTenant } from "@rakazo/db";
import { afterEach, expect, it, vi } from "vitest";

import { sharedCodexExpiryRecoveryEnabled } from "../../features.js";
import { aiRecipient } from "../../models/ai-consent.js";
import { serializeModelSecret } from "../../models/model-secret.js";
import {
  PINNED_PROVIDER_NOT_CONNECTED,
  UnavailableModelForAuthError,
} from "../../models/model-selection.js";
import { findSelectableSpaceMemberProviderSeat } from "../../models/space-member-provider-seats.js";
import { resolveRuntimeModel } from "../../runtime/pi/pi-runtime-models.js";
import { reliableModelStream } from "../../runtime/pi/stream/pi-runtime-stream.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import {
  isDepartedSeatFallbackEligible,
  resolvedModelRunFields,
  resolveSharedSeatRunModel,
} from "./run-model.js";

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

function fixture(connectionProvider = provider) {
  vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
  vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "");
  const connections = [
    {
      id: pinnedId,
      userId: pinnedOwner,
      provider: connectionProvider,
      label: "Pinned",
      secretId: "pinned-secret",
    },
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
  const ownerScope = { kind: "tenant", userId: pinnedOwner, spaceId: recipient.spaceId };
  const persist = vi.fn(async ({ data }: { data: { ciphertext: string } }) => {
    expect(currentDbContext()).toEqual(ownerScope);
    secretsById.set("pinned-secret", data.ciphertext);
  });
  const tx = {
    $executeRaw: vi.fn(),
    secret: {
      findUnique: vi.fn(async () => {
        const context = currentDbContext();
        if (context?.kind !== "tenant" || context.userId !== pinnedOwner) return null;
        return { ciphertext: secretsById.get("pinned-secret") };
      }),
      update: persist,
    },
  };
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
      $transaction: (fn: (client: typeof tx) => unknown) => fn(tx),
      spaceMember: { findMany: members },
      userModelCredential: { findFirst: credentialLookup },
      secret: { findFirst: secret },
      aiDataConsent: { findFirst: consent },
      aiDataDecline: { findFirst: decline },
    },
    secretStore: { load, put: async (plaintext: string) => ({ ciphertext: plaintext }) },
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
    secretsById,
    persist,
    lockedRead: tx.secret.findUnique,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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

it.each(["rotate", "consent revoked", "owner departed", "flag off", "account changed"])(
  "runs a delayed shared Codex refresh under the credential owner: %s",
  async (scenario) => {
    const provider = "openai-codex";
    const state = fixture(provider);
    const destination = aiRecipient({ provider, use: "model" })!;
    state.approvals.add(`${recipient.userId}:${destination.key}`);
    const original = {
      type: "oauth" as const,
      access: "fixture-access",
      refresh: "fixture-refresh",
      expires: Date.now() + 3_600_000,
      accountId: "fixture-account",
    };
    state.secretsById.set(
      "pinned-secret",
      serializeModelSecret({ kind: "oauth", credential: original }),
    );
    const { resolved } = await runAsTenant(recipient, () =>
      resolveSharedSeatRunModel(state.deps, recipient, {
        connectionId: pinnedId,
        modelId: "gpt-6.2-sol",
        recipientKey: destination.key,
      }),
    );
    expect(resolved.oauth).toMatchObject(original);
    const held = { ...original, expires: 0 };
    state.secretsById.set(
      "pinned-secret",
      serializeModelSecret({
        kind: "oauth",
        credential: {
          ...held,
          accountId: scenario === "account changed" ? "different-fixture-account" : held.accountId,
        },
      }),
    );
    if (scenario === "consent revoked") state.approvals.clear();
    if (scenario === "owner departed") state.activeOwners.delete(pinnedOwner);
    if (scenario === "flag off") vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "false");
    const rotated = { ...original, access: "fixture-next-access", refresh: "fixture-next-refresh" };
    const rotate = vi.fn(async () => rotated);
    const refresh = runAsTenant(recipient, () => resolved.refreshOAuth!(held, rotate));
    if (scenario === "rotate") {
      await expect(refresh).resolves.toMatchObject(rotated);
      expect(rotate).toHaveBeenCalledTimes(1);
      expect(state.persist).toHaveBeenCalledTimes(1);
    } else {
      await expect(refresh).rejects.toThrow(
        scenario === "consent revoked" ? AI_CONSENT_REQUIRED : PINNED_PROVIDER_NOT_CONNECTED,
      );
      expect(rotate).not.toHaveBeenCalled();
      expect(state.persist).not.toHaveBeenCalled();
    }
  },
);

function fakeCodexAccess(account: string, version: string) {
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: account } };
  return `fake.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${version}`;
}

function fakeCodexAnswer() {
  const packet = {
    type: "response.completed",
    response: {
      id: "resp_fixture",
      status: "completed",
      output: [
        {
          id: "msg_fixture",
          role: "assistant",
          type: "message",
          status: "completed",
          content: [{ type: "output_text", text: "Recovered", annotations: [] }],
        },
      ],
    },
  };
  const packets = [
    { type: "response.output_item.done", output_index: 0, item: packet.response.output[0] },
    packet,
  ];
  return new Response(packets.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

it.each([
  { scenario: "success", sends: 2, renewals: 1, success: true },
  { scenario: "generic 401", sends: 2, renewals: 0, success: false },
  { scenario: "transient 429", sends: 2, renewals: 0, success: true },
  { scenario: "account switched after refresh", sends: 1, renewals: 1, success: false },
  { scenario: "flag off", sends: 2, renewals: 0, success: false },
  { scenario: "picker off", sends: 2, renewals: 0, success: false },
  { scenario: "repeated 401", sends: 2, renewals: 1, success: false },
  { scenario: "accepted stream error", sends: 1, renewals: 0, success: false },
  { scenario: "consent revoked", sends: 1, renewals: 0, success: false },
  { scenario: "account switched under lock", sends: 1, renewals: 0, success: false },
  { scenario: "concurrent refresh under lock", sends: 2, renewals: 0, success: true },
])(
  "recovers only the rejected shared Codex SSE POST: $scenario",
  async ({ scenario, sends, renewals, success }) => {
    const provider = "openai-codex";
    const state = fixture(provider);
    vi.stubEnv("FEATURE_SPACE_PROVIDER_MODEL_PICKER", String(scenario !== "picker off"));
    vi.stubEnv("FEATURE_SHARED_CODEX_EXPIRY_RECOVERY", scenario === "flag off" ? "false" : "");
    expect(
      sharedCodexExpiryRecoveryEnabled(),
      process.env.FEATURE_SHARED_CODEX_EXPIRY_RECOVERY,
    ).toBe(scenario !== "flag off" && scenario !== "picker off");
    const seatScope = `${recipient.userId}:${aiRecipient({ provider, use: "model" })!.key}`;
    state.approvals.add(seatScope);
    const account = "fixture-account";
    const original = {
      type: "oauth" as const,
      access: fakeCodexAccess(account, "old"),
      refresh: "fixture-refresh",
      expires: Date.now() + 3_600_000,
      accountId: account,
    };
    const next = {
      ...original,
      access: fakeCodexAccess(account, "new"),
      refresh: "fixture-next-refresh",
    };
    const stored = (credential: typeof original) =>
      serializeModelSecret({ kind: "oauth", credential });
    state.secretsById.set("pinned-secret", stored(original));
    const renew = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://auth.openai.com/oauth/token");
      expect(String(init?.body)).toContain(original.refresh);
      expect(currentDbContext()).toMatchObject({ kind: "tenant", userId: pinnedOwner });
      return Response.json({
        access_token: next.access,
        refresh_token: next.refresh,
        expires_in: 3600,
      });
    });
    if (scenario === "account switched after refresh") {
      state.persist.mockImplementationOnce(async () => {
        state.secretsById.set(
          "pinned-secret",
          stored({ ...next, accountId: "other", access: fakeCodexAccess("other", "new") }),
        );
      });
    }
    vi.stubGlobal("fetch", renew);
    const { resolved, modelId } = await resolveSharedSeatRunModel(state.deps, recipient, {
      connectionId: pinnedId,
      modelId: "gpt-5.3-codex",
    });
    const target = resolveRuntimeModel({
      provider,
      id: modelId,
      ...resolvedModelRunFields(resolved),
    });
    const wire: { auth: string | null; account: string | null; payload: Buffer }[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      expect(request.url).toBe("https://chatgpt.com/backend-api/codex/responses");
      wire.push({
        auth: request.headers.get("authorization"),
        account: request.headers.get("chatgpt-account-id"),
        payload: Buffer.from(await request.arrayBuffer()),
      });
      if (scenario === "accepted stream error") {
        return new Response(
          'data: {"type":"response.failed","response":{"error":{"code":"token_expired"}}}\n\n',
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (scenario === "transient 429" && wire.length === 1)
        return new Response("rate limited", { status: 429, headers: { "retry-after-ms": "0" } });
      if (wire.length === 2 && success) return fakeCodexAnswer();
      if (scenario === "consent revoked") state.approvals.delete(seatScope);
      if (
        scenario === "account switched under lock" ||
        scenario === "concurrent refresh under lock"
      ) {
        const latest =
          scenario === "account switched under lock"
            ? { ...next, accountId: "other", access: fakeCodexAccess("other", "new") }
            : { ...next, expires: 0 };
        state.lockedRead.mockResolvedValueOnce({ ciphertext: stored(latest) });
      }
      return Response.json(
        {
          error: {
            code: scenario === "generic 401" ? "invalid_token" : "token_expired",
            message: "Your authentication token has expired. Please try refreshing it.",
          },
        },
        { status: 401 },
      );
    });
    const events = await runAsTenant(recipient, async () => {
      const stream = reliableModelStream(
        target.models,
        target.model!,
        { messages: [{ role: "user", content: "Hello", timestamp: 0 }] },
        {
          fetch,
          maxRetries: 1,
        },
        undefined,
        () => target.credentials?.accessToken,
        undefined,
        undefined,
        target.credentials?.recoverExpiredAccess,
      );
      const types = [];
      for await (const event of stream) types.push(event.type);
      const result = await stream.result();
      if (success)
        expect(result.content).toContainEqual(
          expect.objectContaining({ type: "text", text: "Recovered" }),
        );
      else expect(result.stopReason).toBe("error");
      return types;
    });
    expect(events.filter((type) => type === "start")).toHaveLength(
      success || scenario === "accepted stream error" ? 1 : 0,
    );
    expect(fetch).toHaveBeenCalledTimes(sends);
    expect(renew).toHaveBeenCalledTimes(renewals);
    expect(state.persist).toHaveBeenCalledTimes(renewals);
    expect(wire[0]).toMatchObject({ auth: `Bearer ${original.access}`, account });
    if (sends === 2)
      expect(wire[1]).toEqual({
        auth: `Bearer ${renewals || scenario === "concurrent refresh under lock" ? next.access : original.access}`,
        account,
        payload: wire[0]?.payload,
      });
  },
);
