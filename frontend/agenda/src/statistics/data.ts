import type { components } from "../api.generated";
import { client } from "../reads";

type Schemas = components["schemas"];
export type Widget = Schemas["WidgetRead"];
export type StructuredResult = Schemas["AnalyticsQueryResponse"];
export type SqlResult = Schemas["SqlQueryResponse"];
export type WidgetResult = { mode: "structured"; data: StructuredResult } | { mode: "sql"; data: SqlResult };

export const dashboardPreference = "tt_last_dashboard_id";

export function getContext(): Omit<Schemas["AnalyticsQueryRequest"], "query"> {
  return {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    first_day_of_week: getUserSettings().firstDayOfWeek,
  };
}

export async function readDashboards(_key: string, signal: AbortSignal) {
  const { data } = await client.GET("/api/dashboards", { signal, cache: "no-store" });
  if (!data) throw new Error("Could not load dashboards.");
  return data;
}

export async function readDashboard(dashboard_id: string, signal: AbortSignal) {
  const { data } = await client.GET("/api/dashboards/{dashboard_id}", {
    signal, cache: "no-store", params: { path: { dashboard_id } },
  });
  if (!data || data.id !== dashboard_id) throw new Error("Could not load this dashboard.");
  return data;
}

// Use the same independent, read-only requests as current Statistics. One widget's SQL,
// invalid saved definition, or slow result must not hide or re-run healthy siblings.
export async function readWidget(widget: Widget, context: ReturnType<typeof getContext>, signal: AbortSignal): Promise<WidgetResult> {
  if (!widget.spec) throw new Error("This widget's saved definition could not be read.");
  if (widget.spec.mode === "sql") {
    const { data, error } = await client.POST("/analytics/sql", { signal, body: widget.spec.sql });
    if (!data) throw new Error(widgetError(error));
    return { mode: "sql", data };
  }
  const { data, error } = await client.POST("/analytics/query", { signal, body: { ...context, query: widget.spec.query } });
  if (!data) throw new Error(widgetError(error));
  return { mode: "structured", data };
}

function widgetError(error: unknown) {
  return error && typeof error === "object" && "detail" in error && typeof error.detail === "string"
    ? error.detail : "Could not load this widget.";
}
