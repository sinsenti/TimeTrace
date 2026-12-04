import type { components } from "../api.generated";
import { client } from "../reads";
import type { Widget } from "./data";

type Schemas = components["schemas"];
export type Board = Schemas["DashboardDetailRead"];
export type BoardSummary = Schemas["DashboardRead"];
export type ReportInput = Schemas["WidgetCreate"];
export type Query = Schemas["AnalyticsQuery"];
export type Sql = Schemas["SqlWidgetQuery"];
export type Capabilities = Schemas["QueryCapabilitiesResponse"];
export type ReportSpec = ReportInput["spec"];

export class RejectedReportChange extends Error {}

type Reply<T> = { data?: T; error?: unknown; response: Response };
export function apiMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "detail" in error) {
    if (typeof error.detail === "string") return error.detail;
    if (Array.isArray(error.detail)) return error.detail.map(item => `${item.loc?.slice(1).join(".")}: ${item.msg}`).join("; ");
  }
  return fallback;
}

function acknowledged<T>({ data, error, response }: Reply<T>): T {
  if (data !== undefined && response.ok) return data;
  const message = apiMessage(error, `Daemon returned HTTP ${response.status}.`);
  if ([400, 404, 409, 422].includes(response.status)) throw new RejectedReportChange(message);
  throw new Error(message);
}

function removed(reply: Reply<unknown>) {
  if (reply.response.status !== 204) {
    acknowledged(reply);
    throw new Error("Unexpected removal acknowledgement.");
  }
}

export async function readCapabilities(_key: string, signal: AbortSignal) {
  const { data } = await client.GET("/analytics/capabilities", { signal, cache: "no-store" });
  if (!data) throw new Error("Could not load widget capabilities");
  return data;
}

export async function readSqlSchema(_key: string, signal: AbortSignal) {
  const { data } = await client.GET("/analytics/sql/schema", { signal, cache: "no-store" });
  if (!data) throw new Error("Could not load schema reference");
  return data;
}

export type ReportChange =
  | { kind: "create-board"; name: string }
  | { kind: "starters"; action: "add" | "restore" }
  | { kind: "reorder-boards"; order: string[] }
  | { kind: "rename-board"; board: string; name: string }
  | { kind: "remove-board" | "reset-board"; board: string }
  | { kind: "create-widget"; board: string; input: ReportInput }
  | { kind: "update-widget"; board: string; widget: string; input: ReportInput }
  | { kind: "remove-widget"; board: string; widget: string }
  | { kind: "reorder"; board: string; order: string[] };

export type ReportReceipt = { board: Board } | { removedBoard: string } |
  { dashboards: BoardSummary[]; can_add_starters?: boolean } |
  { boardId: string; widget: Widget } | { boardId: string; removedWidget: string } | { boardId: string; order: Widget[] };

// Do not retry here; recover an uncertain response by reading saved state.
export async function changeReport(change: ReportChange): Promise<ReportReceipt> {
  if (change.kind === "starters") {
    const saved = acknowledged(await client.POST("/api/dashboards/starters", { body: { action: change.action } }));
    if (!Array.isArray(saved.dashboards) || typeof saved.can_add_starters !== "boolean") {
      throw new Error("Unexpected starter dashboard acknowledgement.");
    }
    return saved;
  }
  if (change.kind === "reorder-boards") {
    const order = acknowledged(await client.POST("/api/dashboards/reorder", { body: { dashboard_ids: change.order } }));
    if (order?.length !== change.order.length || order.some((row, i) => row.id !== change.order[i])) {
      throw new Error("Unexpected dashboard order acknowledgement.");
    }
    return { dashboards: order };
  }
  if (change.kind === "create-board") {
    const board = acknowledged(await client.POST("/api/dashboards", { body: { name: change.name } }));
    if (!board?.id) throw new Error("Missing saved dashboard identity.");
    return { board };
  }
  const params = { path: { dashboard_id: change.board } };
  const boardResult = (board: Board) => {
    if (board?.id !== change.board) throw new Error("Unexpected dashboard identity.");
    return { board };
  };
  const widgetResult = (widget: Widget, id?: string) => {
    if (!widget?.id || widget.dashboard_id !== change.board || (id && widget.id !== id)) throw new Error("Unexpected widget identity.");
    return { boardId: change.board, widget };
  };
  switch (change.kind) {
    case "rename-board": return boardResult(acknowledged(await client.PUT("/api/dashboards/{dashboard_id}", { params, body: { name: change.name } })));
    case "remove-board":
      removed(await client.DELETE("/api/dashboards/{dashboard_id}", { params }));
      return { removedBoard: change.board };
    case "reset-board": return boardResult(acknowledged(await client.POST("/api/dashboards/{dashboard_id}/reset", { params })));
    case "create-widget": return widgetResult(acknowledged(await client.POST("/api/dashboards/{dashboard_id}/widgets", { params, body: change.input })));
    case "update-widget": return widgetResult(acknowledged(await client.PUT("/api/dashboards/{dashboard_id}/widgets/{widget_id}", {
      params: { path: { ...params.path, widget_id: change.widget } }, body: change.input,
    })), change.widget);
    case "remove-widget":
      removed(await client.DELETE("/api/dashboards/{dashboard_id}/widgets/{widget_id}", { params: { path: { ...params.path, widget_id: change.widget } } }));
      return { boardId: change.board, removedWidget: change.widget };
    case "reorder": {
      const order = acknowledged(await client.POST("/api/dashboards/{dashboard_id}/widgets/reorder", { params, body: { widget_ids: change.order } }));
      if (order?.length !== change.order.length || order.some((row, i) => row.id !== change.order[i] || row.dashboard_id !== change.board)) {
        throw new Error("Unexpected widget order acknowledgement.");
      }
      return { boardId: change.board, order };
    }
  }
}
