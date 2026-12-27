import { useCallback, useRef, useState } from "react";

export function useUndoHistory<T>(initialValue: T, maxDepth = 40) {
  const [value, setValue] = useState<T>(initialValue);
  const pastRef = useRef<T[]>([]);
  const futureRef = useRef<T[]>([]);
  const lastPushRef = useRef(0);
  const valueRef = useRef<T>(initialValue);
  valueRef.current = value;

  const set = useCallback(
    (updater: T | ((current: T) => T), options?: { coalesceMs?: number; skipHistory?: boolean }) => {
      const next =
        typeof updater === "function"
          ? (updater as (current: T) => T)(valueRef.current)
          : updater;
      if (Object.is(next, valueRef.current)) return;

      if (!options?.skipHistory) {
        const now = Date.now();
        const coalesceMs = options?.coalesceMs ?? 0;
        if (pastRef.current.length === 0 || now - lastPushRef.current > coalesceMs) {
          pastRef.current = [...pastRef.current.slice(-(maxDepth - 1)), valueRef.current];
          lastPushRef.current = now;
        }
        futureRef.current = [];
      }
      valueRef.current = next;
      setValue(next);
    },
    [maxDepth],
  );

  const replaceWithoutHistory = useCallback((next: T) => {
    pastRef.current = [];
    futureRef.current = [];
    valueRef.current = next;
    setValue(next);
  }, []);

  const undo = useCallback(() => {
    if (pastRef.current.length === 0) return false;
    const previous = pastRef.current[pastRef.current.length - 1];
    pastRef.current = pastRef.current.slice(0, -1);
    futureRef.current = [valueRef.current, ...futureRef.current].slice(0, maxDepth);
    valueRef.current = previous;
    setValue(previous);
    return true;
  }, [maxDepth]);

  const redo = useCallback(() => {
    if (futureRef.current.length === 0) return false;
    const next = futureRef.current[0];
    futureRef.current = futureRef.current.slice(1);
    pastRef.current = [...pastRef.current, valueRef.current].slice(-maxDepth);
    valueRef.current = next;
    setValue(next);
    return true;
  }, [maxDepth]);

  return {
    value,
    set,
    replaceWithoutHistory,
    undo,
    redo,
    canUndo: pastRef.current.length > 0,
    canRedo: futureRef.current.length > 0,
  };
}

