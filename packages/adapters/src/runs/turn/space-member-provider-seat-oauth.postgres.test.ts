import { randomUUID } from "node:crypto";
import { AI_CONSENT_REQUIRED, AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import {
  asSystem,
  createDb,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { aiRecipient } from "../../models/ai-consent.js";
import { parseModelSecret, serializeModelSecret } from "../../models/model-secret.js";
import { PINNED_PROVIDER_NOT_CONNECTED } from "../../models/model-selection.js";
import { EncryptedSecretStore } from "../../secrets/secrets.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { resolveSharedSeatRunModel } from "./run-model.js";

const rotateProviderCredential = vi.hoisted(() => vi.fn());
vi.mock(import("../../runtime/pi/models/pi-oauth.js"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    loadProviderOAuth: (provider: string) => {
      const oauth = original.loadProviderOAuth(provider);
      return oauth && { ...oauth, refresh: rotateProviderCredential };
    },
  };
});

const url = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;

it.skipIf(!url)(
  "rotates the exact shared Codex credential under RLS for scheduled and rejected-token refreshes",
  async () => {
    const { prisma, pool } = createDb(url!);
    const system = asSystem(prisma);
    const identities: { userId: string; spaceId: string; address: string }[] = [];
    async function provision() {
      const address = `shared-oauth-${randomUUID()}@example.test`;
      const identity = await runAsSystem("shared OAuth PostgreSQL fixture", () =>
        provisionMessagingIdentity(prisma, { provider: "email", address }),
      );
      identities.push({ ...identity, address });
      return identity;
    }
    try {
      vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
      vi.stubEnv("FEATURE_SPACE_PROVIDER_MODEL_PICKER", "true");
      vi.stubEnv("FEATURE_SHARED_CODEX_EXPIRY_RECOVERY", "true");
      vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "");
      const role = await pool.query(
        "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user",
      );
      expect(role.rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
      const borrower = await provision();
      const { userId: ownerId } = await provision();
      const { spaceId, userId } = borrower;
      const { organizationId } = await system.space.findUniqueOrThrow({ where: { id: spaceId } });
      const member = { organizationId, userId: ownerId, createdAt: new Date() };
      await system.member.create({ data: { ...member, id: randomUUID(), role: "member" } });
      // The organization membership trigger adds the owner to this default Space.
      expect(
        await system.spaceMember.findFirst({ where: { spaceId, userId: ownerId } }),
      ).not.toBeNull();
      const provider = "openai-codex";
      const recipientKey = aiRecipient({ provider, use: "model" })!.key;
      const consent = { userId, spaceId, recipientKey, version: AI_DISCLOSURE_VERSION };
      await system.aiDataConsent.create({ data: consent });
      const store = new EncryptedSecretStore("disposable-shared-oauth-postgres-key");
      const writeCtx = {
        operationId: "test",
        traceId: "test",
        spaceId,
        userId: ownerId,
        signal: new AbortController().signal,
      };
      const original = {
        type: "oauth" as const,
        access: "fixture-access",
        refresh: "fixture-refresh",
        expires: Date.now() + 3_600_000,
        accountId: "fixture-account",
      };
      const encode = (credential: typeof original) =>
        serializeModelSecret({ kind: "oauth", credential });
      const stored = await store.put(encode(original), writeCtx);
      await system.secret.create({
        data: {
          id: stored.id,
          userId: ownerId,
          kind: "model-credential",
          ciphertext: stored.ciphertext,
        },
      });
      const seat = await system.userModelCredential.create({
        data: { userId: ownerId, provider, label: "Shared Codex", secretId: stored.id },
      });
      const selectSecret = () => prisma.secret.findFirst({ where: { id: stored.id } });
      expect(await runAsTenant(borrower, selectSecret)).toBeNull();
      await expect(runAsTenant({ spaceId, userId: ownerId }, selectSecret)).resolves.not.toBeNull();
      const deps = { prisma, secretStore: store, billingEnabled: false } as unknown as ExecutorDeps;
      const { resolved } = await runAsTenant(borrower, () =>
        resolveSharedSeatRunModel(deps, borrower, {
          connectionId: seat.id,
          modelId: "gpt-6.2-sol",
          recipientKey,
        }),
      );
      expect(resolved.oauth).toMatchObject(original);
      const expired = { ...original, expires: 0 };
      const replace = async (credential: typeof original) => {
        const replacement = await store.put(encode(credential), writeCtx, { recordId: stored.id });
        await system.secret.update({
          where: { id: stored.id },
          data: { ciphertext: replacement.ciphertext },
        });
      };
      const read = async () => {
        const row = await system.secret.findUniqueOrThrow({ where: { id: stored.id } });
        return parseModelSecret(await store.load(row.ciphertext, row.id));
      };
      const rotated = {
        ...original,
        access: "fixture-next-access",
        refresh: "fixture-next-refresh",
      };
      const rotate = vi.fn(async () => rotated);
      const refresh = () => runAsTenant(borrower, () => resolved.refreshOAuth!(expired, rotate));
      await replace(expired);
      await expect(refresh()).resolves.toMatchObject(rotated);
      expect(rotate).toHaveBeenCalledTimes(1);
      await expect(read()).resolves.toMatchObject({ kind: "oauth", credential: rotated });

      // A provider-rejected token can still have an hour left on the local clock.
      expect(resolved.recoverExpiredAccess).toBeTypeOf("function");
      const recover = () =>
        runAsTenant(borrower, () => resolved.recoverExpiredAccess!(original.access));
      rotateProviderCredential.mockResolvedValue(rotated);
      await replace(original);
      const recovered = await Promise.all([recover(), recover()]);
      expect(recovered).toMatchObject([rotated, rotated]);
      expect(rotate).toHaveBeenCalledTimes(1);
      expect(rotateProviderCredential).toHaveBeenCalledTimes(1);
      expect(rotateProviderCredential).toHaveBeenCalledWith(
        expect.objectContaining(original),
        expect.any(AbortSignal),
      );
      await expect(read()).resolves.toMatchObject({ kind: "oauth", credential: rotated });
      expect(await runAsTenant(borrower, selectSecret)).toBeNull();

      rotate.mockClear();
      rotateProviderCredential.mockClear();
      await replace(expired);
      await system.aiDataDecline.create({ data: consent });
      await expect(refresh()).rejects.toThrow(AI_CONSENT_REQUIRED);
      await expect(recover()).rejects.toThrow(AI_CONSENT_REQUIRED);
      await expect(read()).resolves.toMatchObject({ credential: expired });
      await system.aiDataDecline.deleteMany({ where: consent });
      const replacement = { ...expired, accountId: "different-fixture-account" };
      await replace(replacement);
      await expect(refresh()).rejects.toThrow(PINNED_PROVIDER_NOT_CONNECTED);
      await expect(recover()).rejects.toThrow(PINNED_PROVIDER_NOT_CONNECTED);
      expect(rotate).not.toHaveBeenCalled();
      expect(rotateProviderCredential).not.toHaveBeenCalled();
      await expect(read()).resolves.toMatchObject({ credential: replacement });
    } finally {
      rotateProviderCredential.mockReset();
      vi.unstubAllEnvs();
      try {
        for (const identity of identities) {
          await system.messagingIdentity.deleteMany({ where: { address: identity.address } });
          await system.organization.deleteMany({ where: { id: identity.spaceId } });
          await system.user.deleteMany({ where: { id: identity.userId } });
        }
      } finally {
        await prisma.$disconnect();
        await pool.end();
      }
    }
  },
);
