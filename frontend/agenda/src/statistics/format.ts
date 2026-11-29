import type { components } from "../api.generated";

type Unit = components["schemas"]["ColumnSpec"]["unit"];
type Value = number | null | undefined;

function isFiniteValue(value: Value): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function rounded(value: number, digits: number): number {
  const factor = 10 ** digits;
  const scaled = (value + Number.EPSILON) * factor;
  return Number.isFinite(scaled) ? Math.round(scaled) / factor : value;
}

function withSign(value: number, digits: number) {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${rounded(Math.abs(value), digits)}`;
}

// Current Statistics tables render numeric cells to two decimals, without a unit suffix.
// Use the same convention for chart data and baseline cells, not the compact tile formatter.
export function formatReportCell(value: Value, kind: "value" | "delta" | "percent" = "value"): string {
  if (!isFiniteValue(value)) return "n/a";
  return kind === "value" ? String(rounded(value, 2)) : `${withSign(value, 2)}${kind === "percent" ? "%" : ""}`;
}

export function formatTileValue(value: Value, unit?: Unit, delta = false): string {
  if (!isFiniteValue(value)) return "n/a";
  const digits = unit === "count" ? 0 : unit === "hours" || unit === "minutes" || unit === "percent" ? 1 : 2;
  const suffix = unit === "hours" ? "h" : unit === "minutes" ? "m" : unit === "percent" ? "%" : "";
  return `${delta ? withSign(value, digits) : rounded(value, digits)}${suffix}`;
}
