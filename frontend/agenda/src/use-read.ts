import { useEffect, useState } from "react";

type Read<T> = { status: "loading" } | { status: "failed" } | { status: "ready"; data: T };

export function useRead<T>(load: (key: string, signal: AbortSignal) => Promise<T>, key: string, delay = 0, backgroundRevision = 0) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; attempt: number; read: Read<T> }>();

  useEffect(() => {
    const controller = new AbortController();
    function publish(read: Read<T>) {
      if (!controller.signal.aborted) setResult({ key, attempt, read });
    }
    async function run() {
      try {
        publish({ status: "ready", data: await load(key, controller.signal) });
      } catch {
        publish({ status: "failed" });
      }
    }
    const pending = window.setTimeout(run, delay);
    return () => {
      window.clearTimeout(pending);
      controller.abort();
    };
  }, [load, key, attempt, delay, backgroundRevision]);

  // Do not display the previous owner's payload while its effect is being replaced.
  const read: Read<T> = result?.key === key && result.attempt === attempt ? result.read : { status: "loading" };
  return { read, retry: () => setAttempt((n) => n + 1) };
}
