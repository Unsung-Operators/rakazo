import type { HistoryControls, RoutineThreadMode } from "@rakazo/contracts";
import {
  HistoryControlsSchema,
  normalizeHistoryControls,
  RoutineThreadModeSchema,
} from "@rakazo/contracts";

/** A tool's history controls, checked as the routines API checks them; null clears them. */
export function parseHistoryControlsArg(
  value: unknown,
): { value: HistoryControls | null } | { error: string } {
  if (value === undefined || value === null) return { value: null };
  const parsed = HistoryControlsSchema.safeParse(value);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    return {
      error: `historyControls.${issue?.path.join(".") ?? ""}: ${issue?.message ?? "invalid"}`,
    };
  }
  return { value: normalizeHistoryControls(parsed.data) };
}

export function parseThreadModeArg(
  value: unknown,
): { value: RoutineThreadMode } | { error: string } | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = RoutineThreadModeSchema.safeParse(value);
  return parsed.success ? { value: parsed.data } : { error: "threadMode is main, new or keyed." };
}

export function storedHistoryControls(value: unknown): HistoryControls | null {
  const parsed = HistoryControlsSchema.safeParse(value);
  return parsed.success ? normalizeHistoryControls(parsed.data) : null;
}

/** The row field for controls a routine is made with; none is left unset. */
export function historyControlsData(controls: unknown) {
  const value = parseHistoryControlsArg(controls);
  return "value" in value && value.value ? { historyControls: value.value } : {};
}
