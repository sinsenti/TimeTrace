import { isSavedPlan, PlanRequestError, readPlanReceipt, removalActions, type PlanRemovalRequest, type SavedPlan } from "./plan-api";

const extensionKey = "timetrace_react_plan_extension_attempt";
// Share the existing Agenda/Calendar removal hold and its receipt namespace.
const removalKey = "timetrace_plan_removal_attempt";
export const planOperationChanged = "timetrace:react-plan-operation";

type Extension = { kind: "extend"; operation_id: string; plan_id: string; end: string };
type Removal = PlanRemovalRequest & { kind: "remove"; plan_id?: string };
export type PlanOperation = Extension | Removal;
export type PlanOperationResult = { message: string; saved?: SavedPlan; removedId?: string };

function readJournal(kind: PlanOperation["kind"]): PlanOperation | null {
  const key = kind === "remove" ? removalKey : extensionKey;
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  const action = JSON.parse(raw) as PlanOperation;
  if (!action || typeof action.operation_id !== "string" || !action.operation_id) {
    throw Error("Saved plan operation is unreadable; do not submit it again.");
  }
  if (kind === "remove" && "action" in action && removalActions.includes(action.action)) return { ...action, kind };
  if (kind === "extend" && action.kind === "extend" && action.plan_id && action.end) return action;
  throw Error("Saved plan operation is unreadable; do not submit it again.");
}

export function pendingPlanOperation() {
  return readJournal("remove") ?? readJournal("extend");
}

function clear(operation: PlanOperation) {
  if (readJournal(operation.kind)?.operation_id !== operation.operation_id) return;
  sessionStorage.removeItem(operation.kind === "remove" ? removalKey : extensionKey);
  window.dispatchEvent(new Event(planOperationChanged));
}

export async function sendPlanOperation(operation: PlanOperation, send: () => Promise<unknown>) {
  if (pendingPlanOperation()) throw Error("Check the earlier plan operation first.");
  try { sessionStorage.setItem(operation.kind === "remove" ? removalKey : extensionKey, JSON.stringify(operation)); }
  catch { throw Error("Could not save the safety hold. No action was sent."); }
  window.dispatchEvent(new Event(planOperationChanged));
  let result: PlanOperationResult;
  try { result = validate(operation, await send()); }
  catch (error) {
    if (error instanceof PlanRequestError && error.status < 500 &&
        !["operation_payload_conflict", "operation_payload_mismatch", "reconciliation_required"].includes(error.code ?? "")) {
      clear(operation);
    }
    throw error;
  }
  // A browser storage cleanup failure must not misrepresent a server ACK.
  try { clear(operation); } catch { /* The persisted operation may still be checked read-only. */ }
  return result;
}

export async function checkPlanOperation(operation: PlanOperation) {
  const key = operation.kind === "remove" ? `plan-removal:${operation.operation_id}` : operation.operation_id;
  const receipt = await readPlanReceipt(key) as { operation_id?: string; status?: string; result?: unknown };
  if (receipt?.operation_id !== key || receipt.status !== "finalized") {
    throw Error("No finalized receipt. This control does not repeat the write.");
  }
  const result = validate(operation, receipt.result);
  try { clear(operation); } catch { /* A finalized receipt is still an ACK. */ }
  return result;
}

function validate(operation: PlanOperation, response: unknown): PlanOperationResult {
  if (operation.kind === "remove") {
    const result = response as { action?: string; operation_id?: string; plan_id?: string; plan?: SavedPlan; preserved_work_ids?: unknown } | null;
    if (result?.operation_id !== `plan-removal:${operation.operation_id}` || result.action !== operation.action ||
        typeof result.plan_id !== "string" || !result.plan_id || (operation.plan_id && operation.plan_id !== result.plan_id)) {
      throw Error("Unrecognized removal response. Check its saved operation.");
    }
    if (operation.action === "squeeze") {
      if (!isSavedPlan(result.plan) || result.plan.id !== result.plan_id) throw Error("Unrecognized fitted schedule.");
      return { saved: result.plan, message: "Schedule fitted. Original plan and recorded work are unchanged." };
    }
    return { removedId: result.plan_id, message: operation.action === "delete_everything"
      ? "Plan and its explicitly linked recorded work deleted."
      : result.plan_id.startsWith("virt:") ? "This projected occurrence was skipped."
        : Array.isArray(result.preserved_work_ids) && result.preserved_work_ids.length
          ? "Schedule removed. Recorded work was kept." : "Schedule removed." };
  }
  if (!isSavedPlan(response) || (!operation.plan_id.startsWith("virt:") && response.id !== operation.plan_id) ||
      Date.parse(response.end_time) !== Date.parse(operation.end)) {
    throw Error("Unrecognized extension response. Check its saved operation.");
  }
  return { saved: response, message: "Extension saved. Original plan and recorded work are unchanged." };
}
