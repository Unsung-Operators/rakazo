import type {
  AgentModelOAuthCredential,
  AgentRunRequest,
  AgentRuntime,
  ModelBilling,
  ModelCredentialFailedState,
  ModelCredentialRetireReason,
} from "@rakazo/adapter-kit";
import {
  AI_CONSENT_REQUIRED,
  AI_DISCLOSURE_VERSION,
  canonicalPiProviderId,
  creditOfferingFromConnectionId,
  OPENAI_COMPATIBLE_PROVIDER_ID,
} from "@rakazo/contracts";
import {
  MISSING_MODEL_RUN_ERROR,
  MODEL_ACCESS_REQUIRED_RUN_ERROR,
  savedThinkingLevel,
} from "@rakazo/core";
import {
  findModelCredentialById,
  memberHasModelAccess,
  readSpacePolicy,
  runAsTenant,
} from "@rakazo/db";
import { serverFeatureEnabled } from "../../features.js";
import {
  approvedModelCreditOffering,
  modelCreditOfferings,
} from "../../model-credits/offerings.js";
import {
  approvedModelCreditMaterial,
  ModelCreditConnectionUnavailableError,
} from "../../model-credits/routing.js";
import {
  HostedModelCreditsRequiredError,
  hostedModelCreditObserver,
} from "../../models/credits/model-credit-observer.js";
import type { SavedDeploymentModel } from "../../models/deployment-model.js";
import {
  loadAdminDeploymentModelKey,
  matchingAdminDeploymentModel,
  resolveDeploymentModel,
} from "../../models/deployment-model.js";
import {
  CLOUDFLARE_AI_GATEWAY_CONFIG_MESSAGE,
  CLOUDFLARE_WORKERS_AI_PROVIDER_ID,
  cloudflareModelConfigMessage,
  cloudflareProviderEnv,
} from "../../models/endpoints/cloudflare-ai-gateway.js";
import { assertAllowedOpenAiCompatibleUrl } from "../../models/endpoints/openai-compatible-url.js";
import {
  kickModelCredentialRefresh,
  persistRefreshedModelCredential,
  refreshStoredModelCredential,
  resolveStoredModelAuth,
  retireToReconnectMarker,
  withModelCredentialLock,
} from "../../models/model-credential-refresh.js";
import {
  MODEL_PROVIDER_NOT_ALLOWED_ERROR,
  modelProviderAllowed,
  modelProviderAllowlist,
} from "../../models/model-provider-allowlist.js";
import {
  memberHoldsUnspentCreditGrant,
  memberMainModelIsRunnable,
  ORGANIZATION_MODEL_CONNECTION_PREFIX,
  resolveMemberMainModel,
  selectConfiguredModel,
  selectedOrganizationModelConnection,
} from "../../models/model-roles.js";
import type { StoredModelSecret } from "../../models/model-secret.js";
import { modelBilling, parseModelSecret, secretValuesToRedact } from "../../models/model-secret.js";
import {
  enabledOpenAiCompatibleModelIds,
  findConnectedModelCredential,
  hasHostedModelCredits,
  ModelConnectionGoneError,
  PINNED_PROVIDER_NOT_CONNECTED,
  UNKNOWN_PROVIDER_MODEL,
  UnavailableModelForAuthError,
  validateConnectedModelChoice,
  validateModelAuthAvailability,
} from "../../models/model-selection.js";
import { connectionModelSettings } from "../../models/model-settings.js";
import {
  findSelectableSpaceMemberProviderSeat,
  seatModelRecipient,
  sharedSeatOwnerDeparted,
} from "../../models/space-member-provider-seats.js";
import { codexLiveModel } from "../../runtime/pi/models/pi-codex-catalog.js";
import { LOCAL_PROVIDER_ID } from "../../runtime/pi/models/pi-local-provider.js";
import {
  CHATGPT_OAUTH_PROVIDER,
  isRetiredModelCredentialError,
  oauthCredentialAccountId,
  RetiredModelCredentialError,
} from "../../runtime/pi/models/pi-oauth.js";
import type { FleetPrepareDeps } from "../../tools/fleet-tools.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";

export function runtimeFallbackModel(runtime: AgentRuntime) {
  return runtime.describe().capabilities.scripted ? { provider: "scripted", id: "scripted" } : null;
}

/** Only a live missing-seat result can justify fresh-turn departure fallback. Consent,
 * endpoint validation, credential revocation, model policy, and all other setup errors fail closed.
 */
export function isDepartedSeatFallbackEligible(error: unknown): boolean {
  return (
    error instanceof UnavailableModelForAuthError && error.message === PINNED_PROVIDER_NOT_CONNECTED
  );
}

