import { useCallback, useEffect, useRef, useState } from "react";
import { readDashboard, readDashboards, type Widget } from "./data";
import { changeReport, RejectedReportChange, type Board, type BoardSummary, type ReportChange, type ReportReceipt } from "./report-api";
import { ReportDialog } from "./report-dialog";

type BoardSelection = { requested: string | null; remembered: string | null; adopt: (id: string) => void };
type Notice = { kind: "saved" | "rejected" | "uncertain" | "read-failed" | "review"; text: string; owner?: string };
type Selection = { id?: string };
type CanvasRefresh = { begin: () => void; accept: (id?: string) => void };

export function useReportManagement({ requested, remembered, adopt }: BoardSelection, disconnectEditor: () => void) {
  const [list, setList] = useState<BoardSummary[]>();
  const [canAddStarters, setCanAddStarters] = useState(false);
  const active = list?.find(row => row.id === (requested ?? remembered)) ?? (!requested ? list?.[0] : undefined);
  const activeId = active?.id;
  const [listFailed, setListFailed] = useState(false);
  const [boards, setBoards] = useState<Record<string, Board>>({});
  const [detailFailed, setDetailFailed] = useState<string>();
  const [notice, setNotice] = useState<Notice>();
  const [failedRefresh, setFailedRefresh] = useState<Selection>();
  const [phase, setPhase] = useState<"saving" | "reading">();
  const operation = useRef<"saving" | "reading" | "refreshing" | undefined>(undefined);
  const unresolved = useRef(false);
  const selection = useRef<Selection>({ id: activeId });
  if (selection.current.id !== activeId) selection.current = { id: activeId };
  // Ownership is this visit to the dashboard, not its persistent id.
  const refreshFailed = failedRefresh === selection.current;

  useEffect(() => {
    const abort = new AbortController();
    void readDashboards("", abort.signal).then(data => {
      if (!abort.signal.aborted) {
        setList(data.dashboards);
        setCanAddStarters(data.can_add_starters);
      }
    }, () => {
      if (!abort.signal.aborted) setListFailed(true);
    });
    return () => abort.abort();
  }, []);

  const board = activeId ? boards[activeId] : undefined;
  const detailRead = useRef<{ id: string; abort: AbortController }>(undefined);
  useEffect(() => {
    if (!activeId || board) return;
    const abort = new AbortController();
    detailRead.current = { id: activeId, abort };
    setDetailFailed(undefined);
    void readDashboard(activeId, abort.signal).then(data => {
      if (!abort.signal.aborted) setBoards(previous => ({ ...previous, [data.id]: data }));
    }, () => { if (!abort.signal.aborted) setDetailFailed(activeId); });
    return () => abort.abort();
  }, [activeId, board]);

  function publishRoster({ dashboards, can_add_starters }: Awaited<ReturnType<typeof readDashboards>>) {
    setList(dashboards);
    setCanAddStarters(can_add_starters);
    setListFailed(false);
  }

  function publishDetails(fresh: BoardSummary[], details: Board[]) {
    setBoards(previous => {
      const retained = Object.fromEntries(Object.entries(previous).filter(([id]) => fresh.some(row => row.id === id)));
      return { ...retained, ...Object.fromEntries(details.map(data => [data.id, data])) };
    });
  }

  async function refresh(owner = activeId, afterSave = false, afterRecovery = false) {
    const signal = new AbortController().signal;
    const roster = await readDashboards("", signal);
    const fresh = roster.dashboards;
    publishRoster(roster);
    const selected = selection.current.id;
    const target = afterSave && !fresh.some(row => row.id === selected) ? fresh[0]?.id : undefined;
    if (target) adopt(target);
    const ids = [...new Set([owner, selected, target])].filter((id): id is string => !!id && fresh.some(row => row.id === id));
    if (detailRead.current && ids.includes(detailRead.current.id)) detailRead.current.abort.abort();
    const details = await Promise.all(ids.map(id => readDashboard(id, signal)));
    setDetailFailed(undefined);
    publishDetails(fresh, details);
    if (afterRecovery) unresolved.current = false;
  }

  async function reload(canvas?: CanvasRefresh) {
    if (operation.current) return;
    const uncertain = unresolved.current;
    const wasSaved = notice?.kind === "read-failed";
    const owner = selection.current;
    const exact = canvas && owner.id && !uncertain && !wasSaved ? owner.id : undefined;
    operation.current = exact ? "refreshing" : "reading";
    setFailedRefresh(undefined);
    setPhase("reading");
    canvas?.begin();
    try {
      if (exact) {
        // Refresh the roster and the captured exact dashboard together. A selection
        // made in the meantime owns its own detail read, including a return to this id.
        if (detailRead.current?.id === exact) detailRead.current.abort.abort();
        const signal = new AbortController().signal;
        const fresh = await readDashboards("", signal);
        const detail = fresh.dashboards.some(row => row.id === exact) ? await readDashboard(exact, signal) : undefined;
        const accepted = detail && selection.current === owner ? detail : undefined;
        publishRoster(fresh);
        if (accepted) setDetailFailed(undefined);
        publishDetails(fresh.dashboards, accepted ? [accepted] : []);
        canvas?.accept(accepted?.id);
      } else {
        await refresh(notice?.owner ?? activeId, wasSaved, uncertain);
        canvas?.accept(selection.current === owner ? owner.id : undefined);
      }
      setNotice(uncertain ? { kind: "review", text: "Saved reports refreshed. Review the saved dashboard and widgets before starting another change. Nothing was replayed." }
        : wasSaved ? { kind: "saved", text: "Saved reports refreshed. Nothing was replayed." } : undefined);
    } catch {
      if (exact) {
        if (selection.current === owner) {
          if (!board) setDetailFailed(exact);
          setFailedRefresh(owner);
        }
      } else {
        // Failed write verification still protects every selection.
        setNotice(uncertain ? { kind: "uncertain", owner: notice?.owner, text: "Could not check saved state. The change may already be saved; retry the read before making another change." }
          : { kind: "read-failed", owner: notice?.owner, text: `${wasSaved ? "Saved. " : ""}Could not refresh saved reports. Retry the read.` });
      }
    } finally { operation.current = undefined; setPhase(undefined); }
  }

  function apply(receipt: ReportReceipt, change: ReportChange) {
    if ("dashboards" in receipt) {
      setList(receipt.dashboards);
      if (receipt.can_add_starters !== undefined) setCanAddStarters(receipt.can_add_starters);
      setBoards(previous => Object.fromEntries(Object.entries(previous)
        .filter(([id]) => receipt.dashboards.some(row => row.id === id))));
      return;
    }
    const owner = "board" in receipt ? receipt.board.id : "removedBoard" in receipt ? receipt.removedBoard : receipt.boardId;
    if (detailRead.current?.id === owner) detailRead.current.abort.abort();
    if ("board" in receipt) {
      const { board } = receipt;
      setBoards(previous => ({ ...previous, [board.id]: board }));
      setList(previous => previous?.some(row => row.id === board.id)
        ? previous.map(row => row.id === board.id ? board : row) : [...previous ?? [], board]);
    } else if ("removedBoard" in receipt) {
      setList(previous => previous?.filter(row => row.id !== receipt.removedBoard));
      setBoards(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== receipt.removedBoard)));
    } else {
      const { boardId } = receipt;
      setBoards(previous => {
        const board = previous[boardId];
        if (!board) return previous;
        const widgets = board.widgets ?? [];
        const next = "order" in receipt ? receipt.order.map(row => {
          const old = widgets.find(widget => widget.id === row.id);
          return old && JSON.stringify(old.spec) === JSON.stringify(row.spec) ? { ...row, spec: old.spec } : row;
        }) : "removedWidget" in receipt
          ? widgets.filter(row => row.id !== receipt.removedWidget)
          : change.kind === "create-widget" ? [...widgets, receipt.widget]
            : widgets.map(row => row.id === receipt.widget.id ? receipt.widget : row);
        return { ...previous, [boardId]: { ...board, widgets: next, widget_count: next.length } };
      });
    }
  }

  async function write(change: ReportChange, closeEditor = false) {
    if (operation.current || unresolved.current || ("board" in change && selection.current.id !== change.board)) return;
    operation.current = "saving";
    const captured = selection.current.id;
    const url = location.href;
    setPhase("saving");
    setNotice(undefined);
    let receipt: ReportReceipt;
    try {
      receipt = await changeReport(change);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown response.";
      const rejected = error instanceof RejectedReportChange;
      unresolved.current = !rejected;
      setNotice({ kind: rejected ? "rejected" : "uncertain", owner: "board" in change ? change.board : captured,
        text: rejected ? `Change rejected: ${message}` : `Change not acknowledged. ${message} It may already be saved. Refresh saved reports before another change.` });
      operation.current = undefined;
      setPhase(undefined);
      return;
    }
    apply(receipt, change);
    if (closeEditor) disconnectEditor();
    setNotice({ kind: "saved", text: "Saved." });
    if (change.kind === "create-board" && "board" in receipt && location.href === url && selection.current.id === captured) adopt(receipt.board.id);
    if (change.kind === "starters" && change.action === "restore" && "dashboards" in receipt &&
        !captured && receipt.dashboards.length && location.href === url) adopt(receipt.dashboards[0].id);
    if (change.kind === "remove-board") {
      try { await refresh(change.board, location.href === url && selection.current.id === captured); }
      catch { setNotice({ kind: "read-failed", text: "Saved. Could not refresh saved reports. Retry the read; do not repeat the removal." }); }
    }
    operation.current = undefined;
    setPhase(undefined);
  }

  const beginEditor = () => setNotice(previous => previous?.kind === "review" || previous?.kind === "rejected" ? undefined : previous);
  const forget = useCallback((id: string) => {
    if (id === selection.current.id || (operation.current && operation.current !== "refreshing")) return;
    setBoards(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== id)));
  }, []);
  return { active, board, list, canAddStarters, listFailed, detailFailed, phase, reload, write, beginEditor, forget,
    notice: refreshFailed ? { kind: "refresh-failed" as const, text: "Could not refresh saved reports. Retry the read." } : notice,
    uncertain: notice?.kind === "uncertain", blocked: !!phase || refreshFailed || notice?.kind === "uncertain" || notice?.kind === "read-failed" };
}

