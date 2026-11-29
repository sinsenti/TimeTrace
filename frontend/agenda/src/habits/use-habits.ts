import { useCallback, useEffect, useRef, useState } from "react";
import { localDay, shiftDay } from "../local-day";
import { readHabits, type Definition, type Habit, type Log } from "./data";

export const logKey = (id: string, date: string) => `${id}/${date}`;
// Keep the current page's conservative margin around the daemon's 365-day cutoff.
export const covered = (date: string) => date >= shiftDay(localDay(), -363);

export function useHabits() {
  const [habits, setHabits] = useState<Habit[]>();
  const [older, setOlder] = useState<Map<string, Log | null>>(() => new Map());
  const [reading, setReading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const read = useRef<AbortController>(null);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    read.current?.abort();
    const owner = new AbortController();
    read.current = owner;
    setReading(true);
    setError(false);
    try {
      const rows = await readHabits(owner.signal);
      if (!owner.signal.aborted) setHabits(rows);
    } catch {
      if (!owner.signal.aborted) setError(true);
    } finally {
      if (!owner.signal.aborted) {
        setRevision(value => value + 1);
        setReading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => read.current?.abort();
  }, [refresh]);

  // Acknowledgements update the captured owner immediately. A subsequent failed
  // refresh is reported separately and its retry never calls the write again.
  async function mutate(write: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    read.current?.abort();
    setReading(false);
    try {
      await write();
    } finally {
      busy.current = false;
      setPending(false);
      void refresh();
    }
  }

  function logReceipt(id: string, date: string, row: Log | null) {
    if (!covered(date)) setOlder(previous => new Map(previous).set(logKey(id, date), row));
    setHabits(previous => previous?.map(habit => {
      if (habit.id !== id) return habit;
      const logs = { ...habit.logs };
      if (!row) delete logs[date];
      else if (covered(date) || logs[date]) logs[date] = row;
      return { ...habit, logs };
    }));
  }

  function definitionReceipt(row: Definition) {
    setHabits(previous => {
      const records = previous ?? [];
      const found = records.some(habit => habit.id === row.id);
      return found ? records.map(habit => habit.id === row.id ? { ...habit, ...row } : habit)
        : [...records, { ...row, logs: {} }];
    });
  }

  function deleteReceipt(id: string) {
    setHabits(previous => previous?.filter(habit => habit.id !== id));
    setOlder(previous => new Map([...previous].filter(([key]) => !key.startsWith(`${id}/`))));
  }

  return { habits, older, reading, error, revision, pending, refresh, mutate, logReceipt, definitionReceipt, deleteReceipt };
}

export type HabitsData = ReturnType<typeof useHabits>;