export function isTerminalModelSetupError(error: unknown): boolean {
  return (
    error instanceof UnavailableModelForAuthError ||
    error instanceof ModelCreditConnectionUnavailableError ||
    error instanceof HostedModelCreditsRequiredError ||
    isRetiredModelCredentialError(error) ||
    (error instanceof Error &&
      (error.message === CLOUDFLARE_AI_GATEWAY_CONFIG_MESSAGE ||
        error.message === cloudflareModelConfigMessage(CLOUDFLARE_WORKERS_AI_PROVIDER_ID)))
  );
}

export async function fleetPrepareDeps(
  deps: ExecutorDeps,
  scope: { userId: string; spaceId: string },
): Promise<FleetPrepareDeps> {
  const hostedProvider = (await modelCreditBillingEnabled(deps))
    ? resolveDeploymentModel().provider
    : undefined;
  return {
    prisma: deps.prisma,
    ...(deps.inboundEmailDomain ? { inboundEmailDomain: deps.inboundEmailDomain } : {}),
    modelChange: {
      hostedProvider,
      secretStore: deps.secretStore,
      codexCatalog: deps.codexCatalog,
      refreshExpiredCredential: (credentialScope, secretId, provider) =>
        kickModelCredentialRefresh(
          deps.prisma,
          deps.secretStore,
          credentialScope,
          secretId,
          provider,
        ),
      defaultModel: async () => {
        const [main, settings] = await Promise.all([
          resolveMemberMainModel(deps, scope),
          deps.prisma.deploymentSettings.findUnique({ where: { id: "default" } }),
        ]);
        const selected = selectConfiguredModel({
          override: null,
          overrideCredential: null,
          main,
          hostedProvider,
          defaults: {
            settings,
            deployment: deps.deploymentModelConfigured ? resolveDeploymentModel() : null,
            unspentCreditGrant:
              Boolean(hostedProvider) && (await memberHoldsUnspentCreditGrant(deps.prisma, scope)),
          },
        });
        return { provider: selected.provider ?? null, model: selected.id ?? null };
      },
    },
  };
}

function operatorModelKey(deps: ExecutorDeps, provider: string) {
  return provider === resolveDeploymentModel().provider ? deps.deploymentModelKey : undefined;
}

/**
 * A run can afford a longer catalog wait than the models.list read bound — the
 * account answer decides whether a statically excluded model is allowed at all.
 * Still bounded well under the fetch's own abort timeout.
 */
const CODEX_LIVE_RUN_WAIT_MS = 8_000;

// Listed connections serve enabled ids and their space default; legacy connections serve any id.
function assertCompatibleModelEnabled(
  credential: { provider: string; defaultModel?: string | null },
  secret: StoredModelSecret,
  modelId: string,
) {
  if (credential.provider !== OPENAI_COMPATIBLE_PROVIDER_ID) return;
  if (secret.kind !== "openai_compatible") return;
  if (secret.enabledModelIds !== undefined) {
    if (!enabledOpenAiCompatibleModelIds(secret, credential.defaultModel).includes(modelId)) {
      throw new UnavailableModelForAuthError(UNKNOWN_PROVIDER_MODEL);
    }
    return;
  }
}

export async function modelCreditBillingEnabled(
  deps: Pick<ExecutorDeps, "prisma" | "billingEnabled">,
): Promise<boolean> {
  if (deps.billingEnabled !== undefined) return deps.billingEnabled;
  return (
    (
      await deps.prisma.deploymentSettings.findUnique({
        where: { id: "default" },
        select: { modelCreditsEnabled: true },
      })
    )?.modelCreditsEnabled === true
  );
}

