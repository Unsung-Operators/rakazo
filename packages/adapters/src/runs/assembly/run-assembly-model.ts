import { serverFeatureEnabled } from "../../features.js";
import { approvedModelCreditOffering } from "../../model-credits/offerings.js";
import { resolveDeploymentModel } from "../../models/deployment-model.js";
import {
  memberHoldsUnspentCreditGrant,
  memberMainModelIsRunnable,
  ORGANIZATION_MODEL_CONNECTION_PREFIX,
  resolveMemberMainModel,
  selectConfiguredModel,
} from "../../models/model-roles.js";
import {
  PINNED_PROVIDER_NOT_CONNECTED,
  pinnedModelCredentialError,
} from "../../models/model-selection.js";
import { sharedSeatOwnerDeparted } from "../../models/space-member-provider-seats.js";
import { backOffRoutineAfterAccountError } from "../../routines/routine-backoff.js";
import { pauseRoutineAfterRepeatedFailures } from "../../routines/routine-failure-pause.js";
import type { RunHold } from "../lifecycle/run-attempt.js";
import { failRunBeforeTurn } from "../lifecycle/run-lifecycle.js";
import {
  isDepartedSeatFallbackEligible,
  isTerminalModelSetupError,
  modelCreditBillingEnabled,
  resolveSharedSeatRunModel,
  runtimeFallbackModel,
} from "../turn/run-model.js";
import { runModelBackups, startRunModel } from "../turn/run-model-start.js";
import type { RunRecords, SavedTurn } from "./run-assembly-records.js";

