import { AI_CONSENT_REQUIRED, AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { aiRecipient } from "../../models/ai-consent.js";
import { serializeModelSecret } from "../../models/model-secret.js";
import { PINNED_PROVIDER_NOT_CONNECTED } from "../../models/model-selection.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { resolveSharedSeatRunModel } from "./run-model.js";

const recipient = { userId: "viewer", spaceId: "space" };
const pin = { connectionId: "exact", modelId: "fixture-model" };
const provider = "openai-compatible";
const ownerId = "owner";
const endpoint = "https://provider.example.test/v1";

function fixture() {
  vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
  vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "");
  const credential = {
    id: pin.connectionId,
    userId: ownerId,
    provider,
    label: "Fixture connection",
    secretId: "owner-secret",
    userPreferences: [],
  };
  const seat = {
    userId: ownerId,
    member: { user: { name: "Owner", modelCredentials: [credential] } },
  };
  const members = vi.fn(async () => [seat]);
  const ciphertext = serializeModelSecret({
    kind: "openai_compatible",
    baseUrl: endpoint,
    apiKey: "fixture-key",
    enabledModelIds: [pin.modelId],
  });
  const secret = vi.fn(async () => ({ id: credential.secretId, ciphertext }));
  const consent = vi.fn(async () => null);
  const deps = {
    billingEnabled: false,
    deploymentModelKey: "fixture-unrelated-deployment-key",
    prisma: {
      spaceMember: { findMany: members },
      userModelCredential: { findFirst: async () => credential },
      secret: { findFirst: secret },
      aiDataConsent: { findFirst: consent },
      aiDataDecline: { findFirst: async () => null },
    },
    secretStore: { load: async (plaintext: string) => plaintext },
  } as unknown as ExecutorDeps;
  return { deps, members, secret, consent };
}

afterEach(() => vi.unstubAllEnvs());

it("requires the actual run user's consent to the exact custom endpoint", async () => {
  const { deps, consent, secret } = fixture();
  await expect(resolveSharedSeatRunModel(deps, recipient, pin)).rejects.toThrow(
    AI_CONSENT_REQUIRED,
  );
  expect(secret).toHaveBeenCalledWith({
    where: { id: "owner-secret", userId: ownerId, spaceId: null },
  });
  expect(consent).toHaveBeenCalledWith({
    where: {
      ...recipient,
      version: AI_DISCLOSURE_VERSION,
      recipientKey: aiRecipient({ provider, baseUrl: endpoint, use: "model" })?.key,
    },
    select: { recipientKey: true },
  });
});

it("refuses a resumed seat if its endpoint changed", async () => {
  const { deps, consent } = fixture();
  const prior = aiRecipient({ provider, baseUrl: `${endpoint}/old`, use: "model" });
  await expect(
    resolveSharedSeatRunModel(deps, recipient, { ...pin, recipientKey: prior?.key }),
  ).rejects.toThrow(PINNED_PROVIDER_NOT_CONNECTED);
  expect(consent).not.toHaveBeenCalled();
});

it("refuses to resume a saved seat without its exact recipient pin", async () => {
  const { deps, members, consent } = fixture();
  await expect(
    resolveSharedSeatRunModel(deps, recipient, { ...pin, requireRecipientKey: true }),
  ).rejects.toThrow(PINNED_PROVIDER_NOT_CONNECTED);
  expect(members).not.toHaveBeenCalled();
  expect(consent).not.toHaveBeenCalled();
});

it("ends setup if live membership disappears during secret resolution", async () => {
  const { deps, members, consent } = fixture();
  members.mockResolvedValueOnce(await members()).mockResolvedValueOnce([]);
  await expect(resolveSharedSeatRunModel(deps, recipient, pin)).rejects.toThrow(
    PINNED_PROVIDER_NOT_CONNECTED,
  );
  expect(consent).not.toHaveBeenCalled();
});
