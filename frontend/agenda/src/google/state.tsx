import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { google, type Status, type Inbox, type Publication, type Destination } from "./api";

const signalKey = "timetrace_google_calendar_changed";
const GoogleContext = createContext<{ status?: Status; failed?: boolean; revision: number; refresh: () => void }>({ revision: 0, refresh() {} });
export const useGoogle = () => useContext(GoogleContext);

export function GoogleProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const active = useRef<AbortController | null>(null);
  const read = useCallback(() => {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    void google<Status>("/status", "GET", undefined, request.signal).then(next => {
      if (!request.signal.aborted) { setStatus(next); setFailed(false); setRevision(n => n + 1); }
    }, () => {
      if (!request.signal.aborted) { setStatus(undefined); setFailed(true); }
    });
  }, []);
  const refresh = useCallback(() => {
    read();
    try { localStorage.setItem(signalKey, crypto.randomUUID()); } catch { /* Other tabs still refresh when focused. */ }
  }, [read]);
  useEffect(() => {
    read();
    const interval = window.setInterval(() => { if (!document.hidden) read(); }, 60_000);
    const storage = (event: StorageEvent) => { if (event.key === signalKey) read(); };
    window.addEventListener("focus", read);
    window.addEventListener("storage", storage);
    return () => {
      active.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", read);
      window.removeEventListener("storage", storage);
    };
  }, [read]);
  return <GoogleContext.Provider value={{ status, failed, revision, refresh }}>{children}</GoogleContext.Provider>;
}

export function useGoogleRead<T>(path: string | null) {
  const { status, revision } = useGoogle();
  const key = status?.account && path ? `${status.account.id}:${path}` : null;
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!path || !key) { setResult(undefined); return; }
    const controller = new AbortController();
    void google<T>(path, "GET", undefined, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ key, data });
    }, error => {
      if (!controller.signal.aborted) setResult({ key, error: (error as Error).message });
    });
    return () => controller.abort();
  }, [key, path, revision]);
  const current = result && result.key === key ? result : undefined;
  return { data: current?.data, error: current?.error, loading: Boolean(key && !current) };
}

export const usePublications = () => useGoogleRead<{ publications: Publication[] }>("/publications");
export const useInbox = () => useGoogleRead<Inbox>("/actions");
export const useDestinations = () => useGoogleRead<{ destinations: Destination[] }>("/roles");

export function useGoogleCommand() {
  const { refresh } = useGoogle();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function run(action: () => Promise<unknown>, changed = true) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    void (async () => {
      try { await action(); }
      catch (failure) { setError((failure as Error).message); }
      finally {
        if (changed) refresh();
        lock.current = false;
        setBusy(false);
      }
    })();
  }
  return { busy, error, run };
}
