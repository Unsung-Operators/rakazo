import { canonicalPiProviderId } from "@rakazo/contracts";
import { listPiCatalog } from "../runtime/pi/models/pi-models.js";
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
  const models =
    secret.kind === "openai_compatible"
      ? enabledOpenAiCompatibleModelIds(secret, credential.defaultModel).map((id) => ({
          id,
          label: bundled.find((entry) => entry.id === id)?.label ?? id,
        }))
      : bundled
          .filter(({ id }) => !validateModelAuthAvailability(seat.provider, id, plaintext))
          .map(({ id, label }) => ({ id, label }));
  return { destination: recipient.name, models };
}
