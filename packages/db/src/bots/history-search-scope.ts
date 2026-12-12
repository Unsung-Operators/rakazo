import type { HistoryDefaultScope } from "@rakazo/contracts";
import { HistoryDefaultScopeSchema } from "@rakazo/contracts";

/** A stored default search scope; one that is no longer valid searches this chat, as before. */
export function readHistoryDefaultScope(value: unknown): HistoryDefaultScope | null {
  const parsed = HistoryDefaultScopeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
