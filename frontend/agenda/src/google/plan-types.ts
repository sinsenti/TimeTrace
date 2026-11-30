import type { components } from "../api.generated";

export type ProviderPlan = components["schemas"]["AgendaProviderPlanRead"];
export function isProviderPlan(row: { id: string } | undefined): row is ProviderPlan {
  return !!row && "provider_backed" in row && row.provider_backed === true;
}