export async function resolveModelKey(...args: Parameters<typeof resolveModelKeyMaterial>) {
  const [deps, userId, spaceId, , provider] = args;
  const selectedConnection = args[7]?.connectionId;
  if (selectedConnection?.startsWith(ORGANIZATION_MODEL_CONNECTION_PREFIX)) {
    return resolveOrganizationModelKey(
      deps,
      { userId, spaceId },
      selectedConnection,
      provider,
      args[5],
      args[6],
    );
  }
  const operatorFunded = args[7]?.operatorFunded === true;
  if (operatorFunded && (args[3] || args[7]?.creditOfferingId || args[7]?.requireStoredSecret))
    throw new UnavailableModelForAuthError("Conflicting model funding sources");
  const billingEnabled = !operatorFunded && (await modelCreditBillingEnabled(deps));
  const scope = { userId, spaceId };
  if (
    modelCreditOfferings() &&
    !args[3] &&
    args[7]?.requireStoredSecret &&
    !args[7]?.creditOfferingId
  )
    throw new UnavailableModelForAuthError("Selected personal connection is unavailable");
  if (!args[3] && billingEnabled && (await hasHostedModelCredits(deps.prisma, scope, provider))) {
    args[3] = null;
    // Funded managed backups use deployment credentials just like the primary.
    args[7] = { ...args[7], requireStoredSecret: false };
  }
  const creditOfferingId = args[7]?.creditOfferingId;
  if (creditOfferingId) {
    if (
      args[3] ||
      !billingEnabled ||
      approvedModelCreditOffering(provider, args[5])?.id !== creditOfferingId ||
      !(await hasHostedModelCredits(deps.prisma, scope, provider, true))
    )
      throw new UnavailableModelForAuthError("Selected credit offering is unavailable");
    args[7] = { ...args[7], requireStoredSecret: false };
  }
  const credential = args[3];
  const material = await resolveModelKeyMaterial(...args);
  const deployment = resolveDeploymentModel();
  // Local and compatible endpoints can intentionally be keyless. Host auth is
  // allowed only for the deployment provider that explicitly opted into it.
  const keyless =
    provider === LOCAL_PROVIDER_ID ||
    (provider === OPENAI_COMPATIBLE_PROVIDER_ID && Boolean(material.baseUrl)) ||
    material.cliConnection === true ||
    (provider === "scripted" && deps.runtime?.describe().capabilities.scripted) ||
    (!credential && deployment.provider === provider && deployment.hostCredentials);
  // Match Pi's OpenRouter fallback only when no explicit key overrides it.
  const runtimeKey =
    !args[7]?.authorizeStoredSecret &&
    material.apiKey === undefined &&
    (provider === "openrouter" || provider === "scripted")
      ? process.env.OPENROUTER_API_KEY
      : undefined;
  if (!material.apiKey?.trim() && !runtimeKey?.trim() && !keyless) {
    throw new UnavailableModelForAuthError(MISSING_MODEL_RUN_ERROR);
  }
  const apiKey = material.apiKey ?? runtimeKey;
  if (apiKey) args[6]?.([apiKey]);
  const callObserver =
    !credential && billingEnabled
      ? await hostedModelCreditObserver(deps.prisma, scope, deps.analytics)
      : undefined;
  const fundingOfferingId =
    creditOfferingId ??
    (!operatorFunded && !credential
      ? approvedModelCreditOffering(provider, args[5])?.id
      : undefined);
  if (callObserver || fundingOfferingId) material.billing = modelBilling({ credits: true });
  material.billing ??= modelBilling({});
  return {
    ...material,
    apiKey,
    redact: [...new Set([...material.redact, ...(apiKey ? [apiKey] : [])])],
    callObserver,
    connectionId: fundingOfferingId ? `credits:${fundingOfferingId}` : credential?.id,
  };
}

export async function resolveOrganizationModelKey(
  deps: Pick<ExecutorDeps, "prisma" | "secretStore" | "mcpAllowPrivateEndpoint">,
  scope: { userId: string; spaceId: string },
  connectionId: string,
  provider: string,
  modelId: string,
  registerSecrets?: (values: string[]) => void,
): Promise<
  Awaited<ReturnType<typeof resolveModelKeyMaterial>> & {
    connectionId: string;
    callObserver?: undefined;
  }
> {
  if (!modelProviderAllowed(modelProviderAllowlist(), provider))
    throw new UnavailableModelForAuthError(MODEL_PROVIDER_NOT_ALLOWED_ERROR);
  const row = await selectedOrganizationModelConnection(
    deps.prisma,
    scope,
    connectionId,
    provider,
    modelId,
  );
  if (!row)
    throw new UnavailableModelForAuthError(
      "Choose an available organization model or switch to your saved model.",
    );
  const plaintext = await deps.secretStore.load(row.ciphertext, row.secretId);
  const secret = parseModelSecret(plaintext);
  const redact = secretValuesToRedact(secret);
  registerSecrets?.(redact);
  if (secret.kind === "oauth" || secret.kind === "cli")
    throw new UnavailableModelForAuthError("The organization model requires an API key.");
  const authError = validateModelAuthAvailability(provider, modelId, plaintext);
  if (authError) throw new UnavailableModelForAuthError(authError);
  const apiKey = secret.kind === "api_key" ? secret.key : secret.apiKey;
  if (!apiKey?.trim()) throw new UnavailableModelForAuthError(MISSING_MODEL_RUN_ERROR);
  return {
    ...storedModelRunFields(deps, secret, provider, modelId, {
      defaultModel: modelId,
      supportsImages: row.supportsImages,
    }),
    apiKey,
    billing: "organization",
    redact,
    connectionId,
  };
}

