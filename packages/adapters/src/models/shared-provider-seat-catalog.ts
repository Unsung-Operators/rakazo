import type { ThinkingLevel } from "@rakazo/contracts";
import { canonicalPiProviderId } from "@rakazo/contracts";
import { serverFeatureEnabled } from "../features.js";
import { listPiCatalog } from "../runtime/pi/models/pi-models.js";
import { compatibleModelThinkingLevels } from "./model-connect.js";
import {
  enabledOpenAiCompatibleModelIds,
  validateModelAuthAvailability,
} from "./model-selection.js";
import { readSharedSeatConnection } from "./space-member-provider-seats.js";

/** Only local catalog and exact-connection settings; never probe a member's provider. */
export async function sharedSeatPickerCatalog(
  ...args: Parameters<typeof readSharedSeatConnection>
) {
  const connection = await readSharedSeatConnection(...args);
  if (!connection) return null;
  const { seat, credential, secret, plaintext, recipient } = connection;
  if (secret.kind === "oauth" && secret.reconnectRequired) {
    return { destination: recipient.name, models: [] };
  }
  const bundled = listPiCatalog().filter(
    ({ provider }) => provider === canonicalPiProviderId(seat.provider),
  );
  const models: { id: string; label: string; thinkingLevels?: ThinkingLevel[] }[] =
    secret.kind === "openai_compatible"
      ? enabledOpenAiCompatibleModelIds(secret, credential.defaultModel).map((id) => ({
          id,
          label: bundled.find((entry) => entry.id === id)?.label ?? id,
        }))
      : bundled
          .filter(({ id }) => !validateModelAuthAvailability(seat.provider, id, plaintext))
          .map(({ id, label }) => ({ id, label }));
  if (!serverFeatureEnabled("space_provider_shared_thinking")) {
    return { destination: recipient.name, models };
  }
  return {
    destination: recipient.name,
    models: models.map((model) => ({
      ...model,
      thinkingLevels: (secret.kind === "openai_compatible"
        ? compatibleModelThinkingLevels(secret, model.id, credential)
        : (bundled.find(({ id }) => id === model.id)?.thinkingLevels ?? [])
      ).filter((level, _, levels) => level !== "off" || levels.length > 1),
    })),
  };
}
