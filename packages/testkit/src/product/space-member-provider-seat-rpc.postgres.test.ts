import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { EncryptedSecretStore, serializeModelSecret } from "@rakazo/adapters";
import { expect, it, vi } from "vitest";
import { discardBotIntroRun } from "../discard-bot-intro.js";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

const databaseUrl = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;
const origin = "http://127.0.0.1:5173";

it.skipIf(!databaseUrl)(
  "lists a current Space teammate's ChatGPT connection through the real RPC",
  async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "rakazo-provider-seats-"));
    const encryptionKey = "disposable-provider-seat-test-key";
    const { createApp } = await import("@rakazo/api/app");
    vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
    vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "");
    const bedrockModel = "global.anthropic.claude-haiku-5-5";
    vi.stubEnv("PI_DEFAULT_PROVIDER", "amazon-bedrock");
    vi.stubEnv("PI_DEFAULT_MODEL", bedrockModel);
    vi.stubEnv("PI_DEFAULT_CREDENTIALS", "host");
    vi.stubEnv("MODEL_CREDIT_OFFERINGS", undefined);
    const handles = await createApp({
      databaseUrl: databaseUrl!,
      dataDir,
      encryptionKey,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      signupsEnabled: "true",
      webOrigin: origin,
      authUrl: origin,
    });
    const db = asSystem(handles.prisma);
    async function signUp(name: string) {
      const response = await handles.app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({
          email: `${name}-${randomUUID()}@example.test`,
          password: "test-password-123",
          name,
        }),
      });
      expect(response.status).toBeLessThan(400);
      return sessionCookieHeader(response);
    }
    const rpc = async (cookie: string, procedure: string, json: unknown = {}) => {
      const response = await handles.app.request(`/rpc/${procedure}`, {
        method: "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: JSON.stringify({ json }),
      });
      return { status: response.status, body: ((await response.json()) as { json: unknown }).json };
    };
    try {
      const viewer = await signUp("Viewer");
      const owner = await signUp("Coworker");
      const outside = await signUp("Outsider");
      const me = await rpc(viewer, "me");
      expect(me.body).toMatchObject({
        defaultProvider: "amazon-bedrock",
        defaultModel: bedrockModel,
        defaultCredentialId: null,
        hostCredentialProvider: "amazon-bedrock",
      });
      const { userId, spaceId } = me.body as {
        userId: string;
        spaceId: string;
      };
      const ownerId = ((await rpc(owner, "me")).body as { userId: string }).userId;
      const outsideId = ((await rpc(outside, "me")).body as { userId: string }).userId;
      const { organizationId } = await db.space.findUniqueOrThrow({ where: { id: spaceId } });
      const stamp = new Date();
      const ownerMember = await db.member.create({
        data: {
          id: randomUUID(),
          organizationId,
          userId: ownerId,
          role: "guest",
          createdAt: stamp,
        },
      });
      await db.spaceMember.upsert({
        where: { spaceId_userId: { spaceId, userId: ownerId } },
        create: { id: randomUUID(), spaceId, organizationId, userId: ownerId, createdAt: stamp },
        update: {},
      });
      const store = new EncryptedSecretStore(encryptionKey);
      const plaintext = serializeModelSecret({
        kind: "oauth",
        credential: {
          type: "oauth",
          access: "test-access",
          refresh: "test-refresh",
          expires: Date.now() + 3600_000,
        },
      });
      async function connection(accountId: string, label: string) {
        const record = await store.put(plaintext, {
          operationId: "test",
          traceId: "test",
          userId: accountId,
          spaceId,
          signal: new AbortController().signal,
        });
        await db.secret.create({
          data: {
            id: record.id,
            userId: accountId,
            kind: "model-credential",
            ciphertext: record.ref,
          },
        });
        return db.userModelCredential.create({
          data: { userId: accountId, provider: "openai-codex", label, secretId: record.id },
        });
      }
      const ownSeat = await connection(userId, "My ChatGPT");
      const seat = await connection(ownerId, "Coworker's renamed ChatGPT");
      await connection(outsideId, "Private ChatGPT");
      const bot = await rpc(viewer, "bots/create", {
        name: "Seat test",
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      });
      expect(bot.status).toBe(200);
      const { id: botId } = bot.body as { id: string };
      await discardBotIntroRun(handles, viewer, botId);
      const list = () => rpc(viewer, "bots/listProviderSeats", { botId });
      for (const role of ["guest", "member"]) {
        await db.member.update({ where: { id: ownerMember.id }, data: { role } });
        const answer = await list();
        expect(answer.status).toBe(200);
        expect(answer.body).toMatchObject({
          seats: expect.arrayContaining([
            expect.objectContaining({ id: ownSeat.id }),
            expect.objectContaining({
              id: seat.id,
              ownerId,
              provider: "openai-codex",
              label: seat.label,
              destination: expect.any(String),
            }),
          ]),
        });
        expect((answer.body as { seats: unknown[] }).seats).toHaveLength(2);
        expect(JSON.stringify(answer.body)).not.toMatch(/test-access|test-refresh|secretId/);
      }
      vi.stubEnv("FEATURE_SPACE_PROVIDER_MODEL_PICKER", "true");
      vi.stubEnv("FEATURE_SPACE_PROVIDER_SHARED_THINKING", "true");
      const picker = () => rpc(viewer, "bots/listProviderSeats", { botId, picker: true });
      const set = (
        choice:
          | { action: "select"; connectionId: string; modelId: string }
          | { action: "setThinking"; connectionId: string; modelId: string; thinkingLevel: string }
          | { action: "clear" }
          | { action: "followDefault"; provider: string; modelId: string; credentialId: null },
      ) => rpc(viewer, "bots/setProviderSeat", { botId, picker: true, ...choice });
      const catalog = await picker();
      expect(catalog.status).toBe(200);
      const entry = (
        catalog.body as {
          seats: { id: string; models: { id: string; thinkingLevels?: string[] }[] }[];
        }
      ).seats.find(({ id }) => id === seat.id);
      expect(entry?.models.length).toBeGreaterThan(0);
      const reasoning = entry?.models.find(({ thinkingLevels }) =>
        thinkingLevels?.some((level) => level !== "off"),
      );
      expect(reasoning).toBeDefined();
      const selection = {
        action: "select" as const,
        connectionId: seat.id,
        modelId: reasoning!.id,
      };
      expect(
        (await set({ ...selection, modelId: "not-a-supported-model" })).status,
      ).toBeGreaterThanOrEqual(400);
      expect((await set(selection)).status).toBe(200);
      expect((await picker()).body).toMatchObject({
        selectedConnectionId: seat.id,
        selectedModelId: selection.modelId,
      });
      const effort = {
        ...selection,
        action: "setThinking" as const,
        thinkingLevel: reasoning!.thinkingLevels!.find((level) => level !== "off")!,
      };
      expect((await set({ ...effort, connectionId: ownSeat.id })).status).toBeGreaterThanOrEqual(
        400,
      );
      expect(
        (await rpc(outside, "bots/setProviderSeat", { botId, picker: true, ...effort })).status,
      ).toBeGreaterThanOrEqual(400);
      expect((await set(effort)).status).toBe(200);
      expect((await picker()).body).toMatchObject({ selectedThinkingLevel: effort.thinkingLevel });
      vi.stubEnv("FEATURE_SPACE_PROVIDER_SHARED_THINKING", "false");
      const hidden = await picker();
      expect(hidden.status).toBe(200);
      expect(hidden.body).not.toHaveProperty("selectedThinkingLevel");
      expect((await set(effort)).status).toBeGreaterThanOrEqual(400);
      vi.stubEnv("FEATURE_SPACE_PROVIDER_SHARED_THINKING", "true");
      expect((await picker()).body).toMatchObject({ selectedThinkingLevel: effort.thinkingLevel });
      vi.stubEnv("FEATURE_SPACE_PROVIDER_MODEL_PICKER", "false");
      expect((await picker()).status).toBeGreaterThanOrEqual(400);
      expect((await set({ action: "clear" })).status).toBeGreaterThanOrEqual(400);
      expect((await list()).body).toMatchObject({ selectedConnectionId: seat.id });
      vi.stubEnv("FEATURE_SPACE_PROVIDER_MODEL_PICKER", "true");
      await db.spaceMember.deleteMany({ where: { spaceId, userId: ownerId } });
      expect(await list()).toMatchObject({
        status: 200,
        body: { seats: [expect.objectContaining({ id: ownSeat.id })] },
      });
      expect((await set(selection)).status).toBeGreaterThanOrEqual(400);
      expect((await set({ action: "clear" })).status).toBe(200);
      expect((await picker()).body).toMatchObject({ selectedConnectionId: null });
      expect(
        await db.bot.findUniqueOrThrow({
          where: { id: botId },
          select: { modelProvider: true, modelId: true, modelCredentialId: true },
        }),
      ).toEqual({ modelProvider: null, modelId: null, modelCredentialId: null });
      expect((await rpc(viewer, "me")).body).toMatchObject({
        defaultProvider: "amazon-bedrock",
        defaultModel: bedrockModel,
        hostCredentialProvider: "amazon-bedrock",
      });
      // A previous ordinary override must not come back when the user explicitly picks Bedrock.
      const unrelated = {
        modelProvider: "openai-codex",
        modelId: selection.modelId,
        modelCredentialId: ownSeat.id,
        thinkingLevel: "high",
      };
      await db.bot.update({
        where: { id: botId },
        data: {
          ...unrelated,
          sharedModelCredentialId: ownSeat.id,
          sharedModelId: selection.modelId,
        },
      });
      const followBedrock = {
        action: "followDefault" as const,
        provider: "amazon-bedrock",
        modelId: bedrockModel,
        credentialId: null,
      };
      expect(
        (await set({ ...followBedrock, modelId: "arbitrary-bedrock-model" })).status,
      ).toBeGreaterThanOrEqual(400);
      expect((await picker()).body).toMatchObject({ selectedConnectionId: ownSeat.id });
      expect((await set({ action: "clear" })).status).toBe(200);
      expect(await db.bot.findUniqueOrThrow({ where: { id: botId } })).toMatchObject(unrelated);
      await db.bot.update({
        where: { id: botId },
        data: {
          sharedModelCredentialId: ownSeat.id,
          sharedModelId: selection.modelId,
        },
      });
      expect((await set(followBedrock)).status).toBe(200);
      expect(await db.bot.findUniqueOrThrow({ where: { id: botId } })).toMatchObject({
        modelProvider: null,
        modelId: null,
        modelCredentialId: null,
        thinkingLevel: null,
        sharedModelCredentialId: null,
        sharedModelId: null,
        sharedModelThinkingLevel: null,
      });
      vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "false");
      expect((await list()).status).toBeGreaterThanOrEqual(400);
    } finally {
      vi.unstubAllEnvs();
      await handles.stop();
      await rm(dataDir, { recursive: true, force: true });
    }
  },
);