function storedModelRunFields(
  deps: Pick<ExecutorDeps, "mcpAllowPrivateEndpoint">,
  secret: StoredModelSecret,
  provider: string,
  modelId: string,
  credential: NonNullable<Parameters<typeof connectionModelSettings>[3]>,
) {
  const endpoint = secret.kind === "openai_compatible" ? secret : undefined;
  const apiKeySecret = secret.kind === "api_key" ? secret : undefined;
  const baseUrl = endpoint?.baseUrl;
  const allowPrivateEndpoint = baseUrl ? deps.mcpAllowPrivateEndpoint === true : undefined;
  if (baseUrl) {
    try {
      // The public gate stays with the request-time fetch guard.
      assertAllowedOpenAiCompatibleUrl(baseUrl, {
        allowPublic: true,
        allowPrivate: allowPrivateEndpoint,
      });
    } catch (error) {
      throw new UnavailableModelForAuthError((error as Error).message);
    }
  }
  const settings = connectionModelSettings(secret, provider, modelId, credential);
  cloudflareProviderEnv({
    provider,
    accountId: apiKeySecret?.accountId,
    gatewayId: apiKeySecret?.gatewayId,
  });
  return {
    baseUrl,
    headers: endpoint?.headers,
    apiProtocol: endpoint?.apiProtocol,
    allowPrivateEndpoint,
    accountId: apiKeySecret?.accountId,
    gatewayId: apiKeySecret?.gatewayId,
    projectId: apiKeySecret?.projectId,
    region: apiKeySecret?.region,
    zeroDataRetention: apiKeySecret?.zeroDataRetention,
    cacheCapabilities: secret.kind !== "oauth" ? secret.cacheCapabilities : undefined,
    acceptsImages: settings.images,
    maxImagesPerPrompt: settings.maxImagesPerPrompt,
    contextWindow: settings.contextWindow,
    maxTokens: settings.maxTokens,
    reasoning: settings.reasoning,
    thinkingLevel: settings.thinkingLevel,
  };
}

