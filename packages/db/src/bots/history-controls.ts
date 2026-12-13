import type { HistoryControls } from "@rakazo/contracts";
import { HistoryControlsSchema } from "@rakazo/contracts";
import { readJsonColumn } from "../database/json-column.js";

/** A stored history-controls column; one that no longer parses falls back to the built-in replay. */
export function readHistoryControls(
  value: unknown,
  row: { table: "bots" | "routines"; id: string },
): HistoryControls | null {
  if (value == null) return null;
  return readJsonColumn(
    HistoryControlsSchema,
    value,
    { ...row, column: "historyControls" },
    { fallback: {} },
  );
}
