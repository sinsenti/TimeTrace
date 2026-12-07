import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import { PreviewNavigation } from "../preview-navigation";
import { pageHref, previewLinks, previewRoutes } from "../preview-routes";
import { localDay, parseLocalDay } from "../local-day";
import { dashboardPreference, getContext, type Widget } from "./data";
import { BoardNameEditor, useReportManagement, type ReportIntent } from "./report-management";
import type { Board } from "./report-api";
import { ReportDialog } from "./report-dialog";
import { WidgetEditor } from "./widget-editor";
import { DashboardWidgets, widgetTitle } from "./widgets";
import "./statistics.css";

const route = previewRoutes.statistics;

export default function StatisticsPage() {
  const [address, setAddress] = useState(() => location.search);
  const [remembered, setRemembered] = useState(() => localStorage.getItem(dashboardPreference));
  const [settingsContext, setSettingsContext] = useState(getContext);
  const [heldContext, setHeldContext] = useState<{ board: Board; value: typeof settingsContext }>();
  const [refreshed, setRefreshed] = useState<{ id: string; version: number }>();
  const [intent, setIntent] = useState<ReportIntent>();
  const [dirty, setDirty] = useState(false);
  const [mobile, setMobile] = useState(() => matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const media = matchMedia("(max-width: 767px)");
    const update = () => setMobile(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const params = new URLSearchParams(address);
  const requested = params.get("dashboard");
  const inspection = params.has("widget") || params.has("inspect")
    ? { widget: params.get("widget"), target: params.get("inspect") } : undefined;
  const dayParam = parseLocalDay(params.get("date"));
  const day = dayParam ?? localDay();

  const manager = useReportManagement({ requested, remembered, adopt }, closeEditor);
  const { active, board, list, canAddStarters, listFailed, detailFailed, notice, phase, reload, write, blocked, uncertain, forget } = manager;
  // Old cards stay readable during a refresh (or its failure), under their old context.
  const context = heldContext && heldContext.board === board ? heldContext.value : settingsContext;
  const refreshVersion = refreshed && refreshed.id === board?.id ? refreshed.version : 0;

  function refreshCanvas() {
    void reload({
      begin: () => { if (board) setHeldContext({ board, value: context }); },
      accept: id => {
        syncContext();
        setHeldContext(undefined);
        if (id) setRefreshed(previous => ({ id, version: (previous?.version ?? 0) + 1 }));
      },
    });
  }
  function syncContext() {
    setSettingsContext(previous => {
      const next = getContext();
      return previous.first_day_of_week === next.first_day_of_week && previous.timezone === next.timezone ? previous : next;
    });
  }

  useEffect(() => {
    const onPop = () => {
      const id = new URLSearchParams(location.search).get("dashboard");
      if (id) forget(id);
      setAddress(location.search);
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("storage", syncContext);
    window.addEventListener("pageshow", syncContext);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("storage", syncContext);
      window.removeEventListener("pageshow", syncContext);
    };
  }, [forget]);
  useEffect(() => {
    if (!dirty && !uncertain && phase !== "saving") return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ""; }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, uncertain, phase]);
  useEffect(() => {
    if (active) localStorage.setItem(dashboardPreference, active.id);
  }, [active]);

  function dashboardHref(id: string) {
    return pageHref(route.preview, { ...(dayParam ? { date: day } : {}), dashboard: id });
  }
  function adopt(id: string): void {
    // Preserve the implicit selection for Back navigation rather than resolving it
    // against a different remembered dashboard.
    if (!requested && active) history.replaceState(null, "", dashboardHref(active.id));
    history.pushState(null, "", dashboardHref(id));
    setRemembered(id);
    setAddress(location.search);
  }
  function closeEditor() {
    const launcher = intent?.launcher;
    setIntent(undefined);
    setDirty(false);
    if (launcher) requestAnimationFrame(() => {
      if (!launcher.isConnected) (document.getElementById("statistics-dashboard-title") ?? document.getElementById("statistics-new-dashboard"))?.focus();
    });
  }
  function openEditor(launcher: HTMLElement, kind: "create-board" | "rename-board" | "remove-board" | "reset-board" | "create-widget" | "update-widget" | "remove-widget", widget?: Widget, preset = false) {
    if (blocked || intent) return;
    manager.beginEditor();
    const owner = { launcher, selected: active?.id };
    if (kind === "create-board") setIntent({ ...owner, kind });
    else if (active && board) {
      if (kind === "create-widget") setIntent({ ...owner, kind, board, preset });
      else if (kind === "update-widget" || kind === "remove-widget") {
        if (widget) setIntent({ ...owner, kind, board, widget });
      } else setIntent({ ...owner, kind, board });
    }
  }
  const start = (kind: Parameters<typeof openEditor>[1], preset = false) => (event: MouseEvent<HTMLButtonElement>) => openEditor(event.currentTarget, kind, undefined, preset);
  function move(widget: Widget, step: number) {
    if (!board || blocked || intent) return;
    const ids = board.widgets?.map(row => row.id) ?? [];
    const from = ids.indexOf(widget.id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= ids.length) return;
    ids.splice(from, 1);
    ids.splice(to, 0, widget.id);
    void write({ kind: "reorder", board: board.id, order: ids });
  }
  const activePosition = list?.findIndex(row => row.id === active?.id) ?? -1;
  function moveDashboard(step: number) {
    if (!list || blocked || intent || activePosition < 0) return;
    const target = activePosition + step;
    if (target < 0 || target >= list.length) return;
    const order = list.map(row => row.id);
    [order[activePosition], order[target]] = [order[target], order[activePosition]];
    void write({ kind: "reorder-boards", order });
  }
  const needsRead = notice && ["rejected", "uncertain", "read-failed", "refresh-failed"].includes(notice.kind);
  const feedback = <>
    {phase && <p role="status">{phase === "saving" ? "Saving report change…" : "Reading saved reports…"}</p>}
    {notice && <p role={needsRead ? "alert" : "status"}>{notice.text}
      {needsRead && <> <button type="button" disabled={!!phase} onClick={notice.kind === "refresh-failed" ? refreshCanvas : () => void reload()}>Refresh saved reports</button></>}</p>}
  </>;
  const changedSelection = intent && intent.selected !== active?.id;
  const editorStatus = <>{feedback}{changedSelection && <p role="alert">Dashboard selection changed. Return to the original selection or cancel; this draft has not been retargeted.</p>}</>;
  const editorBlocked = blocked || !!changedSelection || notice?.kind === "review";
  // Acknowledge and inspect after an uncertain write before opening a fresh editor.
  const close = () => { closeEditor(); };
  const busy = !!phase;
  const dashboardActions = <>
    {board && <>
      <button type="button" className="statistics-builder-action" disabled={blocked} onClick={start("create-widget", true)}>Performed time preset</button>
      <button type="button" className="statistics-builder-action" aria-label="Add widget" disabled={blocked} onClick={start("create-widget")}><span aria-hidden="true">+ </span>Add widget</button>
      <button type="button" aria-label="Rename dashboard" disabled={blocked} onClick={start("rename-board")}>Rename</button>
      {!!list && list.length > 1 && <>
        <button type="button" aria-label="Move dashboard earlier" disabled={blocked || activePosition <= 0} onClick={() => moveDashboard(-1)}>Move earlier</button>
        <button type="button" aria-label="Move dashboard later" disabled={blocked || activePosition >= list.length - 1} onClick={() => moveDashboard(1)}>Move later</button>
      </>}
      {board.is_seeded && <button type="button" disabled={blocked} onClick={start("reset-board")}>Reset Overview</button>}
      <button type="button" className="statistics-danger" aria-label="Delete dashboard" disabled={blocked} onClick={start("remove-board")}>Delete</button>
    </>}
    {active && <button type="button" className="statistics-primary" disabled={busy} onClick={refreshCanvas}>Refresh</button>}
    {mobile && <button type="button" id="statistics-new-dashboard" aria-label="New dashboard" disabled={blocked} onClick={start("create-board")}>+ Dashboard</button>}
  </>;
  return <>
    <PreviewNavigation page="statistics" links={previewLinks("statistics", day)} />
    <main className="preview-page-frame preview-centered-content statistics-preview">
      <header className="statistics-dashboard-header" aria-label="Dashboard controls">
        <div>
          <p className="statistics-eyebrow">Statistics · Widget canvas</p>
          <h2 id="statistics-dashboard-title" tabIndex={-1}>{board?.name ?? active?.name ?? "Saved dashboards"}</h2>
          <p className="statistics-note">Saved queries, independent ranges and comparisons.</p>
        </div>
        {mobile ? <>
          <label className="statistics-dashboard-picker">Dashboard
            <select aria-label="Dashboard" value={active?.id ?? ""} disabled={!list} onChange={event => {
              const id = event.currentTarget.value;
              if (id && id !== active?.id) { forget(id); adopt(id); }
            }}>
              {!active && <option value="">{list ? "Choose a dashboard" : "Loading dashboards…"}</option>}
              {list?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
          </label>
          <details className="statistics-pocket-actions">
            <summary>Actions</summary>
            <div className="report-actions statistics-canvas-actions">{dashboardActions}</div>
          </details>
        </> : active && <div className="report-actions statistics-canvas-actions">{dashboardActions}</div>}
      </header>
      {listFailed && <p role="alert">Could not load dashboards. <button disabled={busy} onClick={() => void reload()}>Retry dashboards</button></p>}
      {!listFailed && !list && <p role="status">Loading dashboards…</p>}
      {list && !mobile && <div className="statistics-tab-strip">
        <nav className="statistics-tabs" aria-label="Saved dashboards">
          {list.map(row => <a key={row.id} href={dashboardHref(row.id)} aria-current={row.id === active?.id ? "page" : undefined}
            onClick={event => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
              event.preventDefault();
              if (row.id !== active?.id) { forget(row.id); adopt(row.id); }
            }}>{row.name}</a>)}
        </nav>
        <button type="button" id="statistics-new-dashboard" aria-label="New dashboard" disabled={blocked} onClick={start("create-board")}>+ Dashboard</button>
      </div>}
      {!intent && feedback}
      {list?.length === 0 && <div>
        <p role="status">No saved dashboards.</p>
        <button type="button" disabled={blocked || !!intent} onClick={() => void write({ kind: "starters", action: "restore" })}>Restore starter dashboards</button>
      </div>}
      {!!list?.length && canAddStarters && <button type="button" disabled={blocked || !!intent} onClick={() => void write({ kind: "starters", action: "add" })}>Add starter dashboards</button>}
      {!!list?.length && !active && <p role="status">
        That saved dashboard is no longer available. Choose another dashboard.
        {" "}<button disabled={busy} onClick={() => void reload()}>Refresh dashboard list</button>
      </p>}
      {active && <section aria-labelledby="statistics-dashboard-title">
        <p className="statistics-note statistics-canvas-context">Requested timezone: {context.timezone}. Week starts {context.first_day_of_week === 0 ? "Sunday" : "Monday"}. Session buckets use the local start day.</p>
        {!board && (detailFailed === active.id ? <p role="alert">Could not load this dashboard. <button disabled={busy} onClick={() => void reload()}>Retry dashboard</button></p> : <p role="status">Loading dashboard…</p>)}
        {board && <DashboardWidgets key={`${board.id}:${JSON.stringify(context)}`} widgets={board.widgets ?? []} context={context} refreshVersion={refreshVersion} day={dayParam}
          inspection={requested && board.id === requested ? inspection : inspection && { widget: null, target: null }}
          controls={(widget, i, count) => <>
            <button type="button" aria-disabled={blocked || i === 0} aria-label={`Move ${widgetTitle(widget)} earlier`} onClick={() => move(widget, -1)}>Move earlier</button>
            <button type="button" aria-disabled={blocked || i === count - 1} aria-label={`Move ${widgetTitle(widget)} later`} onClick={() => move(widget, 1)}>Move later</button>
            <button type="button" disabled={blocked} aria-label={`Edit ${widgetTitle(widget)}`} onClick={event => openEditor(event.currentTarget, "update-widget", widget)}>Edit</button>
            <button type="button" className="statistics-danger" disabled={blocked} aria-label={`Remove ${widgetTitle(widget)}`} onClick={event => openEditor(event.currentTarget, "remove-widget", widget)}>Remove</button>
          </>} />}
      </section>}
    </main>
    {intent && ((intent.kind === "create-widget" || intent.kind === "update-widget") ?
      <WidgetEditor widget={intent.kind === "update-widget" ? intent.widget : undefined} preset={intent.kind === "create-widget" && intent.preset}
        context={context} launcher={intent.launcher} close={close} busy={busy} blocked={editorBlocked} status={editorStatus} onDirty={setDirty}
        save={input => void write(intent.kind === "update-widget"
          ? { kind: "update-widget", board: intent.board.id, widget: intent.widget.id, input }
          : { kind: "create-widget", board: intent.board.id, input }, true)} />
      : intent.kind === "create-board" || intent.kind === "rename-board" ?
        <BoardNameEditor intent={intent} busy={busy} blocked={editorBlocked} close={close} status={editorStatus} onDirty={setDirty}
          save={name => void write(intent.kind === "rename-board" && intent.board
            ? { kind: "rename-board", board: intent.board.id, name } : { kind: "create-board", name }, true)} />
        : <ReportDialog title={intent.kind === "reset-board" ? "Reset Overview?" : intent.kind === "remove-board" ? "Delete dashboard?" : "Remove widget?"}
          launcher={intent.launcher} close={close} busy={busy} dirty={false}>
          {cancel => <>
            <div className="statistics-editor-body">
              <p>{intent.kind === "reset-board" ? "Replace this dashboard’s widgets with the default Overview set?"
                : intent.kind === "remove-widget" ? `Remove “${widgetTitle(intent.widget)}” from this dashboard?`
                  : `Delete “${intent.board?.name}” and all of its widgets?`}</p>
              {editorStatus}
            </div>
            <div className="report-actions statistics-editor-footer">
              <button type="button" data-initial-focus disabled={busy} onClick={cancel}>Cancel</button>
              <button type="button" className="statistics-danger" disabled={editorBlocked} onClick={() => {
                if (!intent.board) return;
                if (intent.kind === "remove-widget") void write({ kind: "remove-widget", board: intent.board.id, widget: intent.widget.id }, true);
                else if (intent.kind === "remove-board" || intent.kind === "reset-board") void write({ kind: intent.kind, board: intent.board.id }, true);
              }}>{intent.kind === "reset-board" ? "Reset widgets" : intent.kind === "remove-widget" ? "Remove widget" : "Delete dashboard"}</button>
            </div>
          </>}
        </ReportDialog>)}
  </>;
}