async function resolveModelKeyMaterial(
  deps: ExecutorDeps,
  userId: string,
  spaceId: string,
  credential: {
    id: string;
    secretId: string;
    provider: string;
    defaultModel?: string | null;
    thinkingLevel?: string | null;
    supportsImages?: boolean;
  } | null,
  provider: string,
  modelId: string,
  registerSecrets?: (values: string[]) => void,
  {
    requireStoredSecret = false,
    fixedPersonalConnection = false,
    authorizeStoredSecret,
    operatorFunded = false,
    adminSettings,
  }: {
    requireStoredSecret?: boolean;
    creditOfferingId?: string;
    connectionId?: string;
    fixedPersonalConnection?: boolean;
    authorizeStoredSecret?: (secret: StoredModelSecret) => Promise<void>;
    operatorFunded?: boolean;
    /** The same settings snapshot used to choose the deployment fallback. */
    adminSettings?: SavedDeploymentModel | null;
  } = {},
): Promise<{
  apiKey?: string;
  accountId?: string;
  gatewayId?: string;
  projectId?: string;
  region?: string;
  zeroDataRetention?: boolean;
  baseUrl?: string;
  apiProtocol?: AgentRunRequest["model"]["apiProtocol"];
  headers?: Record<string, string>;
  allowPrivateEndpoint?: boolean;
  cacheCapabilities?: AgentRunRequest["model"]["cacheCapabilities"];
  contextWindow?: number;
  cost?: AgentRunRequest["model"]["cost"];
  reasoning?: boolean;
  /** The level for runs that pick none: the model's own, else its connection's for that model. */
  thinkingLevel?: string | null;
  maxTokens?: number;
  acceptsImages?: boolean;
  maxImagesPerPrompt?: number;
  oauth?: AgentModelOAuthCredential;
  persistOAuth?: (credential: AgentModelOAuthCredential) => Promise<void>;
  refreshOAuth?: NonNullable<NonNullable<AgentRunRequest["model"]["oauth"]>["refresh"]>;
  retireOAuth?: (
    reason: ModelCredentialRetireReason,
    detail?: string,
    failed?: ModelCredentialFailedState,
  ) => Promise<boolean | undefined>;
  /** The key is the user's own stored connection, not the deployment's. */
  ownCredential?: true;
  /** The connection runs through a personal local CLI rather than an API key or OAuth token. */
  cliConnection?: true;
  billing?: ModelBilling;
  redact: string[];
}> {
  if (credential) {
    if (canonicalPiProviderId(credential.provider) !== canonicalPiProviderId(provider))
      throw new UnavailableModelForAuthError("Model connection does not match provider");
    if (!modelProviderAllowed(modelProviderAllowlist(), credential.provider))
      throw new UnavailableModelForAuthError(MODEL_PROVIDER_NOT_ALLOWED_ERROR);
    return withModelCredentialLock(credential.secretId, async () => {
      const row = await deps.prisma.secret.findFirst({
        where: { id: credential.secretId, userId, spaceId: null },
      });
      if (!row) {
        if (fixedPersonalConnection)
          throw new RetiredModelCredentialError("Connect that model provider again.");
        if (modelCreditOfferings() || (await modelCreditBillingEnabled(deps)))
          throw new ModelConnectionGoneError("Connect that model provider again.");
        if (requireStoredSecret)
          throw new ModelConnectionGoneError("Backup model credential is no longer available");
        if (credential.provider === OPENAI_COMPATIBLE_PROVIDER_ID) {
          throw new UnavailableModelForAuthError(UNKNOWN_PROVIDER_MODEL);
        }
        cloudflareProviderEnv({ provider });
        return { apiKey: operatorModelKey(deps, provider), redact: [] };
      }
      const plaintext = await deps.secretStore.load(row.ciphertext, row.id);
      const storedSecret = parseModelSecret(plaintext);
      registerSecrets?.(secretValuesToRedact(storedSecret));
      await authorizeStoredSecret?.(storedSecret);
      const retire = retireToReconnectMarker(
        deps.prisma,
        deps.secretStore,
        { userId, spaceId },
        credential,
      );
      const resolveAuth = () =>
        resolveStoredModelAuth(
          deps.prisma,
          deps.secretStore,
          { userId, spaceId },
          credential,
          plaintext,
          credential.provider,
        );
      let resolved: Awaited<ReturnType<typeof resolveAuth>> | undefined;
      let liveCodex: Awaited<ReturnType<typeof codexLiveModel>> | undefined;
      const authError = validateModelAuthAvailability(provider, modelId, plaintext);
      if (authError) {
        // A statically excluded Codex model may still run when the backend's
        // per-account catalog lists it for this credential. The catalog path
        // never refreshes or writes credentials, so resolve inside this lock
        // first — rotating a stale token the way any run would — then ask.
        if (deps.codexCatalog && parseModelSecret(plaintext).kind === "oauth") {
          resolved = await resolveAuth();
          liveCodex = await codexLiveModel(deps.codexCatalog, userId, resolved.secret, modelId, {
            waitMs: CODEX_LIVE_RUN_WAIT_MS,
          });
        }
        if (!liveCodex) throw new UnavailableModelForAuthError(authError);
      }
      resolved ??= await resolveAuth();
      if (
        !liveCodex &&
        deps.codexCatalog &&
        provider === CHATGPT_OAUTH_PROVIDER &&
        resolved.secret.kind === "oauth"
      ) {
        liveCodex = await codexLiveModel(deps.codexCatalog, userId, resolved.secret, modelId, {
          waitMs: CODEX_LIVE_RUN_WAIT_MS,
        });
      }
      assertCompatibleModelEnabled(credential, resolved.secret, modelId);
      const oauth = resolved.secret.kind === "oauth" ? resolved.secret.credential : undefined;
      const fields = storedModelRunFields(deps, resolved.secret, provider, modelId, credential);
      // The live catalog can describe models absent from the bundled catalog.
      return {
        ...fields,
        apiKey: resolved.apiKey,
        contextWindow: fields.contextWindow ?? liveCodex?.contextWindow,
        reasoning: liveCodex?.reasoningEfforts.length ? true : fields.reasoning,
        thinkingLevel: savedThinkingLevel(
          fields.thinkingLevel,
          { modelId: credential.defaultModel, thinkingLevel: credential.thinkingLevel },
          modelId,
        ),
        acceptsImages: liveCodex?.supportsImages ?? fields.acceptsImages,
        oauth,
        persistOAuth: oauth
          ? persistRefreshedModelCredential(
              deps.prisma,
              deps.secretStore,
              { userId, spaceId },
              credential.secretId,
            )
          : undefined,
        refreshOAuth: oauth
          ? refreshStoredModelCredential(
              deps.prisma,
              deps.secretStore,
              { userId, spaceId },
              credential,
              credential.provider,
            )
          : undefined,
        retireOAuth: retire,
        ownCredential: true,
        ...(resolved.secret.kind === "cli" ? { cliConnection: true as const } : {}),
        billing: modelBilling({ secret: resolved.secret }),
        redact: [...secretValuesToRedact(resolved.secret), resolved.apiKey].filter(
          (value): value is string => Boolean(value),
        ),
      };
    });
  }
  if (requireStoredSecret)
    throw new ModelConnectionGoneError("Backup model credential is no longer available");
  if (modelCreditOfferings() && !operatorFunded) {
    if (!(await modelCreditBillingEnabled(deps)))
      throw new UnavailableModelForAuthError(MISSING_MODEL_RUN_ERROR);
    // Credits a member chose follow the allowlist like their own connections do.
    if (!modelProviderAllowed(modelProviderAllowlist(), provider))
      throw new UnavailableModelForAuthError(MODEL_PROVIDER_NOT_ALLOWED_ERROR);
    const material = await approvedModelCreditMaterial(
      deps.prisma,
      deps.secretStore,
      provider,
      modelId,
    );
    registerSecrets?.(material!.redact);
    return material!;
  }
  cloudflareProviderEnv({ provider });
  const admin = !operatorFunded && matchingAdminDeploymentModel(adminSettings, provider, modelId);
  return {
    apiKey:
      admin && !(await modelCreditBillingEnabled(deps))
        ? await loadAdminDeploymentModelKey(deps.secretStore, admin.cipher)
        : operatorModelKey(deps, provider),
    redact: [],
  };
}

