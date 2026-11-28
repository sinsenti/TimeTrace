import { useEffect, useRef, useState } from "react";
import { checkPlanOperation, pendingPlanOperation, planOperationChanged, sendPlanOperation, type PlanOperation, type PlanOperationResult } from "./plan-operation";
import { PlanSaved } from "./plan-shared";

export function usePlanConfirmation(acknowledge: (result: PlanOperationResult) => void) {
  const lock = useRef(false);
  const [held, setHeld] = useState<PlanOperation>();
  const [result, setResult] = useState<PlanOperationResult>();
  const [pending, setPending] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState("");

  function accepted(value: PlanOperationResult) {
    setHeld(undefined);
    setResult(value);
    acknowledge(value);
  }

  async function apply(operation: PlanOperation, send: () => Promise<unknown>) {
    if (lock.current || attempted) return;
    lock.current = true;
    setAttempted(true);
    setPending(true);
    try { accepted(await sendPlanOperation(operation, send)); }
    catch (failure) {
      try {
        const journal = pendingPlanOperation();
        if (journal?.operation_id === operation.operation_id) setHeld(journal);
      } catch { /* Storage failure itself is reported below. */ }
      setError(`Action not confirmed: ${(failure as Error).message} No automatic retry.`);
    } finally { lock.current = false; setPending(false); }
  }

  async function check() {
    if (!held || lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try { accepted(await checkPlanOperation(held)); }
    catch (failure) { setError(`No confirmed receipt: ${(failure as Error).message} Recovery remains read-only.`); }
    finally { lock.current = false; setPending(false); }
  }

  return { apply, check, held, pending, attempted, lock, error, result };
}

export function PlanConfirmationResult({ result, close }: { result: PlanOperationResult; close: () => void }) {
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!result.saved) done.current?.focus(); }, [result.saved]);
  return result.saved ? <PlanSaved saved={result.saved} message={result.message} close={close} /> : <>
    <p role="status">{result.message}</p>
    <button ref={done} type="button" onClick={close}>Done</button>
  </>;
}

export function usePlanSafetyHold() {
  function load() {
    try { return { operation: pendingPlanOperation(), error: "" }; }
    catch { return { operation: null, error: "Plan-operation safety storage is unavailable. Do not repeat an unconfirmed action." }; }
  }
  const [hold, setHold] = useState(load);
  useEffect(() => {
    const refresh = () => setHold(load());
    window.addEventListener(planOperationChanged, refresh);
    window.addEventListener("timetrace:plan-removal-journal", refresh);
    return () => {
      window.removeEventListener(planOperationChanged, refresh);
      window.removeEventListener("timetrace:plan-removal-journal", refresh);
    };
  }, []);
  return hold;
}

export function PlanRecovery({ operation, error, acknowledge }: {
  operation: PlanOperation | null; error: string; acknowledge: (value: PlanOperationResult) => void;
}) {
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  const focusStatus = useRef(false);
  useEffect(() => {
    if (focusStatus.current) { status.current?.focus(); focusStatus.current = false; }
  }, [message]);
  async function check() {
    if (!operation || lock.current) return;
    lock.current = true;
    setChecking(true);
    setMessage("");
    try {
      const value = await checkPlanOperation(operation);
      acknowledge(value);
      focusStatus.current = true;
      setMessage(value.message);
    } catch (failure) { setMessage(`Not confirmed: ${(failure as Error).message} Recovery remains read-only.`); }
    finally { lock.current = false; setChecking(false); }
  }
  if (!(operation || error || message)) return null;
  return <section className="plan-recovery" aria-label="Scheduled session recovery">
    {operation && <>
      <p>An earlier plan action is unconfirmed. Check its saved operation; no write will be repeated.</p>
      <button type="button" disabled={checking} onClick={check}>{checking ? "Checking plan action…" : "Check plan action (read only)"}</button>
    </>}
    {error && <p role="alert">{error}</p>}
    {message && <p role="status" tabIndex={-1} ref={status}>{message}</p>}
  </section>;
}