/** Undefined when the run cannot start its model: it was failed instead of starting a turn. */
export async function startTurnModel(
  hold: RunHold,
  parts: { saved: SavedTurn; records: RunRecords },
) {
  const { deps, run, runId, workerId, fence, attempt, secrets: runSecrets } = hold;
  const { pinnedTurnFailure, pinnedTurnModels } = parts.saved;
  const { bot, main, modelChoice, modelLocked, lockedTurnError, overrideCredential, settings } =
    parts.records;
  // A missing or refused connection of the user's own fails every scheduled run alike.
  const failRunBeforeModel = async (message: string, accountFailure = false) => {
    const failed = await failRunBeforeTurn(
      deps,
      run,
      bot.name,
      { attemptId: attempt.id, workerId, fence },
      message,
    );
    if (failed && run.trigger === "routine" && run.routineId) {
      const ref = { routineId: run.routineId, userId: run.userId };
      if (accountFailure) await backOffRoutineAfterAccountError(deps, ref);
      // The model setup the user chose cannot start, which only they can change.
      await pauseRoutineAfterRepeatedFailures(deps, {
        ...ref,
        spaceId: run.spaceId,
        botId: run.botId,
      });
    }
  };
  const scripted = deps.runtime.describe().capabilities.scripted;
  const registerRunSecrets = (values: string[]) => runSecrets.push(...values);
  const savedSeat = Boolean(run.sharedSeatId || run.sharedSeatModelId || run.sharedSeatRecipient);
  const seatsEnabled = !scripted && serverFeatureEnabled("space_member_providers");
  if (savedSeat && (!seatsEnabled || modelLocked)) {
    await failRunBeforeModel(PINNED_PROVIDER_NOT_CONNECTED, true);
    return;
  }
  const freshSeat =
    seatsEnabled &&
    !modelLocked &&
    // A captured per-turn model choice outranks the bot's default shared seat. Saved shared-seat
    // pins above still win for runs that already committed to that seat.
    !run.modelPinned &&
    !parts.saved.storedTurnCheckpoint &&
    !parts.saved.checkpointLoadError &&
    Boolean(bot.sharedModelCredentialId || bot.sharedModelId);
  let departedSeat = false;
  if (savedSeat || freshSeat) {
    let shared: Awaited<ReturnType<typeof resolveSharedSeatRunModel>> | null = null;
    try {
      shared = await resolveSharedSeatRunModel(
        deps,
        run,
        {
          connectionId: savedSeat ? run.sharedSeatId : bot.sharedModelCredentialId,
          modelId: savedSeat ? run.sharedSeatModelId : bot.sharedModelId,
          recipientKey: savedSeat ? run.sharedSeatRecipient : undefined,
          requireRecipientKey: savedSeat,
        },
        registerRunSecrets,
      );
    } catch (error) {
      if (!isTerminalModelSetupError(error)) throw error;
      // Only a fresh, unpinned run may fall back, and only when the original credential still
      // exists but its owner left this Space. Revocation, denied consent, and changed endpoints
      // remain terminal; resumed pins always fail closed.
      const departed =
        freshSeat &&
        !savedSeat &&
        isDepartedSeatFallbackEligible(error) &&
        (await sharedSeatOwnerDeparted(deps.prisma, run, bot.sharedModelCredentialId ?? ""));
      if (!departed) {
        await failRunBeforeModel(
          error instanceof Error ? error.message : PINNED_PROVIDER_NOT_CONNECTED,
          true,
        );
        return;
      }
      departedSeat = true;
    }
    if (shared) {
      const { seat, credential, resolved, modelId, recipientKey } = shared;
      const sharedThinkingEnabled = serverFeatureEnabled("space_provider_shared_thinking");
      const thinkingLevel = sharedThinkingEnabled
        ? ((savedSeat ? run.sharedSeatThinkingLevel : bot.sharedModelThinkingLevel) ?? null)
        : null;
      const { count } = await deps.prisma.run.updateMany({
        where: { id: runId, status: "running", leaseOwner: workerId, leaseFence: fence },
        data: {
          sharedSeatId: seat.id,
          sharedSeatModelId: modelId,
          sharedSeatRecipient: recipientKey,
          ...(!savedSeat && sharedThinkingEnabled
            ? { sharedSeatThinkingLevel: thinkingLevel }
            : {}),
          modelProvider: seat.provider,
          modelId,
        },
      });
      if (!count) return;
      runSecrets.push(...resolved.redact);
      return {
        sharedSeat: true,
        scripted,
        backups: runModelBackups(deps, run, { settings: null }, scripted, registerRunSecrets, true),
        runModelProvider: seat.provider,
        runModelId: modelId,
        credential,
        thinkingLevel,
        resolved: { ...resolved, fixedPersonalConnection: true },
      };
    }
  }
  const runDeployment =
    !departedSeat && deps.deploymentModelConfigured ? resolveDeploymentModel() : null;
  const defaults = {
    settings: departedSeat ? null : settings,
    deployment: runDeployment,
    // Prevent deployment/environment defaults from replacing a departed shared seat.
    env: departedSeat ? {} : undefined,
    unspentCreditGrant:
      !departedSeat &&
      (await modelCreditBillingEnabled(deps)) &&
      (await memberHoldsUnspentCreditGrant(deps.prisma, run)),
  };
  const departureAccountMain = departedSeat
    ? await resolveMemberMainModel(deps, run, "account")
    : null;
  if (departedSeat && !memberMainModelIsRunnable(departureAccountMain)) {
    await failRunBeforeModel(
      "The shared connection owner left this space. Select a replacement connection or clear the shared connection.",
      true,
    );
    return;
  }
  const effectiveMain = departedSeat ? departureAccountMain : main;
  const effectiveModelChoice = departedSeat ? null : modelChoice;
  const effectiveOverrideCredential = departedSeat ? null : overrideCredential;
  const runtimeFallback = departedSeat ? null : runtimeFallbackModel(deps.runtime);
  const pinError =
    !departedSeat &&
    !pinnedTurnModels &&
    (run.modelPinned || modelLocked) &&
    !(
      (await modelCreditBillingEnabled(deps)) &&
      (modelChoice.modelProvider === runDeployment?.provider ||
        (modelChoice.modelProvider &&
          modelChoice.modelId &&
          approvedModelCreditOffering(modelChoice.modelProvider, modelChoice.modelId)))
    )
      ? pinnedModelCredentialError(modelChoice, overrideCredential)
      : undefined;
  const selected = pinnedTurnModels
    ? {
        provider: pinnedTurnModels.main.provider,
        id: pinnedTurnModels.main.id,
        thinkingLevel: pinnedTurnModels.main.thinkingLevel,
        credential: null,
        connectionId: pinnedTurnModels.main.connectionId,
        fixedPersonalConnection: pinnedTurnModels.main.fixedPersonalConnection,
      }
    : selectConfiguredModel({
        override: effectiveModelChoice,
        overrideCredential: effectiveOverrideCredential,
        main: effectiveMain,
        hostedProvider:
          !departedSeat && (await modelCreditBillingEnabled(deps))
            ? resolveDeploymentModel().provider
            : undefined,
        defaults,
      });
  const selectedProvider = selected.provider ?? runtimeFallback?.provider;
  const selectedModelId = selected.id ?? runtimeFallback?.id;
  if (departedSeat && (!selectedProvider || !selectedModelId)) {
    await failRunBeforeModel(
      "The shared connection owner left this space. Select a replacement connection or clear the shared connection.",
      true,
    );
    return;
  }
  if (pinnedTurnFailure || lockedTurnError) {
    await failRunBeforeModel((pinnedTurnFailure ?? lockedTurnError)!, !lockedTurnError);
    return;
  }
  if (pinError) {
    await failRunBeforeModel(pinError, pinError === PINNED_PROVIDER_NOT_CONNECTED);
    return;
  }
  if (
    !pinnedTurnModels &&
    (run.modelPinned || modelLocked) &&
    (selected.provider !== modelChoice.modelProvider || selected.id !== modelChoice.modelId)
  ) {
    await failRunBeforeModel(PINNED_PROVIDER_NOT_CONNECTED, true);
    return;
  }
  const backups = runModelBackups(
    deps,
    { ...run, modelPinned: run.modelPinned || modelLocked },
    defaults,
    scripted,
    registerRunSecrets,
    departedSeat ||
      modelLocked ||
      selected.fixedPersonalConnection ||
      selected.connectionId?.startsWith(ORGANIZATION_MODEL_CONNECTION_PREFIX),
  );
  const started = await startRunModel(
    deps,
    run,
    {
      provider: selectedProvider,
      id: selectedModelId,
      credential: selected.credential,
      connectionId: selected.connectionId,
      fixedPersonalConnection: selected.fixedPersonalConnection,
      adminSettings: settings,
      thinkingLevel: selected.thinkingLevel,
    },
    pinnedTurnModels,
    backups,
    registerRunSecrets,
  );
  if (started.failure) {
    await failRunBeforeModel(started.failure.message, started.failure.accountFailure);
    return;
  }
  const {
    provider: runModelProvider,
    id: runModelId,
    credential,
    thinkingLevel,
    resolved,
  } = started.start;
  runSecrets.push(...resolved.redact);
  // A pin stays as it was created. Unpinned runs still record the model they
  // used; modelPinned is what keeps that record from becoming the next choice.
  if (!run.modelPinned) {
    await deps.prisma.run.updateMany({
      where: { id: runId, status: "running", leaseOwner: workerId, leaseFence: fence },
      data: { modelProvider: runModelProvider, modelId: runModelId },
    });
  }
  return {
    sharedSeat: false,
    scripted,
    backups,
    runModelProvider,
    runModelId,
    credential,
    thinkingLevel,
    resolved,
  };
}

export type StartedTurnModel = NonNullable<Awaited<ReturnType<typeof startTurnModel>>>;