/**
 * Translate resolved credentials and capabilities consistently for every run path. A run that
 * chose no thinking level runs at the model's own, else its connection's for that model.
 */
export function resolvedModelRunFields(
  resolved: Awaited<ReturnType<typeof resolveModelKey>>,
  thinkingLevel?: string | null,
): Omit<AgentRunRequest["model"], "provider" | "id"> {
  return {
    connectionId: resolved.connectionId,
    billing: resolved.billing,
    apiKey: resolved.oauth ? undefined : resolved.apiKey,
    callObserver: resolved.callObserver,
    ...(resolved.accountId ? { accountId: resolved.accountId } : {}),
    ...(resolved.gatewayId ? { gatewayId: resolved.gatewayId } : {}),
    ...(resolved.projectId ? { projectId: resolved.projectId } : {}),
    ...(resolved.region ? { region: resolved.region } : {}),
    ...(resolved.zeroDataRetention ? { zeroDataRetention: true } : {}),
    baseUrl: resolved.baseUrl,
    apiProtocol: resolved.apiProtocol,
    headers: resolved.headers,
    allowPrivateEndpoint: resolved.allowPrivateEndpoint,
    cacheCapabilities: resolved.cacheCapabilities,
    contextWindow: resolved.contextWindow,
    ...(resolved.cost ? { cost: resolved.cost } : {}),
    reasoning: resolved.reasoning,
    maxTokens: resolved.maxTokens,
    acceptsImages: resolved.acceptsImages,
    maxImagesPerPrompt: resolved.maxImagesPerPrompt,
    thinkingLevel: (thinkingLevel ??
      resolved.thinkingLevel ??
      null) as AgentRunRequest["model"]["thinkingLevel"],
    oauth: resolved.oauth
      ? {
          credential: resolved.oauth,
          persist: resolved.persistOAuth,
          refresh: resolved.refreshOAuth,
          retire: resolved.retireOAuth,
        }
      : undefined,
  };
}

/**
 * A role row's model on its own connection, or on the deployment's for its funded provider.
 * The connection is returned with the key so a run can record which one served it.
 */
export async function resolveConnectedModelKey(
  deps: ExecutorDeps,
  scope: { userId: string; spaceId: string },
  provider: string,
  modelId: string,
  registerSecrets?: (values: string[]) => void,
  requireStoredSecret = false,
  credentialId?: string,
) {
  // Before validation, which can probe a stored connection's live catalog: a refused
  // provider is not contacted, and its refusal is not replaced by a failed probe.
  if (!modelProviderAllowed(modelProviderAllowlist(), provider)) {
    throw new UnavailableModelForAuthError(MODEL_PROVIDER_NOT_ALLOWED_ERROR);
  }
  if (credentialId?.startsWith(ORGANIZATION_MODEL_CONNECTION_PREFIX))
    return {
      credential: null,
      resolved: await resolveOrganizationModelKey(
        deps,
        scope,
        credentialId,
        provider,
        modelId,
        registerSecrets,
      ),
    };
  const creditOfferingId = creditOfferingFromConnectionId(credentialId);
  if (creditOfferingId) {
    const resolved = await resolveModelKey(
      deps,
      scope.userId,
      scope.spaceId,
      null,
      provider,
      modelId,
      registerSecrets,
      { creditOfferingId },
    );
    return { credential: null, resolved };
  }
  const billingEnabled = await modelCreditBillingEnabled(deps);
  const hostedProvider = billingEnabled ? resolveDeploymentModel().provider : undefined;
  const validationError = await validateConnectedModelChoice(
    deps.prisma,
    deps.secretStore,
    scope,
    provider,
    modelId,
    { hostedProvider, credentialId, codexCatalog: deps.codexCatalog },
  );
  if (validationError === PINNED_PROVIDER_NOT_CONNECTED && !credentialId && !billingEnabled) {
    const adminSettings = await deps.prisma.deploymentSettings.findUnique({
      where: { id: "default" },
    });
    if (matchingAdminDeploymentModel(adminSettings, provider, modelId)) {
      const resolved = await resolveModelKey(
        deps,
        scope.userId,
        scope.spaceId,
        null,
        provider,
        modelId,
        registerSecrets,
        { adminSettings },
      );
      return { credential: null, resolved };
    }
  }
  if (validationError) throw new Error(validationError);
  const credential = await findConnectedModelCredential(
    deps.prisma,
    deps.secretStore,
    scope,
    provider,
    modelId,
    { credentialId },
  );
  if (credentialId && !credential) throw new Error(PINNED_PROVIDER_NOT_CONNECTED);
  if (!credential && provider !== hostedProvider && !approvedModelCreditOffering(provider, modelId))
    throw new Error(PINNED_PROVIDER_NOT_CONNECTED);
  const resolved = await resolveModelKey(
    deps,
    scope.userId,
    scope.spaceId,
    credential,
    provider,
    modelId,
    registerSecrets,
    { requireStoredSecret: requireStoredSecret && Boolean(credentialId || credential) },
  );
  return { credential, resolved };
}