export type ReportIntent = { launcher: HTMLElement; selected?: string } & (
  | { kind: "create-board" | "rename-board" | "remove-board" | "reset-board"; board?: BoardSummary }
  | { kind: "create-widget"; board: BoardSummary; preset?: boolean }
  | { kind: "update-widget" | "remove-widget"; board: BoardSummary; widget: Widget }
);

type BoardIntent = Extract<ReportIntent, { kind: "create-board" | "rename-board" | "remove-board" | "reset-board" }>;
export function BoardNameEditor({ intent, busy, blocked, close, status, onDirty, save }: {
  intent: BoardIntent; busy: boolean; blocked: boolean; close: () => void; status: React.ReactNode;
  onDirty: (dirty: boolean) => void; save: (name: string) => void;
}) {
  const original = intent.kind === "rename-board" ? intent.board?.name ?? "" : "";
  const [name, setName] = useState(original);
  const create = intent.kind === "create-board";
  const dirty = name !== original;
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  return <ReportDialog title={create ? "New dashboard" : "Rename dashboard"} launcher={intent.launcher} dirty={dirty} busy={busy} close={close}>
    {cancel => <form onSubmit={event => { event.preventDefault(); if (!blocked && name.trim() && name.trim() !== original) save(name.trim()); }}>
      <div className="statistics-editor-body">
        <label>Dashboard name<input value={name} maxLength={120} data-initial-focus disabled={busy} onChange={event => setName(event.target.value)} /></label>
        {status}
      </div>
      <div className="report-actions statistics-editor-footer"><button type="button" disabled={busy} onClick={cancel}>Cancel</button>
        <button type="submit" className="statistics-primary" disabled={blocked || !name.trim() || name.trim() === original}>{create ? "Create dashboard" : "Rename dashboard"}</button></div>
    </form>}
  </ReportDialog>;
}
