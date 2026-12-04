import type { components } from "../api.generated";
import { currentReportingContext } from "../reporting-context";
import { client } from "../reads";
import { hostedWorkspace } from "../hosted-workspace";

type Schemas = components["schemas"];
export type Widget = Schemas["WidgetRead"];
export type StructuredResult = Schemas["AnalyticsQueryResponse"];
export type SqlResult = Schemas["SqlQueryResponse"];
export type WidgetResult = { mode: "structured"; data: StructuredResult } | { mode: "sql"; data: SqlResult };

export const dashboardPreference = "tt_last_dashboard_id";

export function getContext(): Omit<Schemas["AnalyticsQueryRequest"], "query"> {
  return currentReportingContext();
}

export async function readDashboards(_key: string, signal: AbortSignal) {
  const { data, response } = await client.GET("/api/dashboards", { signal, cache: "no-store" });
  if (!data) throw new Error("Could not load dashboards.");
  return { dashboards: data, can_add_starters: response.headers.get("X-TimeTrace-Can-Add-Starters") === "true" };
}

export async function readDashboard(dashboard_id: string, signal: AbortSignal) {
  const { data } = await client.GET("/api/dashboards/{dashboard_id}", {
    signal, cache: "no-store", params: { path: { dashboard_id } },
  });
  if (!data || data.id !== dashboard_id) throw new Error("Could not load this dashboard.");
  return data;
}

// Saved widgets and editor previews use the same independent query requests.
export async function runReport(spec: NonNullable<Widget["spec"]>, context: ReturnType<typeof getContext>, signal: AbortSignal): Promise<WidgetResult> {
  if (spec.mode === "sql") {
    if (hostedWorkspace) throw new Error("This saved SQL widget is retained, but raw SQL is unavailable on hosted.");
    const { data, error } = await client.POST("/analytics/sql", { signal, body: spec.sql });
    if (!data) throw new Error(widgetError(error));
    return { mode: "sql", data };
  }
  const { data, error } = await client.POST("/analytics/query", { signal, body: { ...context, query: spec.query } });
  if (!data) throw new Error(widgetError(error));
  return { mode: "structured", data };
}

function widgetError(error: unknown) {
  return error && typeof error === "object" && "detail" in error && typeof error.detail === "string"
    ? error.detail : "Could not load this widget.";
}