export async function resolveConnectedRunModel(
  deps: ExecutorDeps,
  scope: { userId: string; spaceId: string },
  provider: string,
  modelId: string,
  registerSecrets?: (values: string[]) => void,
  requireStoredSecret = false,
  /** A fallback's own effort from its role list. */
  thinkingLevel?: string | null,
  /** The connection a role row is pinned to. */
  credentialId?: string,
): Promise<AgentRunRequest["model"]> {
  const { resolved } = await resolveConnectedModelKey(
    deps,
    scope,
    provider,
    modelId,
    registerSecrets,
    requireStoredSecret,
    credentialId,
  );
  return {
    provider,
    id: modelId,
    ...(credentialId ? { connectionId: credentialId } : {}),
    ...resolvedModelRunFields(resolved, thinkingLevel),
  };
}

export async function resolveSharedSeatRunModel(
  deps: ExecutorDeps,
  recipient: { userId: string; spaceId: string },
  pin: {
    connectionId: string | null;
    modelId: string | null;
    recipientKey?: string | null;
    requireRecipientKey?: boolean;
  },
  registerSecrets?: (values: string[]) => void,
) {
  const unavailable = () => new UnavailableModelForAuthError(PINNED_PROVIDER_NOT_CONNECTED);
  const modelId = pin.modelId;
  if (!pin.connectionId || !modelId || (pin.requireRecipientKey && !pin.recipientKey))
    throw unavailable();
  const seat = await findSelectableSpaceMemberProviderSeat(
    deps.prisma,
    recipient,
    pin.connectionId,
  );
  if (!seat) throw unavailable();
  if (
    (await modelCreditBillingEnabled(deps)) &&
    !(await memberHasModelAccess(deps.prisma, recipient))
  )
    throw new UnavailableModelForAuthError(MODEL_ACCESS_REQUIRED_RUN_ERROR);
  const owner = { spaceId: recipient.spaceId, userId: seat.ownerId };
  let recipientKey: string | undefined;
  const authorizeStoredSecret = async (secret: StoredModelSecret) => {
    const destination = seatModelRecipient(seat.provider, secret);
    if (!destination || (pin.recipientKey && pin.recipientKey !== destination.key))
      throw unavailable();
    // Recheck live membership before consent, authentication, or catalog I/O.
    const live = await findSelectableSpaceMemberProviderSeat(deps.prisma, recipient, seat.id);
    if (live?.ownerId !== seat.ownerId || live.provider !== seat.provider) throw unavailable();
    const where = {
      userId: recipient.userId,
      spaceId: recipient.spaceId,
      version: AI_DISCLOSURE_VERSION,
      recipientKey: destination.key,
    };
    const consentGranted = await runAsTenant(recipient, async () => {
      const [consent, decline] = await Promise.all([
        deps.prisma.aiDataConsent.findFirst({ where, select: { recipientKey: true } }),
        deps.prisma.aiDataDecline.findFirst({ where, select: { recipientKey: true } }),
      ]);
      return Boolean(consent && !decline);
    });
    if (!consentGranted) throw new UnavailableModelForAuthError(AI_CONSENT_REQUIRED);
    recipientKey = destination.key;
  };
  const { credential, resolved } = await runAsTenant(owner, async () => {
    const credential = await findModelCredentialById(deps.prisma, owner, seat.id, seat.provider);
    if (!credential || credential.provider !== seat.provider) throw unavailable();
    const resolved = await resolveModelKey(
      deps,
      owner.userId,
      owner.spaceId,
      credential,
      seat.provider,
      modelId,
      registerSecrets,
      {
        requireStoredSecret: true,
        fixedPersonalConnection: true,
        authorizeStoredSecret,
      },
    );
    return { credential, resolved };
  });
  if (!recipientKey) throw unavailable();
  // Pi invokes these later, in the run requester's async context, not the owner's.
  // Reauthorize the exact shared connection before entering its owner's write path.
  const expectedRecipient = recipientKey;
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
  return { seat, credential, resolved, recipientKey, modelId };
}

export async function resolveRunModel(
  deps: ExecutorDeps,
  scope: {
    userId: string;
    spaceId: string;
    botId?: string;
  },
): Promise<AgentRunRequest["model"]> {
  // The bot's model is shared config; the credential that runs it stays the run user's.
  const saved = scope.botId
    ? await deps.prisma.bot.findFirst({
        where: { id: scope.botId, spaceId: scope.spaceId },
        select: {
          modelProvider: true,
          modelId: true,
          modelCredentialId: true,
          sharedModelCredentialId: true,
          sharedModelId: true,
          sharedModelThinkingLevel: true,
          thinkingLevel: true,
        },
      })
    : null;
  // A model the Space locks wins here too, so background work reaches the same provider as turns.
  const locked = (await readSpacePolicy(deps.prisma, scope.spaceId)).model;
  let departedSeat = false;
  if (
    !locked &&
    serverFeatureEnabled("space_member_providers") &&
    (saved?.sharedModelCredentialId || saved?.sharedModelId) &&
    !deps.runtime.describe().capabilities.scripted
  ) {
    try {
      const { seat, resolved, modelId } = await resolveSharedSeatRunModel(deps, scope, {
        connectionId: saved.sharedModelCredentialId,
        modelId: saved.sharedModelId,
      });
      return {
        provider: seat.provider,
        id: modelId,
        ...resolvedModelRunFields(
          resolved,
          serverFeatureEnabled("space_provider_shared_thinking")
            ? saved.sharedModelThinkingLevel
            : null,
        ),
        fixedPersonalConnection: true,
      };
    } catch (error) {
      if (
        !isDepartedSeatFallbackEligible(error) ||
        !(await sharedSeatOwnerDeparted(deps.prisma, scope, saved.sharedModelCredentialId ?? ""))
      )
        throw error;
      // Fresh background work after departure is limited to the account main model. Do not
      // continue through bot overrides, deployment defaults, or runtime fallbacks.
      departedSeat = true;
    }
  }
  const override = departedSeat
    ? null
    : locked
      ? {
          modelProvider: locked.provider,
          modelId: locked.modelId,
          modelCredentialId: null,
          thinkingLevel:
            !saved?.modelProvider ||
            (saved.modelProvider === locked.provider && saved.modelId === locked.modelId)
              ? (saved?.thinkingLevel ?? null)
              : null,
        }
      : saved;
  const hasOverride = Boolean(override?.modelProvider && override.modelId);
  const [overrideCredential, main, settings] = await Promise.all([
    hasOverride
      ? findConnectedModelCredential(
          deps.prisma,
          deps.secretStore,
          scope,
          override!.modelProvider!,
          override!.modelId,
          { preferredCredentialId: override!.modelCredentialId },
        )
      : Promise.resolve(null),
    resolveMemberMainModel(deps, scope, departedSeat ? "account" : undefined),
    departedSeat
      ? Promise.resolve(null)
      : deps.prisma.deploymentSettings.findUnique({
          where: { id: "default" },
        }),
  ]);
  if (departedSeat && !memberMainModelIsRunnable(main))
    throw new Error(
      "The shared connection owner left this space. Select a replacement connection or clear the shared connection.",
    );
  const selected = selectConfiguredModel({
    override,
    overrideCredential,
    main,
    hostedProvider:
      !departedSeat && (await modelCreditBillingEnabled(deps))
        ? resolveDeploymentModel().provider
        : undefined,
    defaults: {
      settings: departedSeat ? null : settings,
      deployment: !departedSeat && deps.deploymentModelConfigured ? resolveDeploymentModel() : null,
      // Do not let deployment/environment defaults replace an account model after departure.
      env: departedSeat ? {} : undefined,
      unspentCreditGrant:
        !departedSeat &&
        (await modelCreditBillingEnabled(deps)) &&
        (await memberHoldsUnspentCreditGrant(deps.prisma, scope)),
    },
  });
  const { credential, thinkingLevel } = selected;
  let { provider, id } = selected;
  if (!provider || !id) {
    const runtimeFallback = departedSeat ? null : runtimeFallbackModel(deps.runtime);
    provider ??= runtimeFallback?.provider;
    id ??= runtimeFallback?.id ?? null;
  }
  if (!provider || !id)
    throw new Error(
      departedSeat
        ? "The shared connection owner left this space. Select a replacement connection or clear the shared connection."
        : MISSING_MODEL_RUN_ERROR,
    );
  // Under a lock, work the locked model can't run fails rather than reaching another provider.
  if (locked && (provider !== locked.provider || id !== locked.modelId))
    throw new Error(MISSING_MODEL_RUN_ERROR);
  // The key is resolved for the provider that won above, not before it is known.
  const resolved = await resolveModelKey(
    deps,
    scope.userId,
    scope.spaceId,
    credential,
    provider,
    id,
    undefined,
    {
      adminSettings: settings,
      connectionId: selected.connectionId,
      fixedPersonalConnection: selected.fixedPersonalConnection,
      creditOfferingId: creditOfferingFromConnectionId(selected.connectionId),
      requireStoredSecret: Boolean(
        selected.connectionId && !creditOfferingFromConnectionId(selected.connectionId),
      ),
    },
  );
  return {
    provider,
    id,
    ...resolvedModelRunFields(resolved, thinkingLevel),
  };
}
